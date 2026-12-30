// PQ Attest web UI. The ML-DSA secret key lives only in this page's
// memory: it is never sent anywhere, never stored, and disappears on
// reload. Wallet interaction uses window.ethereum; this page never asks
// for a private key or seed phrase.
import {
  NETWORKS, generateKeypair, signDigest, verifyLocal, registerDigest,
  attestationDigest, hashContent, hashMetadata, encodeRegisterKey,
  encodeAttest, verifyViaPrecompile, fetchAttestationCount,
  fetchAttestation, fetchKeyRecord, toHex,
} from './core.js';

const $ = (id) => document.getElementById(id);
const testnet = NETWORKS.testnet;
const mainnet = NETWORKS.mainnet;
const submitNet = mainnet; // wallet submission targets mainnet (chain 196)
let key = null;        // { publicKey, secretKey, keyId } — memory only
let signed = null;     // { contentHash, metadata, metadataHash, digest, signature }
let registered = false;

const short = (hex, n = 10) => hex.length > n * 2 + 3 ? `${hex.slice(0, n + 2)}…${hex.slice(-6)}` : hex;
const fmtTime = (ts) => new Date(ts * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' UTC';

// ---------- live registry status (mainnet + testnet) ----------
async function loadNetStatus(net, prefix) {
  // Defensive: if the page and bundle ever get out of sync (stale cache),
  // missing panel elements must not throw a misleading "RPC unreachable".
  if (!$(prefix + '-count') || !$(prefix + '-rows') || !$(prefix + '-status')) return;
  try {
    const count = await fetchAttestationCount(net);
    $(prefix + '-count').textContent = count;
    const rows = [];
    for (let i = Math.max(0, count - 5); i < count; i++) {
      const att = await fetchAttestation(net, i);
      let handle = '';
      try { handle = (await fetchKeyRecord(net, att.keyId)).handle; } catch { /* keep blank */ }
      rows.push(`<tr><td>#${att.id}</td><td>${handle || '—'}</td>
        <td><code title="${att.contentHash}">${short(att.contentHash, 8)}</code></td>
        <td>${fmtTime(att.timestamp)}</td><td>${att.revoked ? 'revoked' : 'active'}</td></tr>`);
    }
    $(prefix + '-rows').innerHTML = rows.join('') ||
      '<tr><td colspan="5" class="muted">No attestations yet.</td></tr>';
    $(prefix + '-status').innerHTML = '<span class="ok">● live</span>';
  } catch (e) {
    $(prefix + '-status').innerHTML = `<span class="bad">● RPC unreachable (${e.message})</span>`;
  }
}
function loadStatus() {
  loadNetStatus(mainnet, 'main');
  loadNetStatus(testnet, 'stat');
}

// ---------- keygen ----------
$('keygen').onclick = () => {
  key = generateKeypair();
  signed = null; registered = false;
  $('key-info').innerHTML =
    `keyId <code title="${key.keyId}">${short(key.keyId, 14)}</code><br>` +
    `<span class="muted">ML-DSA-65 public key: 1,952 bytes · secret key held in page memory only</span>`;
  $('sign').disabled = false;
  $('register').disabled = false;
  $('payload').textContent = '';
  $('verdict').textContent = '';
  $('submit-status').textContent = '';
};

// ---------- sign ----------
function currentMetadata() {
  const raw = $('content').value.trim();
  // Bounty Terms Checker scan JSON is a first-class attestation type.
  try {
    const scan = JSON.parse(raw);
    if (scan && typeof scan === 'object' && ('score' in scan || 'verdict' in scan)) {
      return {
        type: 'bounty-terms-scan', tool: 'bounty-terms-checker',
        target: scan.target ?? scan.url ?? 'pasted-scan',
        score: scan.score ?? null, verdict: scan.verdict ?? null,
      };
    }
  } catch { /* not JSON: plain content attestation */ }
  return { type: 'content', title: $('title').value.trim() || 'untitled' };
}

$('sample-scan').onclick = () => {
  $('title').value = 'Bounty Terms Checker scan';
  $('content').value = JSON.stringify({
    target: 'examples/good-program.txt', score: 95,
    verdict: 'PROMISING — no blockers in the published terms.',
  }, null, 2);
};

$('sign').onclick = () => {
  if (!key) return;
  const content = $('content').value;
  if (!content.trim()) { $('payload').textContent = 'Paste some content first.'; return; }
  const metadata = currentMetadata();
  const contentHash = hashContent(content);
  const metadataHash = hashMetadata(metadata);
  const digest = attestationDigest({
    chainId: submitNet.chainId, registry: submitNet.registry,
    keyId: key.keyId, contentHash, metadataHash,
  });
  const signature = signDigest(key.secretKey, digest);
  signed = { contentHash, metadata, metadataHash, digest, signature };
  $('payload').textContent = JSON.stringify({
    scheme: 'ML-DSA-65 (FIPS 204)', chainId: submitNet.chainId,
    registry: submitNet.registry, keyId: key.keyId,
    contentHash, metadata, metadataHash,
    digest: toHex(digest), signature: short(toHex(signature), 24) + ' (3,309 bytes)',
    localVerify: verifyLocal(key.publicKey, digest, signature),
  }, null, 2);
  $('verify').disabled = false;
  $('attest-submit').disabled = false;
};

// ---------- verify via precompile ----------
$('verify').onclick = async () => {
  if (!key || !signed) return;
  $('verify').disabled = true;
  $('verdict').innerHTML = '<span class="muted">Calling the ML-DSA precompile…</span>';
  try {
    const [t, m] = await Promise.all([
      verifyViaPrecompile(testnet.rpc, key.publicKey, signed.signature, signed.digest),
      verifyViaPrecompile(NETWORKS.mainnet.rpc, key.publicKey, signed.signature, signed.digest),
    ]);
    const tampered = Uint8Array.from(signed.signature); tampered[100] ^= 1;
    const bad = await verifyViaPrecompile(testnet.rpc, key.publicKey, tampered, signed.digest);
    $('verdict').innerHTML =
      `X Layer testnet precompile: <b class="${t ? 'ok' : 'bad'}">${t ? 'VALID ✓' : 'INVALID ✗'}</b><br>` +
      `X Layer mainnet precompile: <b class="${m ? 'ok' : 'bad'}">${m ? 'VALID ✓' : 'INVALID ✗'}</b><br>` +
      `Same signature with one byte flipped: <b class="${bad ? 'bad' : 'ok'}">${bad ? 'VALID (bug!)' : 'REJECTED ✓'}</b>` +
      `<br><span class="muted">Read-only eth_call to ${'0x786c…0100'} — no transaction, no gas.</span>`;
  } catch (e) {
    $('verdict').innerHTML = `<span class="bad">RPC error: ${e.message}</span>`;
  } finally {
    $('verify').disabled = false;
  }
};

// ---------- wallet submission (mainnet) ----------
async function ensureWallet() {
  if (!window.ethereum) throw new Error('No EVM wallet found. Install OKX Wallet or MetaMask, then retry.');
  const accounts = await window.ethereum.request({ method: 'eth_requestAccounts' });
  const chainHex = '0x' + submitNet.chainId.toString(16);
  try {
    await window.ethereum.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chainHex }] });
  } catch (e) {
    if (e.code !== 4902) throw e;
    await window.ethereum.request({
      method: 'wallet_addEthereumChain',
      params: [{
        chainId: chainHex, chainName: submitNet.name,
        rpcUrls: [submitNet.rpc], nativeCurrency: submitNet.currency,
        blockExplorerUrls: [submitNet.explorer],
      }],
    });
  }
  const current = await window.ethereum.request({ method: 'eth_chainId' });
  if (parseInt(current, 16) !== submitNet.chainId) {
    throw new Error(`Wallet is on chain ${parseInt(current, 16)}, expected X Layer mainnet (${submitNet.chainId}). Switch networks and retry.`);
  }
  return accounts[0];
}

async function sendTx(data) {
  const from = await ensureWallet();
  return window.ethereum.request({
    method: 'eth_sendTransaction',
    params: [{ from, to: submitNet.registry, data }],
  });
}

const txLink = (hash) =>
  `<a href="${submitNet.explorer}/tx/${hash}" target="_blank" rel="noopener">${short(hash, 12)}</a>`;

$('register').onclick = async () => {
  if (!key) return;
  const handle = $('handle').value.trim() || 'anonymous';
  $('submit-status').textContent = 'Waiting for wallet…';
  try {
    const digest = registerDigest({
      chainId: submitNet.chainId, registry: submitNet.registry, keyId: key.keyId, handle,
    });
    const sig = signDigest(key.secretKey, digest);
    const hash = await sendTx(encodeRegisterKey(key.publicKey, handle, sig));
    registered = true;
    $('submit-status').innerHTML =
      `registerKey sent: ${txLink(hash)}<br><span class="muted">Wait for it to confirm, then submit the attestation.</span>`;
  } catch (e) {
    $('submit-status').innerHTML = `<span class="bad">${e.message}</span>`;
  }
};

$('attest-submit').onclick = async () => {
  if (!key || !signed) return;
  $('submit-status').textContent = 'Waiting for wallet…';
  try {
    const hash = await sendTx(encodeAttest(
      key.publicKey, signed.contentHash, signed.metadataHash, signed.signature,
    ));
    $('submit-status').innerHTML =
      `attest sent: ${txLink(hash)}<br><span class="muted">Refreshing registry status…</span>`;
    setTimeout(loadStatus, 6000);
  } catch (e) {
    $('submit-status').innerHTML =
      `<span class="bad">${e.message}</span>` +
      (registered ? '' : '<br><span class="muted">Tip: register your key first (step 4a), wait for confirmation, then attest.</span>');
  }
};

loadStatus();

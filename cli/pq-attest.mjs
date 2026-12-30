#!/usr/bin/env node
// PQ Attestation Registry CLI.
//
//   node cli/pq-attest.mjs keygen [--out key.json]
//   node cli/pq-attest.mjs sign-file <file> --key key.json [--registry 0x..] [--chain-id 196]
//   node cli/pq-attest.mjs attest-scan <scan.json> --key key.json [--registry 0x..]
//   node cli/pq-attest.mjs verify <attestation.json>
//
// keygen writes a local ML-DSA-65 keypair (seed only). sign-file / attest-scan
// produce a signed attestation payload JSON ready to submit to the registry
// contract's attest() (submission itself is done from the web UI / wallet).
// verify checks the PQ signature locally and, with --rpc, against the X Layer
// precompile via eth_call.
//
// NOTE: key files hold a raw seed. Test keys only until the demo; never put a
// key you cannot afford to lose in a JSON file.

import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import {
  generate, keygenFromSeed, sign, verify, encodeVerifyInput, ethCallRequest,
  decodeOutput, toHex, fromHex,
} from '../../sdk-checkout/pqc/js/ml-dsa/index.js';
import { keccak_256 } from '../../sdk-checkout/pqc/js/node_modules/@noble/hashes/sha3.js';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (name, dflt) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : dflt;
};

function loadKey(path) {
  const { seed, handle } = JSON.parse(readFileSync(path, 'utf8'));
  const kp = keygenFromSeed(fromHex(seed, 32, 'seed'));
  return { ...kp, handle };
}

// Mirrors PQAttestationRegistry.attestationDigest exactly:
// keccak256("PQ-ATTEST-V1" || chainId(uint256) || registry(address)
//           || keyId || contentHash || metadataHash)
function attestationDigest({ chainId, registry, keyId, contentHash, metadataHash }) {
  const u256 = (n) => { const b = new Uint8Array(32); let v = BigInt(n);
    for (let i = 31; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; } return b; };
  const parts = [
    new TextEncoder().encode('PQ-ATTEST-V1'),
    u256(chainId),
    fromHex(registry, 20, 'registry'),
    fromHex(keyId, 32, 'keyId'),
    fromHex(contentHash, 32, 'contentHash'),
    fromHex(metadataHash, 32, 'metadataHash'),
  ];
  const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let off = 0; for (const p of parts) { buf.set(p, off); off += p.length; }
  return keccak_256(buf);
}

function makeAttestation({ key, contentHash, metadata, registry, chainId }) {
  const keyId = toHex(keccak_256(key.publicKey));
  const metadataHash = toHex(keccak_256(new TextEncoder().encode(JSON.stringify(metadata))));
  const digest = attestationDigest({ chainId, registry, keyId, contentHash, metadataHash });
  const signature = sign(key.secretKey, digest);
  return {
    scheme: 'ML-DSA-65 (FIPS 204)',
    chainId, registry, handle: key.handle ?? null,
    publicKey: toHex(key.publicKey), keyId,
    contentHash, metadata, metadataHash,
    digest: toHex(digest), signature: toHex(signature),
    createdAt: new Date().toISOString(),
  };
}

if (cmd === 'keygen') {
  const seed = new Uint8Array(createHash('sha256').update(crypto.getRandomValues(new Uint8Array(32))).digest());
  const { publicKey } = keygenFromSeed(seed);
  const out = opt('out', 'pq-key.json');
  writeFileSync(out, JSON.stringify({
    handle: opt('handle', 'Robetz1487'), seed: toHex(seed), publicKey: toHex(publicKey),
  }, null, 2));
  console.log(`wrote ${out}\nkeyId ${toHex(keccak_256(publicKey))}`);
} else if (cmd === 'sign-file' || cmd === 'attest-scan') {
  const key = loadKey(opt('key', 'pq-key.json'));
  const registry = opt('registry', '0x0000000000000000000000000000000000000000');
  const chainId = Number(opt('chain-id', '196'));
  const file = args[1];
  const bytes = readFileSync(file);
  const contentHash = toHex(keccak_256(bytes));
  let metadata;
  if (cmd === 'attest-scan') {
    // Bounty Terms Checker JSON output: attest the scan verdict for a program.
    const scan = JSON.parse(bytes.toString('utf8'));
    metadata = {
      type: 'bounty-terms-scan', tool: 'bounty-terms-checker',
      target: scan.target ?? scan.url ?? file,
      score: scan.score ?? null, verdict: scan.verdict ?? null,
    };
  } else {
    metadata = { type: 'file', name: file.split('/').pop() };
  }
  const att = makeAttestation({ key, contentHash, metadata, registry, chainId });
  const out = opt('out', 'attestation.json');
  writeFileSync(out, JSON.stringify(att, null, 2));
  console.log(`wrote ${out}\ncontentHash ${contentHash}\nkeyId ${att.keyId}`);
  if (registry === '0x0000000000000000000000000000000000000000') {
    console.log('WARNING: registry address is zero; re-sign with --registry once deployed.');
  }
} else if (cmd === 'verify') {
  const att = JSON.parse(readFileSync(args[1], 'utf8'));
  const digest = attestationDigest(att);
  const local = verify(fromHex(att.publicKey), digest, fromHex(att.signature));
  console.log(`digest matches : ${toHex(digest) === att.digest}`);
  console.log(`local verify   : ${local}`);
  const rpcUrl = opt('rpc', null);
  if (rpcUrl) {
    const input = encodeVerifyInput(fromHex(att.publicKey), fromHex(att.signature), digest);
    const res = await fetch(rpcUrl, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'eth_call', params: [ethCallRequest(input), 'latest'] }),
    });
    const json = await res.json();
    console.log(`precompile     : ${json.result ? decodeOutput(json.result) : JSON.stringify(json.error)}`);
  }
} else {
  console.log('usage: keygen | sign-file <file> | attest-scan <scan.json> | verify <attestation.json>');
  process.exit(1);
}

// PQ Attest web core: ML-DSA-65 signing + X Layer registry interaction.
// Pure logic (no DOM) so the same code runs in the browser bundle and in
// the Node test harness (web/test-core.mjs).
//
// ML-DSA-65 via @noble/post-quantum — the same library the official
// xlayer-pqc SDK is built on, used with an empty context string exactly
// like the SDK and the on-chain precompile.

import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';
import { keccak_256 } from '@noble/hashes/sha3.js';

export const PRECOMPILE = '0x786c617965720000000000000000000000000100';

export const NETWORKS = {
  testnet: {
    name: 'X Layer testnet',
    chainId: 1952,
    rpc: 'https://testrpc.xlayer.tech',
    registry: '0x95a8b21ce2f6d94901ec565bd3be5e4b698acbdb',
    explorer: 'https://www.okx.com/web3/explorer/xlayer-test',
    currency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  },
  mainnet: {
    name: 'X Layer mainnet',
    chainId: 196,
    rpc: 'https://rpc.xlayer.tech',
    registry: '0xcd5d20f130531c7314db3d72550338114227c280', // deployed 2026-12-30
    explorer: 'https://www.okx.com/web3/explorer/xlayer',
    currency: { name: 'OKB', symbol: 'OKB', decimals: 18 },
  },
};

// ---------- byte helpers ----------
export const toHex = (bytes) =>
  '0x' + [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
export function fromHex(hex) {
  const s = hex.startsWith('0x') ? hex.slice(2) : hex;
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
}
const concat = (...parts) => {
  const buf = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let off = 0;
  for (const p of parts) { buf.set(p, off); off += p.length; }
  return buf;
};
const u256 = (n) => {
  const b = new Uint8Array(32);
  let v = BigInt(n);
  for (let i = 31; i >= 0; i--) { b[i] = Number(v & 0xffn); v >>= 8n; }
  return b;
};
const enc = (s) => new TextEncoder().encode(s);

// ---------- ML-DSA-65 ----------
const EMPTY_CONTEXT = new Uint8Array(0);

export function generateKeypair() {
  const seed = crypto.getRandomValues(new Uint8Array(32));
  try {
    const { publicKey, secretKey } = ml_dsa65.keygen(seed);
    return { publicKey, secretKey, keyId: toHex(keccak_256(publicKey)) };
  } finally {
    seed.fill(0);
  }
}

export function signDigest(secretKey, digest) {
  return ml_dsa65.sign(digest, secretKey, { context: EMPTY_CONTEXT });
}

export function verifyLocal(publicKey, digest, signature) {
  try {
    return ml_dsa65.verify(signature, digest, publicKey, { context: EMPTY_CONTEXT });
  } catch {
    return false;
  }
}

// ---------- registry digests (mirror PQAttestationRegistry.sol) ----------
export function registerDigest({ chainId, registry, keyId, handle }) {
  return keccak_256(concat(
    enc('PQ-REGISTER-V1'), u256(chainId), fromHex(registry),
    fromHex(keyId), keccak_256(enc(handle)),
  ));
}

export function attestationDigest({ chainId, registry, keyId, contentHash, metadataHash }) {
  return keccak_256(concat(
    enc('PQ-ATTEST-V1'), u256(chainId), fromHex(registry),
    fromHex(keyId), fromHex(contentHash), fromHex(metadataHash),
  ));
}

export const hashContent = (text) => toHex(keccak_256(enc(text)));
export const hashMetadata = (metadata) => toHex(keccak_256(enc(JSON.stringify(metadata))));

// ---------- minimal ABI encoding ----------
const selector = (sig) => keccak_256(enc(sig)).slice(0, 4);
const word = (bytes) => { // right-pad to 32-byte multiple
  const padded = new Uint8Array(Math.ceil(bytes.length / 32) * 32);
  padded.set(bytes);
  return padded;
};
const encBytes = (bytes) => concat(u256(bytes.length), word(bytes));
const encString = (s) => encBytes(enc(s));

export function encodeRegisterKey(publicKey, handle, signature) {
  const a = encBytes(publicKey), b = encString(handle), c = encBytes(signature);
  const head = concat(u256(96), u256(96 + a.length), u256(96 + a.length + b.length));
  return toHex(concat(selector('registerKey(bytes,string,bytes)'), head, a, b, c));
}

export function encodeAttest(publicKey, contentHash, metadataHash, signature) {
  const a = encBytes(publicKey), c = encBytes(signature);
  const head = concat(
    u256(128), fromHex(contentHash), fromHex(metadataHash), u256(128 + a.length),
  );
  return toHex(concat(selector('attest(bytes,bytes32,bytes32,bytes)'), head, a, c));
}

export const encodeAttestationCount = () => toHex(selector('attestationCount()'));
export const encodeAttestations = (id) =>
  toHex(concat(selector('attestations(uint256)'), u256(id)));
export const encodeKeys = (keyId) =>
  toHex(concat(selector('keys(bytes32)'), fromHex(keyId)));
export const encodeAttestationDigestCall = (keyId, contentHash, metadataHash) =>
  toHex(concat(
    selector('attestationDigest(bytes32,bytes32,bytes32)'),
    fromHex(keyId), fromHex(contentHash), fromHex(metadataHash),
  ));

// ---------- JSON-RPC (read-only) ----------
export async function rpcCall(rpcUrl, method, params) {
  const res = await fetch(rpcUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(json.error.message || JSON.stringify(json.error));
  return json.result;
}

export const ethCall = (rpcUrl, to, data) =>
  rpcCall(rpcUrl, 'eth_call', [{ to, data }, 'latest']);

/** Verify a signature against the live ML-DSA precompile (read-only). */
export async function verifyViaPrecompile(rpcUrl, publicKey, signature, digest) {
  const input = toHex(concat(publicKey, signature, digest));
  const out = await ethCall(rpcUrl, PRECOMPILE, input);
  return BigInt(out) === 1n;
}

export async function fetchAttestationCount(net) {
  const out = await ethCall(net.rpc, net.registry, encodeAttestationCount());
  return Number(BigInt(out));
}

export async function fetchAttestation(net, id) {
  const out = fromHex(await ethCall(net.rpc, net.registry, encodeAttestations(id)));
  const wordAt = (i) => out.slice(i * 32, i * 32 + 32);
  return {
    id,
    keyId: toHex(wordAt(0)),
    contentHash: toHex(wordAt(1)),
    metadataHash: toHex(wordAt(2)),
    timestamp: Number(BigInt(toHex(wordAt(3)))),
    revoked: BigInt(toHex(wordAt(4))) !== 0n,
  };
}

export async function fetchKeyRecord(net, keyId) {
  const out = fromHex(await ethCall(net.rpc, net.registry, encodeKeys(keyId)));
  const wordAt = (i) => out.slice(i * 32, i * 32 + 32);
  const owner = toHex(wordAt(0).slice(12));
  const strOffset = Number(BigInt(toHex(wordAt(2))));
  const strLen = Number(BigInt(toHex(out.slice(strOffset, strOffset + 32))));
  const handle = new TextDecoder().decode(out.slice(strOffset + 32, strOffset + 32 + strLen));
  return {
    owner,
    handle,
    registeredAt: Number(BigInt(toHex(wordAt(3)))),
    revoked: BigInt(toHex(wordAt(4))) !== 0n,
  };
}

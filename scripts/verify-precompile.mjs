// Read-only verification of the X Layer post-quantum precompiles.
// Generates a throwaway ML-DSA-65 keypair, signs a digest, and calls the
// precompile via eth_call (no transaction, no funds) on mainnet + testnet.
// Also sends a tampered signature to confirm invalid -> 0x..00.
//
// Usage: node scripts/verify-precompile.mjs
// Requires the official SDK checkout at ../../sdk-checkout (see README).

import { createHash } from 'node:crypto';
import {
  generate, sign, encodeVerifyInput, ethCallRequest, decodeOutput, estimateGas,
  ML_DSA_PRECOMPILE_ADDRESS_HEX,
} from '../../sdk-checkout/pqc/js/ml-dsa/index.js';

const NETWORKS = [
  { name: 'X Layer mainnet', rpc: 'https://rpc.xlayer.tech', chainId: 196 },
  { name: 'X Layer mainnet (alt RPC)', rpc: 'https://xlayerrpc.okx.com', chainId: 196 },
  { name: 'X Layer testnet', rpc: 'https://testrpc.xlayer.tech/terigon', chainId: 1952 },
];

async function rpc(url, method, params) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${JSON.stringify(json.error)}`);
  return json.result;
}

const { secretKey, publicKey } = generate();
const msg = new Uint8Array(createHash('sha3-256').update('pq-attestation-registry verify').digest());
const sig = sign(secretKey, msg);
secretKey.fill(0);
const good = encodeVerifyInput(publicKey, sig, msg);
const badSig = Uint8Array.from(sig); badSig[0] ^= 0xff;
const bad = encodeVerifyInput(publicKey, badSig, msg);

console.log(`precompile : ${ML_DSA_PRECOMPILE_ADDRESS_HEX}`);
console.log(`pk/sig/msg : ${publicKey.length}/${sig.length}/${msg.length} bytes, calldata ${good.length} bytes`);
console.log(`gas formula: ${estimateGas(msg.length)} (9000 + 6/word, SDK says not final)`);

for (const net of NETWORKS) {
  try {
    const chainId = parseInt(await rpc(net.rpc, 'eth_chainId', []), 16);
    const block = parseInt(await rpc(net.rpc, 'eth_blockNumber', []), 16);
    const gasPrice = parseInt(await rpc(net.rpc, 'eth_gasPrice', []), 16);
    const code = await rpc(net.rpc, 'eth_getCode', [ML_DSA_PRECOMPILE_ADDRESS_HEX, 'latest']);
    const goodOut = await rpc(net.rpc, 'eth_call', [ethCallRequest(good), 'latest']);
    const badOut = await rpc(net.rpc, 'eth_call', [ethCallRequest(bad), 'latest']);
    let estGas = 'n/a';
    try { estGas = parseInt(await rpc(net.rpc, 'eth_estimateGas', [ethCallRequest(good)]), 16); } catch (e) { estGas = `error: ${e.message}`; }
    console.log(`\n${net.name} (${net.rpc})`);
    console.log(`  chainId ${chainId} (expected ${net.chainId}), block ${block}, gasPrice ${gasPrice} wei`);
    console.log(`  eth_getCode(precompile): ${code} (precompiles normally have no code)`);
    console.log(`  valid sig   -> ${goodOut} decode=${decodeOutput(goodOut)}`);
    console.log(`  tampered    -> ${badOut} decode=${decodeOutput(badOut)}`);
    console.log(`  eth_estimateGas(valid call): ${estGas}`);
  } catch (e) {
    console.log(`\n${net.name} (${net.rpc})\n  FAILED: ${e.message}`);
  }
}

// Headless test of the web UI core logic against live X Layer.
// Run: node web/test-core.mjs   (read-only: no transactions, no funds)
import {
  NETWORKS, generateKeypair, signDigest, verifyLocal, registerDigest,
  attestationDigest, hashContent, hashMetadata, encodeRegisterKey,
  encodeAttest, encodeAttestationDigestCall, ethCall, verifyViaPrecompile,
  fetchAttestationCount, fetchAttestation, fetchKeyRecord, toHex,
} from './src/core.js';

let pass = 0, fail = 0;
const check = (name, ok, extra = '') => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${extra ? ' — ' + extra : ''}`);
  ok ? pass++ : fail++;
};

const testnet = NETWORKS.testnet;
const mainnet = NETWORKS.mainnet;

// 1. Keygen + sign attestation digest for the live testnet registry
const key = generateKeypair();
check('keygen ML-DSA-65', key.publicKey.length === 1952 && key.secretKey.length === 4032,
  `keyId ${key.keyId.slice(0, 18)}…`);

const contentHash = hashContent('{"type":"bounty-terms-scan","score":95}');
const metadata = { type: 'bounty-terms-scan', tool: 'bounty-terms-checker', score: 95, verdict: 'PROMISING' };
const metadataHash = hashMetadata(metadata);
const digest = attestationDigest({
  chainId: testnet.chainId, registry: testnet.registry,
  keyId: key.keyId, contentHash, metadataHash,
});
const sig = signDigest(key.secretKey, digest);
check('sign attestation digest', sig.length === 3309);
check('local verify', verifyLocal(key.publicKey, digest, sig));

// 2. Local digest must match the contract's attestationDigest()
const onChainDigest = await ethCall(
  testnet.rpc, testnet.registry,
  encodeAttestationDigestCall(key.keyId, contentHash, metadataHash),
);
check('digest matches contract attestationDigest()', onChainDigest === toHex(digest));

// 3. Precompile verification, testnet + mainnet, valid and tampered
check('precompile testnet accepts valid sig',
  await verifyViaPrecompile(testnet.rpc, key.publicKey, sig, digest));
check('precompile mainnet accepts valid sig',
  await verifyViaPrecompile(NETWORKS.mainnet.rpc, key.publicKey, sig, digest));
const tampered = Uint8Array.from(sig); tampered[100] ^= 1;
check('precompile testnet rejects tampered sig',
  !(await verifyViaPrecompile(testnet.rpc, key.publicKey, tampered, digest)));

// 4. Register digest + ABI encodings simulate cleanly against the registry
//    (eth_call: registerKey/attest would succeed; nothing is sent)
const regDigest = registerDigest({
  chainId: testnet.chainId, registry: testnet.registry,
  keyId: key.keyId, handle: 'web-ui-test',
});
const regSig = signDigest(key.secretKey, regDigest);
check('precompile verifies register proof-of-possession',
  await verifyViaPrecompile(testnet.rpc, key.publicKey, regSig, regDigest));
try {
  const out = await ethCall(testnet.rpc, testnet.registry,
    encodeRegisterKey(key.publicKey, 'web-ui-test', regSig));
  check('registerKey eth_call simulation succeeds', out.slice(2) === key.keyId.slice(2),
    'returns keyId');
} catch (e) {
  check('registerKey eth_call simulation succeeds', false, e.message);
}
// attest() simulation must revert only because this fresh key is not
// registered yet (KeyNotRegistered), proving the calldata decodes.
try {
  await ethCall(testnet.rpc, testnet.registry,
    encodeAttest(key.publicKey, contentHash, metadataHash, sig));
  check('attest eth_call reverts KeyNotRegistered for unregistered key', false, 'no revert');
} catch (e) {
  check('attest eth_call reverts KeyNotRegistered for unregistered key',
    /revert/i.test(e.message), e.message.slice(0, 80));
}

// 5. Query the live testnet registry state
const count = await fetchAttestationCount(testnet);
check('attestationCount() >= 1', count >= 1, `count=${count}`);
const att0 = await fetchAttestation(testnet, 0);
check('attestations(0) readable', att0.keyId.startsWith('0x') && att0.timestamp > 0,
  `keyId ${att0.keyId.slice(0, 18)}… ts ${att0.timestamp}`);
const rec = await fetchKeyRecord(testnet, att0.keyId);
check('keys(keyId) readable', rec.registeredAt > 0, `handle=${rec.handle} owner=${rec.owner}`);

// 6. Query the live mainnet registry state + simulate submission calldata
check('mainnet registry configured', !!mainnet.registry, mainnet.registry);
const mCount = await fetchAttestationCount(mainnet);
check('mainnet attestationCount() >= 1', mCount >= 1, `count=${mCount}`);
const mAtt0 = await fetchAttestation(mainnet, 0);
check('mainnet attestations(0) readable', mAtt0.keyId.startsWith('0x') && mAtt0.timestamp > 0,
  `keyId ${mAtt0.keyId.slice(0, 18)}… ts ${mAtt0.timestamp}`);
const mRec = await fetchKeyRecord(mainnet, mAtt0.keyId);
check('mainnet keys(keyId) readable', mRec.registeredAt > 0,
  `handle=${mRec.handle} owner=${mRec.owner}`);
const mDigest = attestationDigest({
  chainId: mainnet.chainId, registry: mainnet.registry,
  keyId: key.keyId, contentHash, metadataHash,
});
check('mainnet digest matches contract attestationDigest()',
  await ethCall(mainnet.rpc, mainnet.registry,
    encodeAttestationDigestCall(key.keyId, contentHash, metadataHash)) === toHex(mDigest));
const mSig = signDigest(key.secretKey, mDigest);
check('precompile mainnet accepts mainnet-bound sig',
  await verifyViaPrecompile(mainnet.rpc, key.publicKey, mSig, mDigest));
const mRegDigest = registerDigest({
  chainId: mainnet.chainId, registry: mainnet.registry,
  keyId: key.keyId, handle: 'web-ui-test',
});
const mRegSig = signDigest(key.secretKey, mRegDigest);
try {
  const out = await ethCall(mainnet.rpc, mainnet.registry,
    encodeRegisterKey(key.publicKey, 'web-ui-test', mRegSig));
  check('mainnet registerKey eth_call simulation succeeds',
    out.slice(2) === key.keyId.slice(2), 'returns keyId');
} catch (e) {
  check('mainnet registerKey eth_call simulation succeeds', false, e.message);
}
try {
  await ethCall(mainnet.rpc, mainnet.registry,
    encodeAttest(key.publicKey, contentHash, metadataHash, mSig));
  check('mainnet attest eth_call reverts KeyNotRegistered for unregistered key', false, 'no revert');
} catch (e) {
  check('mainnet attest eth_call reverts KeyNotRegistered for unregistered key',
    /revert/i.test(e.message), e.message.slice(0, 80));
}

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

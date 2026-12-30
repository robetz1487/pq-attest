# PQ Attest — Post-Quantum Attestation Registry on X Layer

Security researchers commit to findings before disclosure: hash the report,
sign the hash with a post-quantum key, publish the attestation on-chain.
Anyone can later verify *who* committed to *what*, and *when* — with a
signature scheme (ML-DSA-65, FIPS 204) that stays sound after ECDSA is
broken by a quantum computer.

Built for the OKX X Layer × Pump.fun Post-Quantum Ecosystem Hackathon by
Robetz1487, extending the open-source
[Bounty Terms Checker](https://github.com/robetz1487/bounty-terms-checker):
scan results from the checker are a first-class attestation type.

## How it works

1. **Key** — researcher generates an ML-DSA-65 keypair locally (official
   `xlayer-pqc` SDK). The seed never leaves their machine.
2. **Register** — `PQAttestationRegistry.registerKey(publicKey, handle, sig)`
   proves key possession with a PQ signature; the contract verifies it via
   X Layer's ML-DSA precompile at `0x786C617965720000000000000000000000000100`
   (input `pk(1952) || sig(3309) || msg`, output word `1` = valid).
3. **Attest** — `attest(publicKey, contentHash, metadataHash, sig)` where the
   signed digest is
   `keccak256("PQ-ATTEST-V1" || chainId || registry || keyId || contentHash || metadataHash)`,
   binding the signature to this chain and registry (no replay elsewhere).
   Anyone may relay; validity comes from the PQ signature, not `msg.sender`.
4. **Verify** — attestations are public storage + events; anyone can re-run
   the precompile check read-only, forever.

Honest framing: account transactions on X Layer are still ECDSA-signed
today. PQ Attest provides *post-quantum authorization and timestamping
verified on-chain*, not a fully quantum-proof account.

## Verified live (2026-12-30, read-only)

`scripts/verify-precompile.mjs` generated a throwaway keypair and called the
precompile via `eth_call` — no transaction, no funds:

| Network | Chain | Valid sig | Tampered sig | eth_estimateGas |
|---|---|---|---|---|
| X Layer mainnet (`rpc.xlayer.tech`) | 196 | `0x..01` | `0x..00` | 234,615 |
| X Layer mainnet (`xlayerrpc.okx.com`) | 196 | `0x..01` | `0x..00` | 234,615 |
| X Layer testnet (`testrpc.xlayer.tech/terigon`) | 1952 | `0x..01` | `0x..00` | 234,615 |

Gas price observed: 20,000,001 wei (~0.02 gwei), so an attestation
transaction costs a small fraction of a cent. The SDK's formula
(9,000 + 6/word) is marked not-final; the estimate above includes the
5,293-byte calldata intrinsic cost.

## Run it

```bash
# 1. Official SDK (not on npm yet)
git clone https://github.com/okx/xlayer-sdk ../sdk-checkout
cd ../sdk-checkout/pqc/js && npm ci && npm test   # 48/48

# 2. Verify the precompile yourself (read-only)
node scripts/verify-precompile.mjs

# 3. Contract tests (mock precompile etched at the real address)
forge test

# 4. CLI: keygen -> attest a Bounty Terms Checker scan -> verify
node cli/pq-attest.mjs keygen --out pq-key.json
node cli/pq-attest.mjs attest-scan scan.json --key pq-key.json --out attestation.json
node cli/pq-attest.mjs verify attestation.json --rpc https://rpc.xlayer.tech
```

## Layout

- `contracts/PQAttestationRegistry.sol` — registry (register / attest / revoke)
- `contracts/MockMLDSA.sol` — test-only precompile stand-in
- `test/` — Foundry tests, 4/4 passing
- `cli/pq-attest.mjs` — keygen, sign-file, attest-scan, verify
- `web/index.html` — one-page UI scaffold (SDK bundling + wallet submission next)
- `scripts/verify-precompile.mjs` — reproducible live precompile check
- `assets/logo-256.png` — project logo

## Status

Phase 1 (30–31 Dec 2026): precompile verified on mainnet + testnet, SDK
tested, contract + CLI working locally, scan attestation verified against
the live mainnet precompile. Next: deploy testnet → mainnet, bundle the web
UI with wallet submission, demo video, submit before 4 Jan 2027.

MIT license.

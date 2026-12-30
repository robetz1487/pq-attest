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
- `web/` — one-page web UI (source in `web/src/`, bundled with esbuild)
- `docs/` — built static site for GitHub Pages (`index.html` + `app.js` + logo)
- `scripts/verify-precompile.mjs` — reproducible live precompile check
- `assets/logo-256.png` — project logo

## Testnet deployment (X Layer testnet, chain 1952)

Status: **deployed and verified end-to-end on 2026-12-30** (funded with
0.2 OKB from the official faucet; ~0.19994 OKB remained after all three
transactions). Throwaway testnet-only deployer wallet (never used on
mainnet): `0xf738c438368997b7a0c3fc95e68d9de33255af9e`.

| Item | Value |
|---|---|
| Registry | `0x95a8b21ce2f6d94901ec565bd3be5e4b698acbdb` |
| Deploy tx | `0x5d679c76bd6ce63c5f64957c45922d260b8a8e5fa5208388352301a0e32d1f1f` (gas 935,407) |
| registerKey tx (handle `Robetz1487`) | `0x158be2885ad7766866eb6fd1877eccd7b6f12625f24db5ccf6a79e36e50304c0` (gas 233,250) |
| attest tx (Bounty Terms Checker scan, score 95, PROMISING) | `0x5abc7f97829c32f911415d66a4a0fe09aa94cc97bdb3c6c59f4d79d98dfcb3c9` (gas 293,849) |
| ML-DSA keyId | `0xd658059ae10198c83282d8fdfbc26fa2029e6b620429362d9334beb1a726c46e` |
| Explorer | https://www.okx.com/web3/explorer/xlayer-test/address/0x95a8b21ce2f6d94901ec565bd3be5e4b698acbdb |

End-to-end checks passed in the same run: the attestation digest computed
locally matched the contract's, `attestationCount()` returned 1,
`attestations(0)` returned the registered keyId and content hash, and a
tampered signature was rejected (revert) via `eth_call`.

Verify it yourself (read-only):

```bash
# attestationCount() -> 1
curl -s https://testrpc.xlayer.tech -H 'Content-Type: application/json' \
  -d '{"jsonrpc":"2.0","id":1,"method":"eth_call","params":[{"to":"0x95a8b21ce2f6d94901ec565bd3be5e4b698acbdb","data":"0xa15b9321"},"latest"]}'
# or open the explorer link above
```

## Web UI

One static page, no server: ML-DSA-65 keygen/signing runs entirely in the
browser (`@noble/post-quantum`, the library under OKX's official
`xlayer-pqc` SDK, empty context string matching the precompile). The demo
secret key lives only in page memory — never sent, never stored, gone on
reload; the page never asks for a wallet private key or seed phrase.

What it does:

- Explains the problem (ECDSA vs quantum) and how the registry works.
- Shows live testnet status: attestation count and latest attestations
  queried straight from the registry contract.
- Generate a key, attest content (Bounty Terms Checker scan JSON is
  detected automatically; score/verdict become metadata).
- Verify the signature against the live ML-DSA precompile on testnet
  **and** mainnet via read-only `eth_call`, including a tampered-signature
  rejection check.
- Publish on testnet via `window.ethereum` (OKX Wallet / MetaMask):
  registerKey, then attest. The page switches the wallet to chain 1952.

Build and test:

```bash
cd web && npm install
npm run build   # bundles src/app.js -> ../docs/app.js, copies index + logo
npm test        # headless core test vs live testnet + mainnet (read-only)
```

`docs/` is the GitHub Pages package. To publish: push `web/` + `docs/`,
then in the repo go to **Settings → Pages → Build and deployment →
Source: Deploy from a branch → Branch: `main`, folder: `/docs` → Save**.
The site appears at `https://robetz1487.github.io/pq-attest/` within a
minute or two. (Not yet enabled — awaiting owner approval.)

Verified 2026-12-30: core test 13/13 against live chains (keygen, sign,
digest matches the contract's `attestationDigest()`, precompile accepts on
testnet + mainnet and rejects a tampered signature, `registerKey`
simulation returns the keyId, registry query returns attestation #0 /
handle `Robetz1487`), and the built bundle executed end-to-end with a DOM
stub (live status, keygen, sample-scan signing, VALID/VALID/REJECTED
verdicts).

## Status

Phase 1 (30–31 Dec 2026): precompile verified on mainnet + testnet, SDK
tested, contract + CLI working locally, scan attestation verified against
the live mainnet precompile, repo published, hackathon registration
submitted. Testnet phase complete 2026-12-30: registry deployed to X Layer
testnet and verified end-to-end (see above). Web UI bundled the same
evening (see above); hosting package ready in `docs/`, GitHub Pages not yet
enabled. Next: publish web UI + enable Pages (owner approval), mainnet
deploy (needs the owner's X Layer wallet with a little OKB for gas), demo
video, final submission targeted 4 Jan 2027.

MIT license.

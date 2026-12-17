# Third-party notices

## Included in this repository

| Component | Where | Licence | Notes |
|---|---|---|---|
| Manatee Wallet ML-DSA verifier (lightsail-network/manatee-wallet @ `e243f9005568dbac393a44e713a720805a568262`) | `contracts/ml-dsa-verifier/src/lib.rs` | MIT, © Lightsail Network — full text in `THIRD_PARTY_LICENSES/manatee-wallet.txt` | Vendored unchanged except for a header comment. |
| `@stellar/stellar-sdk` 16.4.1 browser bundle | `web/vendor/stellar-sdk/` | Apache-2.0 — `LICENSE` alongside | Unmodified `dist/stellar-sdk.min.js`. |
| `@noble/hashes` 2.5.0, `@noble/curves` 2.5.0, `@noble/post-quantum` 0.7.1 (and its `@noble/hashes`/`@noble/curves` 2.4.0) | `web/vendor/noble-*`, `web/vendor/pq-deps/` | MIT — `LICENSE` in each folder | Only the unmodified modules the demo loads (`scripts/vendor-web.sh`, versions in `web/vendor/VERSIONS.txt`). |

## Used but not included

| Component | Version | Licence | How it is used |
|---|---|---|---|
| OpenZeppelin `stellar-accounts` | 0.8.0 (crates.io) | MIT | Dependency of `contracts/usd-tier-policy` (`Policy` trait, account types). |
| OpenZeppelin `stellar-contracts` multisig smart-account example | v0.8.0 (git tag, `ddc327eb`) | MIT | The smart account deployed on testnet. Built from upstream by `scripts/build-account-wasm.sh`, not copied here. |
| `soroban-sdk` | 28.0.0 / 30.0.0 | Apache-2.0 | Contract SDK. |
| `@stellar/stellar-sdk`, `@stellar/js-xdr` | 16.4.1, 4.0.0 | Apache-2.0 | Node scripts and SDK (installed with `npm ci`). |
| `@noble/post-quantum`, `@noble/curves`, `@noble/hashes` | 0.7.1, 2.5.0, 2.5.0 | MIT | ML-DSA-44 signing, P-256, SHA-256 (Node scripts and SDK). |
| `ieee754`, `smol-toml` (transitive) | 1.2.1, 1.9.1 | BSD-3-Clause | Transitive dependencies of the Stellar SDK. |
| All other npm packages (transitive) | see `scripts/package-lock.json` | MIT | |
| `typescript`, `@types/node` | 5.9.3, 22.20.8 | Apache-2.0, MIT | SDK dev dependencies: type-checking only. |
| OpenZeppelin threshold-policy example | v0.8.0 | MIT | Deployed on testnet as a test fixture for the bypass test; code not included. |
| Reflector oracle (testnet contract) | — | — | Called on-chain for XLM/USD prices; no code included. |
| OpenZeppelin WebAuthn verifier (testnet contract) | — | — | Called on-chain; no code included. |

## Prior work this project builds on or was compared with

See also `docs/PRIOR_ART.md`. Manatee Wallet (passkey + ML-DSA wallet; verifier reused), OpenZeppelin spending-limit policy, Nido / Perch (passkey + ML-DSA-65 policies), LATTICE (per-call ML-DSA OZ policy), AegisQ (Reflector USD limit in a custom account), brunomlr/mldsa-smart-account-demo, OpenZeppelin stellar-contracts issue #1014, and the Stellar docs page "Choosing an ML-DSA Setup". No code from these was copied apart from the Manatee verifier listed above.

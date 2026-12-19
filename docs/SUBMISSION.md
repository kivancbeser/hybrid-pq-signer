# Submission materials

Copy-ready English answers. Nothing is submitted automatically. Testnet only, unaudited, no users yet.

**Project:** Hybrid PQ Signer · **Category:** Open / Builder Tools
**Tagline:** Give AI agents a budget without giving them control of your treasury.
**Links:** [repository](https://github.com/kivancbeser/hybrid-pq-signer) · [live demo](https://hybrid-pq-signer-experimental.vercel.app/) · [Judge tour](https://hybrid-pq-signer-experimental.vercel.app/#judge) · [video](https://hybrid-pq-signer-experimental.vercel.app/watch.html) · [Judge guide](JUDGE_GUIDE.md) · [evidence](EVIDENCE.md)

## What does it do? (short)
Hybrid PQ Signer lets AI agents pay on Stellar without controlling the treasury. Each agent gets its own key, approved recipients and spending limits, and several agents can share one budget. Soroban contracts check every payment, so a fooled model or a stolen agent key cannot pass the limits. When a purchase is larger, the owner approves that one payment with a passkey and a post-quantum signature. It is open source: contracts, a JavaScript SDK, a read-only MCP server and a live testnet demo.

## What does it do? (long)
AI agents can already buy data and services, but an agent that can pay usually holds a key that can pay anyone, any amount. Hybrid PQ Signer moves the limits from the agent's app to Stellar. Each agent gets its own key and rule on an OpenZeppelin smart account: approved recipients, a limit per payment, a rolling 24-hour budget, an expiry date and one budget shared by all agents. A Soroban contract checks every payment. If one is refused, the owner can approve exactly that payment with a passkey and a post-quantum ML-DSA signature, and the agent's permission does not grow. One owner key can suspend all agents. The project includes open-source contracts, a JavaScript SDK, a read-only MCP server and a live demo without login. It runs on testnet only, is not audited and has no users yet.

## How does it use Stellar? (short)
Soroban contracts enforce the rules inside OpenZeppelin smart accounts, so Stellar itself refuses a payment that breaks a limit. Reflector prices turn the budget into USD. Agents buy data over x402 with the official Stellar library, in testnet XLM and in Circle's testnet USDC. Larger payments use passkeys and the native ML-DSA verification that Protocol 30 added. Optional integrations use Fystack's open-source MPC engine for agent keys and Fystack Cloud's sandbox for shop revenue. Every confirmed payment links to its testnet transaction.

## How does it use Stellar? (long)
Everything that decides runs on Stellar. Our Soroban policy contracts plug into OpenZeppelin smart accounts 0.8.0 and check recipient, amount, budget and expiry before a token moves. Reflector's price feed turns limits into USD; a missing or old price stops the payment. Agents pay for data over x402 with the official Stellar library, tested with XLM and Circle's testnet USDC. Larger payments need a passkey and an ML-DSA signature, checked with the native verification from Protocol 30. Compatible accounts can be upgraded in place and keep their address. Two Fystack parts are separate: its open-source MPC engine can split an agent's key over three nodes, and a Fystack Cloud sandbox wallet received a shop's revenue. That deposit is confirmed; the withdrawal is still waiting for approval. The links below open real testnet transactions. Mainnet was not used.

---

# Historical: submission text of v0.1.x (18 December 2026)

Kept for the record. Links and test counts below are from that version.

Copy-ready answers for the hackathon forms (English). Nothing has been submitted automatically. Testnet only, unaudited.

**Build Your Bridge:** the official form was not publicly available to us, so every field below is written to be pasted as-is or trimmed. Preferred track: **Open / Builder Tools** (developer infrastructure for wallets).
**Stellar Hacks: Full Orbit:** official requirements (DoraHacks) are a public repository with a README covering what, who and how to run, something running on testnet with contract IDs or transaction hashes, and run instructions or a live link. The video is optional. All three are covered below.

## Title
Hybrid PQ Signer

## Tagline
Adaptive security for existing Stellar smart accounts.

## Track
Open / Builder Tools. Hybrid PQ Signer is reusable infrastructure for wallet developers: a policy contract, an SDK and a reference demo.

## Links
- Video: https://github.com/kivancbeser/hybrid-pq-signer/releases/tag/v0.1.1 (demo-90s.mp4, teaser-30s.mp4). Direct file: https://github.com/kivancbeser/hybrid-pq-signer/releases/download/v0.1.1/demo-90s.mp4
- Repository: https://github.com/kivancbeser/hybrid-pq-signer
- Live demo (testnet): https://hybrid-pq-signer.vercel.app/
- Fallback (GitHub Pages): https://kivancbeser.github.io/hybrid-pq-signer/
- Evidence (explorer links): https://github.com/kivancbeser/hybrid-pq-signer/blob/main/docs/EVIDENCE.md
- Judges' guide: https://github.com/kivancbeser/hybrid-pq-signer/blob/main/docs/GETTING_STARTED.md

## Short description (≈50 words)
Hybrid PQ Signer helps wallets make existing OpenZeppelin smart accounts quantum-ready without changing their address. **Scan** finds every path a classical key can still use alone. **Upgrade** adds passkey + ML-DSA authorization in the add–test–tighten order. **Protect** keeps small payments to one passkey within an on-chain, Reflector-priced USD allowance.

## Detailed description
Protocol 30 made ML-DSA signatures verifiable on Stellar. Two practical problems remain.

- **Size.** ML-DSA authorizations are large. In our testnet runs a payment signed with passkey + ML-DSA is 5.6 kB, against 2.2 kB for a passkey-only one. Requiring ML-DSA for every payment makes everyday use heavy.
- **Existing accounts.** The accounts people already have are passkey-only, and upgrading them is easy to get wrong. A threshold policy, a leftover rule, or a rule scoped to the account itself can leave a classical-only path open while the account looks upgraded.

Hybrid PQ Signer is infrastructure for wallet teams, not a new wallet. It has three parts.

1. **Scan.** Reads an account's authorization rules on-chain and reports, for each one, whether a classical key alone can act. It is conservative. Unknown policies, unknown verifiers, unreadable rules and expiring admin rules give *review*, never *protected*. Classic G-accounts and non-OZ contracts are reported as unsupported.
2. **Upgrade.** Follows Stellar's *Adding ML-DSA to an Existing Account* guidance.
   - Add a non-expiring passkey + ML-DSA admin rule, without removing anything.
   - Prove it on-chain. A corrupted signature and a different key must be refused.
   - Add the allowance rule.
   - Only then remove the old passkey-only admin rule.

   Progress is read from the chain, so an interrupted upgrade resumes safely. The address and balance never change.
3. **Protect.** A reusable OpenZeppelin policy contract keeps a cumulative rolling-24-hour USD budget per account, priced by Reflector.
   - Payments within the budget need one passkey.
   - Larger payments and every admin change or code upgrade need the ML-DSA signature too.
   - Splitting payments, concurrent submissions, other tokens and payments made through another contract all count against the same budget.

Delivered as Soroban contracts, a small JavaScript SDK with TypeScript declarations, and a web demo built on that SDK. Each visitor's browser creates its own testnet keys.

## User benefits
- **For end users:**
  - Keep the account and address they already have.
  - Everyday payments stay one Touch ID.
  - Large payments and every account change need a post-quantum signature too.
- **For wallet teams:**
  - A scanner that shows exactly which rules still let a classical key act alone.
  - An upgrade path that cannot remove the old path before the new key is proven.
  - A drop-in OpenZeppelin policy, so there is no custom account contract to maintain.
- **For the ecosystem:** a concrete, tested path from Stellar's quantum-readiness guidance to accounts that are already deployed.

## Core features
1. **Scan:** an on-chain rule inspector with compatibility detection (`tested` / `interface-match` / `unsupported`). It is conservative: it never reports unknown setups as secure.
2. **Upgrade:** a planner for add → test → protect → tighten that resumes after interruption and refuses configurations it cannot reason about.
3. **Protect:**
   - A rolling-24-hour cumulative USD allowance priced by Reflector, shared across rules and tokens.
   - Hybrid signatures above it.
   - Admin changes and code upgrades always need both signatures.
4. **SDK:** JavaScript with TypeScript declarations covering inspection, upgrade planning, policy installation, allowance reads, and signed but unsubmitted transaction preparation.
5. **Live demo:** each visitor gets browser-local testnet keys; explorer links, transaction size and fee are shown for every transaction.

## Integrations and attribution
- **OpenZeppelin `stellar-contracts` 0.8.0:** smart account (unchanged multisig example), WebAuthn verifier and policy framework. Our policy implements OZ's `Policy` trait.
- **Reflector:** SEP-40 XLM/USD price feed on testnet. Prices that are stale (default limit 15 minutes), future-dated, zero or negative are refused on-chain.
- **Manatee Wallet:** the ML-DSA verifier is Manatee's source, used unchanged (MIT, commit `e243f900…`, licence in `THIRD_PARTY_LICENSES/`). Signatures are format-compatible, and results were cross-checked against Manatee's deployed verifier.
- **Stellar docs:** the upgrade order follows *Adding ML-DSA to an Existing Account*.

## SDK integration (short)
```bash
git clone https://github.com/kivancbeser/hybrid-pq-signer && cd hybrid-pq-signer/sdk && npm ci --ignore-scripts
node examples/scan-upgrade-protect.mjs   # testnet, no keys needed
```
`inspectAccount` → `planUpgrade` → `client.invokeAsAccount` per step → `getAllowance`. Full guide: docs/INTEGRATION.md.

## Problem and solution
| Problem | Solution |
|---|---|
| ML-DSA on every payment makes wallets heavy (5.6 kB vs 2.2 kB envelopes). | Require it only above a cumulative USD allowance and for admin actions. |
| Existing passkey-only accounts hold the funds, and new wallets mean migrations. | Upgrade in place: same address, same balance. |
| Upgrades are easy to get wrong (threshold bypasses, leftover admin rules). | A scanner that refuses to call unknown setups secure, and a planner that only tightens after the ML-DSA key is proven on-chain. |
| Per-transaction limits can be split. | A cumulative rolling budget, enforced on-chain and tested under concurrency and nested calls. |

## Technical architecture
- **Account:** OpenZeppelin `stellar-accounts` 0.8.0 multisig account, unchanged.
  - Rule A (`Default`): passkey + ML-DSA, no policy, so both are required.
  - Rule B (`CallContract(XLM)`): passkey + USD tier policy.
- **Verifiers:** OpenZeppelin WebAuthn verifier (P-256); ML-DSA verifier with Manatee Wallet's source, unchanged (MIT), CAP-0087 host functions (Protocol 30).
- **Policy:** `usd-tier-policy`, soroban-sdk 28, 18 unit tests.
  - Reflector SEP-40 prices; stale, future and non-positive prices are refused.
  - USD rounded up; at most 64 spends per window, failing closed beyond that.
  - Only `transfer(from = account)` on the configured token passes.
- **SDK:** `inspectAccount`, `planUpgrade`, `usdPolicyParams`, `getAllowance`, `prepareAccountCall` (signs only the exact requested invocation).
- **Demo:** static site on GitHub Pages; dependencies pinned and vendored.

Diagram: README → Architecture.

## Innovation and ecosystem impact
- **What already exists:**
  - Hybrid passkey + ML-DSA wallets (Manatee).
  - In-place upgrade guidance (Stellar docs).
  - Token-unit spending limits (OpenZeppelin).
- **What we combine:** to our knowledge, no public project brings these together as reusable tooling for **existing** OZ accounts:
  - a conservative risk scanner;
  - an upgrade planner that enforces add–test–tighten;
  - an oracle-priced cumulative allowance that decides when the post-quantum signature is required.
- **No priority claims:** we claim neither to be first nor any adoption. See [PRIOR_ART.md](PRIOR_ART.md).
- **Ecosystem impact:**
  - Any wallet on OZ smart accounts can adopt this without redeploying user accounts.
  - The scanner flags configurations, such as OZ's threshold-policy example, that can quietly make ML-DSA optional.

## Testnet evidence
See [EVIDENCE.md](EVIDENCE.md). Highlights:

- **Real Touch ID passkey:** account `CD3IFJ2…ADMFZ`, with a hybrid-signed policy installation verified on-chain. Listed separately from all software-passkey runs.
- **Real Touch ID on the production domain** (https://hybrid-pq-signer.vercel.app, 2026-12-18):
  - An existing passkey-only account (`CDKZRR…UDVZR5`) was upgraded in place: add → test (corrupted ML-DSA signature refused) → protect → tighten.
  - Then three payments: a passkey-only payment within the allowance, a #5110 refusal above it, and the same amount with passkey + ML-DSA.
  - Every hash was read back from Horizon (EVIDENCE §1.1).
- **Software passkey runs:**

  | Suite | Result |
  |---|---|
  | SDK upgrade add → test → protect → tighten + adaptive payments | 16/16 |
  | Adversarial configurations + concurrency | 5/5 |
  | Nested calls | 5/5 |
  | Earlier direct upgrade with failure paths | 23/23 |
  | End-to-end payments | 18/18 |

- **Unit tests:** verifier 6/6, policy 18/18, scanner 19/19.
- **Cross-check:** identical results against Manatee's deployed verifier.
- **Measured:** passkey payment 2.2 kB; hybrid payment 5.6 kB / 0.0022 XLM.

## Roadmap
1. A native-unit cap next to the USD cap, plus an optional second oracle, to reduce trust in a single oracle.
2. Scanner and planner support for threshold and weighted policies, and for OZ 0.9.
3. Rust integration tests against the real account, an independent audit, then an npm package.
4. Separate-device custody and recovery for the ML-DSA key.

## Honest status
- Testnet only, unaudited, not production-ready.
- Tested with OZ 0.8.0 and XLM only.
- The oracle is trusted.
- Payments within the allowance are not post-quantum protected.
- The ML-DSA key is kept in browser storage in the demo.
- The product video uses a software passkey, disclosed on screen. The real Touch ID run is documented separately with screenshots and hashes (EVIDENCE §1.1).
- Built with substantial AI assistance (see README).

## 90-second video script
| Time | Screen | Voice-over |
|---|---|---|
| 0:00–0:08 | Live demo, Dashboard: Scan / Upgrade / Protect | "Hybrid PQ Signer: adaptive security for the Stellar smart accounts people already have." |
| 0:08–0:20 | Scan & upgrade → scan a passkey-only account | "The scanner reads the account's rules on-chain. One passkey can do everything, including upgrades. Unprotected." |
| 0:20–0:30 | Step 1: Touch ID pays 20 XLM alone | "One classical key moves any amount." |
| 0:30–0:48 | Add → Test (corrupted signature refused, then the real test) | "We add a passkey plus ML-DSA rule, remove nothing, and prove the new key on-chain. A corrupted signature is refused." |
| 0:48–1:00 | Protect → Tighten; before/after table | "Then the allowance rule, then the old path is removed. Same address, same balance. Large payments and admin changes now need ML-DSA." |
| 1:00–1:15 | Guided demo: small payment (2.2 kB) · large passkey-only → #5110 · large hybrid → success (5.6 kB) | "Everyday payments stay light. Above the USD allowance, the contract demands the post-quantum signature." |
| 1:15–1:25 | Developers tab, SDK snippet, EVIDENCE.md | "It's an SDK and a reusable OpenZeppelin policy, and every claim links to a testnet transaction." |
| 1:25–1:30 | Testnet banner | "Testnet only, unaudited, MIT. Built for Stellar wallets." |

Record with a real passkey on the live demo. If any software-passkey footage is used, say so on screen.

## Evidence checklist
- [x] Public repository: README, run instructions, licence, third-party notices, SECURITY.md
- [x] Testnet contract IDs and transaction hashes
- [x] Real Touch ID evidence kept separate from software-passkey runs
- [x] Add → test → tighten; adversarial, concurrency and nested-call tests
- [x] Unit tests, TypeScript check, cross-verification with Manatee's verifier
- [x] Measured transaction sizes and fees
- [x] Prior-art comparison; no "first" claims; AI-assistance disclosure
- [x] Live demo deployed and smoke-tested (see STATUS.md)
- [x] Real Touch ID run of the in-place upgrade on the production domain (EVIDENCE §1.1)
- [ ] Demo video

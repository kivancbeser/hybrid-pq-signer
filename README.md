# Hybrid PQ Signer

> **Judges and reviewers: start with the [Judge guide](docs/JUDGE_GUIDE.md)** · [Live demo](https://hybrid-pq-signer-experimental.vercel.app/) · [Video](https://hybrid-pq-signer-experimental.vercel.app/watch.html) · **Developers:** [Quick start](docs/v030/DEVELOPER_QUICKSTART.md)
>
> 🧪 **Experimental branch.** Latest published preview: [v0.3.0-alpha.5](https://github.com/kivancbeser/hybrid-pq-signer/releases/tag/v0.3.0-alpha.5). Testnet only, unaudited, not for real funds. Stable version: [`main`](https://github.com/kivancbeser/hybrid-pq-signer/tree/main) (v0.1.2).
> Release notes: [docs/v030/RELEASE_NOTES_v0.3.0-alpha.5.md](docs/v030/RELEASE_NOTES_v0.3.0-alpha.5.md).

[![ci](https://github.com/kivancbeser/hybrid-pq-signer/actions/workflows/ci.yml/badge.svg)](https://github.com/kivancbeser/hybrid-pq-signer/actions/workflows/ci.yml)
[![live demo](https://img.shields.io/badge/live%20demo-testnet%20beta-2ea44f)](https://hybrid-pq-signer.vercel.app/)
[![network](https://img.shields.io/badge/network-Stellar%20testnet%20only-orange)](docs/EVIDENCE.md)
[![status](https://img.shields.io/badge/status-unaudited-red)](SECURITY.md)
[![license](https://img.shields.io/badge/license-MIT-blue)](LICENSE)

**Programmable authorization for Stellar wallets, treasuries and AI agents. Give AI agents a budget without giving them control of your treasury.**

Contracts on Stellar enforce spending limits, approved recipients and shared budgets. Small payments need one key; larger ones and every change need a passkey plus a post-quantum ML-DSA signature; AI agents get their own restricted keys. Open-source contracts, account scanner, upgrade planner and SDK. Status: **Testnet Beta / Developer Preview**.

**Live demo (v0.3 preview, no login):** https://hybrid-pq-signer-experimental.vercel.app/ · **Video, 1:58:** [watch in the browser](https://hybrid-pq-signer-experimental.vercel.app/watch.html) · stable app (v0.1.2): https://hybrid-pq-signer.vercel.app/ · fallback: https://kivancbeser.github.io/hybrid-pq-signer/ · **Try it:** [Getting Started](docs/GETTING_STARTED.md) · **Wallet developers:** [Integration guide](docs/INTEGRATION.md) · **Evidence:** [docs/EVIDENCE.md](docs/EVIDENCE.md)

[![Watch the demo](web/media/demo.jpg)](https://hybrid-pq-signer-experimental.vercel.app/watch.html)

## AI agents with a budget (v0.3, experimental)
Each agent gets its own key and its own rule on the smart account. The contract checks every payment.

| What you can do | State | Evidence |
|---|---|---|
| Give several agents their own limits and approved payees, plus one budget they share | Testnet | [40 of 40 scenarios](docs/v030/e2e-agent-testnet-2026-12-19T114218.json) |
| Let an agent buy data over HTTP with x402 | Testnet | [x402/](x402/README.md) |
| Let a real AI model choose what to buy. It never holds a key | One recorded testnet run with Claude. **A script stood in for the owner** | [run](docs/v030/agent-desk-model-run.json) |
| Approve one payment above the limit with both owner keys | Testnet. In the live demo, you decide | [Playground](https://hybrid-pq-signer-experimental.vercel.app/) |
| Add, replace, revoke and stop agents; read and download every decision | Testnet, in the Playground | [reviewer guide](docs/v030/REVIEWER_QUICKSTART.md) |
| Pay in USDC | Circle's testnet USDC, software keys | [EVIDENCE 7.5](docs/EVIDENCE.md) |
| Split an agent's key over three nodes ([Fystack's open-source engine](integrations/fystack-mpc/README.md)) | Testnet, local development cluster | [evidence](integrations/fystack-mpc/evidence.json) |
| Keep a shop's revenue in a [Fystack Cloud](integrations/fystack-cloud/README.md) wallet | Sandbox. **Withdrawal requested, not completed** | [evidence](integrations/fystack-cloud/evidence.json) |

The first owner key alone can stop all agents. Starting them again needs both keys. Payments inside an agent's limits are **not** post-quantum protected.
An agent payment costs about 0.07 XLM in fees, its first one 0.55 XLM. An experimental contract (v8) lowers this; v7 stays the default ([measurements](docs/v030/BENCHMARKS.md)).

> **v0.2.0 release candidate (branch `dev/v0.1.2-hardening`, stable testnet fallback, not yet on the stable site):** dual-limit policy v2 deployed to a separate testnet address (shared rolling-24 h USD limit + per-token unit caps + price band), XLM + USDC, a scanner that reports the account's own rules and external token approvals separately (quick / deep scan), **v2 in the web app** (create, upgrade to v2, limits, previews, user-initiated v1 → v2 migration that waits for an empty 24-hour window), and SDK v0.2.0-rc.1. See [RELEASE_NOTES_v0.2.0.md](docs/RELEASE_NOTES_v0.2.0.md). The stable site still runs v0.1.2 (v0.1.1 plus a security fix).

> ⚠️ **Testnet only · unaudited · do not use real funds.** Payments within the allowance are authorized by the passkey alone and are therefore **not** post-quantum protected. See [SECURITY.md](SECURITY.md).

| | | |
|---|---|---|
| **Scan** authorization risks | Inspect an OpenZeppelin smart account's authorization rules on-chain and list every path a classical key can still use alone. Unknown policies, verifiers and unreadable rules are never reported as safe. | `inspectAccount` · web *Scan & upgrade* tab |
| **Upgrade** existing compatible accounts | Add hybrid passkey + ML-DSA authorization **without changing the account address**, following Stellar's *add first, test, then tighten*: the ML-DSA key is proven on-chain before the old passkey-only path is removed. | `planUpgrade` · resumable after interruptions |
| **Protect** high-value transactions | Everyday payments with one passkey signature up to a **cumulative rolling-24h USD allowance**, priced by Reflector and enforced by a reusable OZ policy contract. Anything above it — and every admin change or code upgrade — needs the post-quantum signature too. | `usd-tier-policy` · `getAllowance` |

### Who it is for
| Audience | Today (implemented, testnet) | Future use cases (not built) |
|---|---|---|
| Stellar wallet developers | Policy contract, scanner, upgrade planner, SDK with TypeScript types | npm package, OZ 0.9 support |
| Individual smart account users | Passkey for daily spending, ML-DSA above the allowance (via the web demo) | Separate-device ML-DSA custody and recovery |
| Treasury platforms, payment providers, DAOs | Same policy contract, configurable USD allowance | Threshold/weighted policies, per-operator budgets |
| AI agent payment systems | Agent keys with budgets, recipients and expiry; human approval above them; x402 purchases (v0.3 preview) | Hosted facilitator, more payment schemes |

It is not a new wallet. It is infrastructure that wallet teams can add to the OZ smart accounts their users already have: a policy contract, a small JavaScript SDK (TypeScript declarations included), and a web demo that runs on that SDK.

| Security scanner (read-only scan of the account created with a real Touch ID passkey) | Upgrade: what the passkey alone can do, before and now |
|---|---|
| ![Security scanner](docs/img/scanner.jpg) | ![Before and after the upgrade](docs/img/upgrade-before-after.jpg) |

<sub>The before/after screenshot above comes from a run of the web demo with a software test authenticator. Screenshots of the real Touch ID upgrade on the production domain are in [EVIDENCE §1.1](docs/EVIDENCE.md).</sub>

## Why

Protocol 30 ([CAP-0087](https://github.com/stellar/stellar-protocol/blob/master/core/cap-0087.md)) added native ML-DSA verification to Soroban. ML-DSA authorizations are large — our ML-DSA payment envelopes measure **5.6 kB versus 2.2 kB** for a passkey-only payment (testnet, [EVIDENCE §2](docs/EVIDENCE.md)) — so requiring them for every coffee makes wallets heavier, while never requiring them leaves balances exposed to a future quantum attacker. Stellar's *Choosing an ML-DSA Setup* suggests requiring ML-DSA only for sensitive actions such as transfers above a limit, and *Adding ML-DSA to an Existing Account* describes how to upgrade in place. This project turns that guidance into reusable pieces: a scanner that finds what still bypasses ML-DSA, an upgrade planner that follows the safe order, and an on-chain USD allowance.

We do not claim to be the first quantum-resistant wallet or the first in-place upgrade. See [prior art](docs/PRIOR_ART.md).

## Architecture

```mermaid
flowchart LR
  subgraph Client["Wallet / web demo (sdk/)"]
    PK["Passkey<br/>(Touch ID, P-256)"]
    PQ["ML-DSA-44 key<br/>(demo: browser storage)"]
    SC["Scan · planUpgrade · getAllowance"]
  end
  subgraph Account["OpenZeppelin smart account (unchanged, v0.8.0)"]
    R0["Admin rule · Default<br/>signers: passkey + ML-DSA<br/>no policy → both required"]
    R1["Everyday rule · XLM transfers<br/>signer: passkey<br/>policy: USD tier"]
  end
  WV["WebAuthn verifier<br/>(OpenZeppelin)"]
  MV["ML-DSA verifier<br/>(Manatee source, MIT)"]
  POL["USD tier policy<br/>rolling 24h, cumulative"]
  RF["Reflector oracle<br/>XLM/USD"]
  TOK["XLM token (SAC)"]
  PK --> R0 & R1
  PQ --> R0
  R0 --> WV & MV
  R1 --> WV
  R1 --> POL --> RF
  Account --> TOK
  SC -. "get_context_rule (read-only)" .-> Account
```

### v0.3 preview: agents, x402 and Fystack
```mermaid
flowchart LR
  O1["Owner: first key<br/>(passkey)"] --> EM["Emergency rule<br/>stop or revoke only"]
  O2["Owner: first key + ML-DSA"] --> AD["Admin rule<br/>large payments, all changes"]
  AG["AI agent key"] --> AR["Agent rule · agent-policy<br/>budget, recipients, expiry"]
  MPC["Optional: Fystack mpcium<br/>(open source, self-hosted)<br/>2 of 3 nodes"] -. "holds the agent key" .-> AG
  subgraph Account["OpenZeppelin smart account"]
    EM
    AD
    AR
  end
  RF["Reflector price"] -.-> AR
  AR -- "1 · x402 purchase<br/>(contract call)" --> SH["Shop's own<br/>Stellar account"]
  SH -- "2 · normal payment,<br/>memo = sale hash" --> FY["Fystack Cloud sandbox<br/>hosted MPC wallet"]
  FY -. "3 · withdrawal requested,<br/>completion pending" .-> OUT["Payout address"]
```
The two Fystack parts are separate. `mpcium` protects an **agent's key** and runs on our own machine. Fystack **Cloud** holds the **shop's revenue**
and was run against the real sandbox. Step 2 exists because the sandbox did not list a deposit made directly by a contract call in our test
([details](integrations/fystack-cloud/README.md)).

**Payment authorization.** The client simulates the call, computes the OZ auth digest and refuses to sign anything but the requested invocation. Within the allowance it signs once with the passkey on the everyday rule; above it, with passkey **and** ML-DSA on the admin rule. On-chain, each signature is checked by its verifier; the policy only accepts `transfer(from = account)` on its token, prices it with Reflector (rounded up; stale, future or non-positive prices refused) and checks the rolling 24-hour total. Everything else — `approve`, other contracts, rule and signer changes, upgrades — only matches the admin rule.

**Upgrade (add → test → protect → tighten).**

```
before   rule 0 Default: passkey                     passkey alone can do anything
add      rule 1 Default: passkey + ML-DSA  [passkey] nothing removed; rule 0 still works
test     1 stroop via rule 1  [passkey + ML-DSA]     a corrupted or different ML-DSA key is refused
protect  rule 2 XLM: passkey + USD policy  [both]
tighten  remove rule 0                     [both]    only after the test passed; rule 1 is non-expiring
after    small payments: passkey · everything else: passkey + ML-DSA · same address, same balance
```

## Evidence

Everything on Stellar testnet, with explorer links: **[docs/EVIDENCE.md](docs/EVIDENCE.md)**. Real-device Touch ID results are listed separately from automated runs that use a software P-256 passkey.

| What | Result |
|---|---|
| Real Touch ID passkey: account + hybrid-signed policy change verified on-chain | [§1](docs/EVIDENCE.md) |
| Real Touch ID on the production domain (hybrid-pq-signer.vercel.app): full in-place upgrade add → test → protect → tighten, then a passkey-only payment within the allowance, a #5110 refusal above it, and the hybrid payment. 9 submitted transactions plus 3 expected refusals, all read back from Horizon | [§1.1](docs/EVIDENCE.md) |
| SDK upgrade add → test → protect → tighten, adaptive payments, tx size and fee | 16/16 · [§2](docs/EVIDENCE.md) |
| Adversarial configurations: threshold policy bypass, leftover admin rule, self-scoped admin rule, control, concurrent spending | 5/5 · [§3](docs/EVIDENCE.md) |
| Nested calls: payment made inside another contract is still priced and capped; outer call needs ML-DSA | 5/5 · [§3](docs/EVIDENCE.md) |
| Earlier direct upgrade: interruption, failed stage 2, wrong key, key rotation, address and balance per phase | 23/23 · [§4](docs/EVIDENCE.md) |
| Adaptive payments, splitting, `approve`, admin and upgrade attempts, replay | 18/18 · [§5](docs/EVIDENCE.md) |
| ML-DSA verifier vs `@noble/post-quantum` (44/65/87, negative cases) | 6/6 `cargo test` |
| Same vectors on our verifier and **Manatee's deployed verifier** | identical (`docs/cross-verify-testnet-2026-12-17.txt`) |
| USD tier policy (limit boundaries, rounding, rolling window, splitting, prices, non-transfer calls, history cap) | 18/18 `cargo test` |
| Dual-limit policy v2 on testnet: within both limits, split payments, wrong low price vs unit cap, out-of-band / stale / missing prices fail closed, refused attempts consume nothing, concurrent overspend (one lands, one fails on-chain), two rules share one budget, v1 + v2 side by side flagged | 31 checks · [docs/v2-testnet-2026-12-18.json](docs/v2-testnet-2026-12-18.json) |
| XLM + USDC under one shared USD budget, with real testnet USDC transfers (2026-12-19) | 19/19 · [usdc-dual-limit-testnet.json](docs/v030/usdc-dual-limit-testnet.json) |
| Pre-upgrade token approval bypass reproduced, detected, revoked with passkey + ML-DSA (passkey alone refused) | 13/13 · [SECURITY_REVIEW_v0.1.2.md](docs/SECURITY_REVIEW_v0.1.2.md) |
| Config change between upgrade stages, test-evidence misuse | 12/12 · [docs/stages-testnet-2026-12-18.json](docs/stages-testnet-2026-12-18.json) |
| Interop: hybrid rule using **Manatee's deployed ML-DSA verifier**, full upgrade, scan protected | [docs/interop-manatee-testnet-2026-12-18.json](docs/interop-manatee-testnet-2026-12-18.json) |
| Dual-limit policy v2 unit tests | 27/27 `cargo test` |
| Scanner / planner / approval-discovery unit tests | 49 / 40 / 13 · `node scripts/test-*.mjs` |
| SDK type declarations (`index.d.ts`) + TypeScript consumer example | `npm run typecheck` (TypeScript 5.9.3) · `npm run consumer` |

Measured on testnet (signed envelope / fee charged): passkey-only payment **2.2 kB**; passkey + ML-DSA payment **5.6 kB / 0.0022 XLM**. The first payment under the policy costs more (~0.22 XLM), most likely because it creates the account's spending-history entry (storage rent).

### Testnet contracts

| Contract | Address |
|---|---|
| ML-DSA verifier (Manatee source, unchanged) | `CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF` |
| USD tier policy (v1) | `CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU` |
| Dual-limit policy v2 (separate deployment, 2026-12-18) | `CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32` |
| Circle testnet USDC (SAC) | `CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA` |
| TEST-ONLY settable oracle (fixture for fail-closed tests; never trusted) | `CDR6YHSWFVDL53CD4I37XNEWPLC5ICOEV2Q5TK4DKR2ZJHOVWHND3L5F` |
| WebAuthn verifier (OpenZeppelin) | `CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6` |
| Reflector oracle (CEX/DEX, USD) | `CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63` |
| Smart account Wasm hash (OZ multisig example v0.8.0) | `223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c` |
| OZ threshold-policy example (test fixture only, for the bypass test) | `CD7GZSQVJ4LDDAFU2NFX6ROFW4MCQW35MSJ3PWVWWTJXWLNUUNWDEG7V` |

## Compatibility

| | Scan | Upgrade | Notes |
|---|---|---|---|
| OpenZeppelin `stellar-accounts` 0.8.0 account (Wasm `223a4d56…`) | ✅ | ✅ tested | reported as `tested` |
| Other accounts exposing `get_context_rules_count` / `get_context_rule` | ✅ | ⚠️ untested | reported as `interface-match`; Stellar's guide notes OZ < 0.8.0 signs a different digest |
| Admin rules with threshold or other policies, delegated or unknown signers | ✅ flagged for review | ❌ refused by `planUpgrade` | needs manual review |
| Any account with code, verifier, policy or oracle Wasm that differs from the reviewed hashes, an invalid policy configuration, an incomplete read or an active token approval | ✅ reported `review` | ❌ refused | since v0.1.2 (branch); see [COMPATIBILITY.md](docs/COMPATIBILITY.md) |
| Other contracts, classic `G…` accounts | ❌ unsupported | ❌ | classic accounts cannot run contract policies |
| **Assets** | XLM tested (v1, v2). USDC (Circle testnet) with v2 and with the agent policy: transfers, caps and refusals tested on testnet. Other tokens unsupported. | | |
| **Signers** | OZ WebAuthn verifier (P-256 passkeys); ML-DSA-44 via the Manatee verifier. | | |

## Try it

**Web demo** — https://hybrid-pq-signer.vercel.app/ (primary), https://kivancbeser.github.io/hybrid-pq-signer/ (fallback), or locally. Passkeys are bound to the site that created them, so each hosted copy has its own passkeys and testnet accounts. Each visitor's browser creates its own passkey, ML-DSA key and throwaway Friendbot fee payer; nothing is shared and no key leaves the browser (stored in that browser's localStorage, testnet only). Needs a browser with passkeys and import maps: current Chrome, Edge, Safari 16.4+ or Firefox 108+, on HTTPS or `localhost`.

```bash
git clone https://github.com/kivancbeser/hybrid-pq-signer.git && cd hybrid-pq-signer
python3 -m http.server 5174 --bind 127.0.0.1
# open http://localhost:5174/web/   (needs a passkey-capable browser, e.g. Touch ID on macOS)
```

Browser dependencies are vendored in `web/vendor/` (exact pinned files, regenerated by `scripts/vendor-web.sh`), so no build step is needed. Dashboard → **Create with passkey** → **Enable · hybrid sign**; then **Guided demo** and **Scan & upgrade**. The scanner also works read-only on any testnet account you paste in.

**SDK** — see [sdk/README.md](sdk/README.md):

```bash
cd sdk && npm ci --ignore-scripts
npm run typecheck                         # index.d.ts + TypeScript consumer
npm run consumer                          # read-only Scan of a testnet account from TypeScript
node examples/scan-upgrade-protect.mjs    # Scan → Upgrade → Protect on testnet, no keys needed
node test/security-testnet.mjs            # adversarial configurations
node test/nested-testnet.mjs              # payments through another contract (needs: cd contracts/test-forwarder && stellar contract build)
```

```js
import { createClient, inspectAccount, planUpgrade, usdPolicyParams, getAllowance } from './sdk/src/index.js';
const client = createClient({ readSource: feePayer.publicKey() });
const insp = await inspectAccount(client, account);                 // Scan
for (const step of planUpgrade(insp, { passkey, mldsa, token, policy, params, tested, testRecipient }))
  await client.invokeAsAccount({ feePayer, account, ...step, signers: pick(step.signers) }); // Upgrade
await getAllowance(client, policy, account);                        // Protect
```

**Tests**

```bash
node scripts/test-scanner.mjs
(cd contracts/ml-dsa-verifier && cargo test)
(cd contracts/usd-tier-policy && cargo test)
```

Other testnet scripts (`scripts/`, need the stellar CLI 30+ with a funded identity `pq-deployer` and macOS Keychain): `e2e-testnet.mjs`, `upgrade-existing-testnet.mjs`, `cross-verify.sh`, `build-account-wasm.sh` (rebuilds the OZ account Wasm and checks its hash), `build-evidence.mjs`.

## Use cases

| Use case | Fit | Status |
|---|---|---|
| Consumer passkey wallets | Touch ID for daily spending; ML-DSA for large transfers and every admin change | **Implemented** (demo) |
| Wallet infrastructure / developer tooling | Scanner, upgrade planner and policy for wallets already on OZ accounts | **Implemented** (SDK + contracts) |
| Corporate treasuries | Staff pay small invoices with passkeys; large transfers need a separately held PQ key | Possible integration |
| AI agent payments | An agent spends within a USD budget; more needs a human's hybrid signature | **Implemented** (v0.3 preview, testnet) |
| DAO treasuries | Small grants within a budget, larger ones through the hybrid rule | Possible integration |
| Escrow / milestones (e.g. Trustless Work) | A smart account as release signer | Investigated only — see Limitations |

## Limitations

- Payments within the allowance are **not** post-quantum protected — the allowance is the user's risk choice.
- The **oracle is trusted** under v1: a wrong low price raises the effective allowance. The v2 dual-limit policy (deployed on testnet) bounds that with a per-token unit cap and a price band; within the band a wrong price still shifts the USD accounting.
- A scan can never establish **full** account security: approval history is only searched in recent RPC history (about 7 days). The best real-world result is **"rules protected · approvals not fully checked"**.
- v1 and v2 allowance rules must not coexist on one account (their limits add up); migrate with `planPolicyMigration` ([MIGRATION_v0.2.md](docs/MIGRATION_v0.2.md)). Spending history does not carry over, so the SDK and web app only migrate or change limits once the 24-hour window is empty. **Both protections are off-chain**: the chain does not stop an admin (passkey + ML-DSA) from adding a second policy or resetting a budget.
- **Token approvals** granted before an upgrade stay valid and let the spender move tokens without ML-DSA (reproduced on testnet, [SECURITY_REVIEW_v0.1.2.md](docs/SECURITY_REVIEW_v0.1.2.md)). The v0.1.2 scanner searches recent approvals only (RPC history, days) and reports the check as partial; revoke with passkey + ML-DSA.
- The scanner checks that verifier, policy, oracle and account code match reviewed Wasm hashes, but it does not audit that code.
- Demo key custody: the ML-DSA key lives in browser storage. **After tightening, losing it blocks admin changes** (see SECURITY.md).
- At most 64 passkey-only spends per rolling 24 h; uninstalling the policy clears the history.
- Tested with OZ `stellar-accounts` 0.8.0, XLM and Circle testnet USDC only. Not yet tested: Rust integration tests against the real account, multiple operations per transaction, muxed recipients, state archival.
- Nested calls (tested on testnet, EVIDENCE §3): a transfer made inside another contract still reaches the account as a `transfer` context, so the policy prices and caps it; if the account must also authorize the outer call, only the hybrid rule matches. The SDK itself refuses to sign invocations with sub-invocations, so dApp flows that need them are not supported by the SDK yet.
- Passkeys are bound to the website's domain: a passkey created on `localhost` cannot sign on the GitHub Pages demo, and vice versa.
- **Trustless Work:** escrow roles are plain `Address`es, so a smart account can release funds under the hybrid rule, but deploying escrows needs a Trustless Work account and API key, and capping releases by their on-chain amount needs an escrow-aware policy. Out of scope for this submission.

## Roadmap

0. ~~Real-device (Touch ID) run of the in-place upgrade on the public demo; demo video.~~ Done on 2026-12-18 (EVIDENCE §1.1; video in release v0.1.0-hackathon).
1. ~~Native-unit cap next to the USD cap~~: dual-limit policy v2, deployed on testnet (2026-12-18). USDC transfers verified on testnet (2026-12-19). Optional second oracle: designed in [ROADMAP.md](docs/ROADMAP.md).
1b. ~~AI-agent spending rules~~: built as the v0.3 experimental preview (2026-12-19). Next: lower storage cost (agent-policy v8, experiment) and an independent review.
2. Scanner and planner support for threshold / weighted policies, and OZ 0.9.
3. Escrow-aware policy: cap `release_funds` by the escrow's on-chain amount.
4. Rust integration tests against the real account; independent audit; npm package once the API settles.
5. Separate-device custody and recovery for the ML-DSA key. Designs for these and later items: [docs/ROADMAP.md](docs/ROADMAP.md).

## Credits

Builds on **Manatee Wallet** (ML-DSA verifier, MIT, reused unchanged), **OpenZeppelin stellar-contracts** (account, WebAuthn verifier, policy framework), **Reflector**, and Stellar's quantum-readiness docs. Related work: Nido / Perch, LATTICE, AegisQ, brunomlr/mldsa-smart-account-demo, OZ's spending-limit policy — compared in [docs/PRIOR_ART.md](docs/PRIOR_ART.md).

## AI assistance

Built with substantial help from an AI coding assistant (Anthropic's Claude), which wrote much of the code, tests and documentation under the author's direction. The author chose the design, reviewed the results and ran the demos; every reported result comes from an actual run. The security review was AI-assisted and is not an independent audit.

## Licence

MIT — see [LICENSE](LICENSE). Third-party code and licences: [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

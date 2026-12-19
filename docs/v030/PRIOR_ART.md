# Prior art and ecosystem (verified 2026-12-18)

Method:
- A separate research agent read the source code, using GitHub raw files and tree pages, crates.io and SCF pages.
- **CONFIRMED** means read in a source file.
- **INFERRED** means taken from a README or an SCF page, not from code.
- The Stellar Raven MCP was not available to that agent.
- Fetches went through a summarizer, so check identifiers against the raw files before relying on them.
- Not exhaustive. "Not found" does not mean "unique".

## Building blocks

| Project | Source | Licence | What the code does | Reuse in v0.3.0 |
|---|---|---|---|---|
| OZ `stellar-accounts` 0.8.0 | [OpenZeppelin/stellar-contracts](https://github.com/OpenZeppelin/stellar-contracts) `packages/accounts` | MIT | CONFIRMED: context rules (Default, CallContract, CreateContract), `valid_until` by ledger, at most 5 policies and 15 signers per rule, explicit rule selection per context. The built-in `spending_limit` works per rule and token, in raw units, with no per-tx cap, no USD and no recipients | Used unchanged: the account, rules, `valid_until`, rule removal. Our policies plug into it |
| OZ `recipient_guard` | main / v0.9.0-rc.1, PR #1008 (2026-12-04) | MIT | CONFIRMED: allow-list of `MuxedAddress` (max 20) on `CallContract(token)` rules. Its docs name AI-agent payments. **Not in 0.8.0, unaudited RC** | Overlaps our allow-list. Revisit when 0.9.0 is final |
| OZ `spending_limit` (main) | main | MIT | CONFIRMED: rewritten as a bucket ring (24 buckets) plus `set_spending_limit` | Design reference |
| OZ security fix | GHSA-jpg9-m7w4-c7wc (fixed in 0.7.3) | n/a | A delegated signer could authorize without a signature | We pin 0.8.0. Do not use < 0.7.3 |
| Reflector | [reflector-network/reflector-contract](https://github.com/reflector-network/reflector-contract) | MIT | Pulse: `lastprice(asset)` is free (SEP-40). Beam is paid and has a different call signature | We use the Pulse-style interface. Beam is not compatible |
| Blend v2 price check | [blend-contracts-v2 pool.rs](https://github.com/blend-capital/blend-contracts-v2) | AGPL-3.0 (do not copy code) | CONFIRMED: refuses `price <= 0` or older than 24 h | Pattern only. We use 900 s max age plus a band |

## Agent wallets and spending policies on Stellar

| Project | Source | Status | Confirmed in code | Missing (in what was read) |
|---|---|---|---|---|
| Stellar AI Agent Kit (SCF #37) | [SCF page](https://communityfund.stellar.org/submissions/recmbfFnpx6eVThqw), [stellar-ai-demo](https://github.com/JoseCToscano/stellar-ai-demo) | Awarded | No limit or allow-list code found in the listed repo | Claims of recipient whitelists are INFERRED |
| stellar-x402-policies (same author) | [repo](https://github.com/JoseCToscano/stellar-x402-policies) | Apache-2.0, testnet | CONFIRMED `period-cap-policy`: cap per fixed period (not rolling) and optional per-tx max, on stellar-accounts 0.8.0 | Recipient check in that policy, oracle |
| REAPP (SCF #43) | [reapp-poc](https://github.com/mks044/reapp-poc) | Awarded, 1 commit | CONFIRMED mandate registry: one merchant per mandate, per-tx limit, fixed period, expiry, revoke. Spend kept in temporary storage | Not a smart-account policy. Enforcement depends on the payment path |
| Agent Card (402md) | [agentcard](https://github.com/402md/agentcard) | MIT, hackathon | INFERRED: OZ account plus `spending_limit` plus a custom tx-max policy. **Pins stellar-accounts 0.7.1** (before the security fix) | Recipient check |
| Eunomia | [eunomia](https://github.com/eunomia-finance/eunomia) | MIT, mainnet beta, no external audit | CONFIRMED: custom treasury (not an OZ account) with payee allow-list (16), rolling 24 h by buckets, sessions with `valid_until`, revoke, pause | Price oracle (it has none). Not an OZ smart account |
| Policywright (SCF #44) | [policywright](https://github.com/kunaldrall29/policywright) | MIT | INFERRED: generates least-privilege OZ rules from a recorded transaction; MCP and Claude skill | Contract source not read |
| passkey-kit sample-policy | [kalepail/passkey-kit](https://github.com/kalepail/passkey-kit) (archived) | MIT, legacy | CONFIRMED: transfer-only, tumbling 24 h window, blocks calls to the wallet itself | Per-tx cap, recipients |
| smart-account-kit | [stellar/smart-account-kit](https://github.com/stellar/smart-account-kit) | Apache-2.0 | INFERRED: SDK for the 0.8.0 account; threshold and spending-limit clients | Agent features |
| x402 on Stellar | [docs](https://developers.stellar.org/docs/build/agentic-payments/x402), [x402-stellar](https://github.com/stellar/x402-stellar) | various | Docs only: payments through auth-entry signing | Smart-account payer policies |

## x402 and agent-payment tools on Stellar (READMEs and pull requests read 2026-12-19; code not reviewed)

| Project | What its README says | Relation to ours |
|---|---|---|
| [rumblefishdev/stellar-x402](https://github.com/rumblefishdev/stellar-x402) (Apache-2.0) | Hosted testnet facilitator for `exact`, Bazaar catalog, MCP server | A real facilitator service, which we do not offer. Fee ceiling for agent-policy payments not tested |
| [accensa/x402-facilitator-stellar](https://github.com/accensa/x402-facilitator-stellar) (Apache-2.0) | Testnet facilitator with one-time transfer checks, threat model and audit-readiness notes | Same |
| [x402 PR 3399](https://github.com/x402-foundation/x402/pull/3399) (open) | Would allow informational contract events next to the transfer | If merged, agent-policy could emit its spend event again |
| [OrbitAirlock](https://github.com/bayyubenjamin/orbit-airlock) (MIT) | Policy firewall that inspects transactions before signing; can also put policy on-chain | Overlaps in purpose. Ours is enforced by the smart account's own rules |
| [Tollbooth 402](https://github.com/xieyangbaba-lab/tollbooth-402), [Orbit402](https://github.com/qqeopp/orbit402-stellar-mcp) | Payment gateways (MPP, x402, MCP) | They sell; we limit the buyer. Complementary |

## Post-quantum accounts on Stellar (READMEs read 2026-12-19; code not reviewed)

| Project | What its README says | Relation to ours |
|---|---|---|
| [AegisQ](https://github.com/murat48/AegisQ) (MIT, active) | Custom account controlled by one ML-DSA-65 key; token, recipient, per-payment, daily and USD limits (Reflector); approvals, recovery with a waiting period; testnet, unaudited | **Strong overlap** on post-quantum keys and USD limits. Differences by its README: a new custom account rather than an upgrade of an OpenZeppelin account. It has recovery and group approvals, which we lack |
| [LATTICE](https://github.com/Lattice-Signer/latticesigner-contract) (Apache-2.0) | ML-DSA-44/65 account and an ML-DSA **verifier for OpenZeppelin accounts**; keys are registered first and referenced by id; testnet, unaudited | Complementary: another verifier for the admin rule. Its key format differs from ours, so it would need an adapter. Not tested |
| [Manatee wallet](https://github.com/lightsail-network/manatee-wallet) | Wallet whose ML-DSA verifier we tested | Verified in v0.2: our admin rule works with its deployed verifier |

## Two integration designs (PROPOSED, nobody contacted)
1. **Operations agent with a budget** (Stellar Harness-style agents). The agent keeps its own logic and calls `evaluate_x402_payment` / `simulate_payment` before it
   proposes a payment; its signing key is an `agent-policy` key. Work: an example with their tool format, 1 to 2 weeks. Needs: their OpenZeppelin version to match 0.8.0.
2. **Second verifier for the admin rule** (LATTICE). Register the ML-DSA key, use `Signer::External(verifier, key_id)`, teach the scanner that verifier's reviewed
   Wasm hash, and run the corrupted-signature test before tightening. Work: about 1 week. Needs: a deployed verifier with a published hash.

## What Hybrid PQ Signer adds (incremental, not claimed unique)

1. A USD-denominated agent budget with Reflector staleness and band checks, **plus** per-token unit caps. No price
   oracle was found in the agent policies read.
2. A **pool shared across agent rules**. OZ keys budgets per rule; Eunomia has one treasury but is not an OZ account.
3. On-chain budget-reset resistance: the pool is kept when agents are removed.
4. A **tighten-only emergency rule** (passkey alone can suspend or revoke, not resume), enforced by a small
   separate contract (`agent-brake`).
5. Escalation to a **post-quantum hybrid admin rule**. No post-quantum step-up was found in the projects read.
6. A read-only simulator that mirrors the contract check by check, for wallets and dashboards.

## Proposed integrations (proposals only, not verified)

| Integration | Idea | Status |
|---|---|---|
| OZ `recipient_guard` | Use it instead of our allow-list once 0.9.0 is final and audited | Proposal |
| smart-account-kit | Typed client for agent-policy and fn-guard | Proposal |
| Policywright | Emit agent-policy parameters from a recorded agent session | Proposal |
| x402 facilitators | Agent pays x402 invoices through its agent rule | **Verified in alpha.2** with a self-hosted instance of the official scheme; the public facilitator refuses the fee ([x402](../../x402/README.md)) |
| Fystack mpcium | Agent key as a 2-of-3 threshold key | **Verified in alpha.2** on a local cluster |
| Fystack Cloud API | Hosted MPC wallet as the x402 shop's treasury | **Run against the sandbox in alpha.3**, with a forwarding step ([details](../../integrations/fystack-cloud/README.md)) |
| Manatee wallet | ML-DSA verifier compatibility | **Verified in v0.2** (interop test on testnet) |

## SCF #46 Build Award (verified 2026-12-19)

Source: [SCF #46 Build Award Results](https://medium.com/stellar-community/scf-46-build-award-results-c5d6d5c42880)
(Stellar Community, Gemma Dobbs; the page showed "6 hours ago" when read in a browser at about 01:30 CET on 2026-12-19, so published on 2026-12-18). 36 projects, about $3.2M in XLM.
Code was read by a separate research agent on 2026-12-19. CONFIRMED = read in source; INFERRED = README, site or SCF page.

| Project | Award (official post) | What the post says | What the public code/site shows | Authorization model |
|---|---|---|---|---|
| Stellar Harness | $82,900 | "operations agent … executes fixes under on-chain spending rules enforced by a policy smart account" | [devodii/stellar-harness](https://github.com/devodii/stellar-harness) (MIT, last push 2026-11-24). CONFIRMED: TypeScript monorepo, Next.js chat, mainnet ingestion worker, 8 agent tools (TTL, restore simulation, payment preflight, proposeAction); "nothing is signed or submitted"; needs an Anthropic API key | Today: app-level policy text (`apps/web/lib/policy.ts`), no contracts found in the repo. Roadmap issues #13–#16, #24 (opened 2026-11-05): OZ smart-account policy, rule-bound session key, passkey revoke and approval, MCP server |
| OpenFi | $90,000 | bank accounts → Stellar for treasuries and AI agents under on-chain spending rules | [Openfi-co/openfi-stellar](https://github.com/Openfi-co/openfi-stellar) (Apache-2.0). INFERRED (README): custom Soroban account with per-epoch cap, expiry, destination allow-list, revoke; testnet evidence 2026-11-09 | Custom account (not OZ, per README), one session key and one token per mandate |
| Genghis | $75,100 | agentic-commerce marketplace with an x402 agent-payment endpoint | [genghisecommerce](https://github.com/genghisecommerce) docs and payments repos (MIT). INFERRED: TypeScript order state machine, Horizon reconciliation, no contracts; read-only MCP mentioned | Classic multisig settlement account |
| GeekPay | $42,000 | USDC/EURC payroll, invoices and payouts for companies and AI agents | [geekpay.co](https://geekpay.co/); no public repo found | INFERRED: "planned budget wallet" with allowance and approval above it; implementation not seen |
| Flyn | $119,000 | non-custodial payouts on the Stellar Disbursement Platform with passkey-based signing | [flyn.money](https://flyn.money/); no repo found | INFERRED: human approves and signs every payout run |
| Trustless ZKPs | $150,000 | proofs about Stellar ledger data, verifiable by a Soroban contract | [SCF page](https://communityfund.stellar.org/project/trustless-zkps-for-stellar-ledgers-mfq), Amaroo design draft | Not applicable |
| Assay | $30,000 | proof-of-reserves for Stellar RWAs and stablecoins: reserve board, Soroban registry, circuit breaker for lenders | Repository not identified with certainty (a `use-assay/Assay` asset-flag registry exists; its description does not match the post) | Not applicable |

### Overlap and differentiators (no "first/only" claims)
- **Stellar Harness** overlaps most, but on its **roadmap**: its open issues describe an OZ smart-account policy, a
  session key bound to one rule, passkey revoke/approval and a read/simulate/propose MCP server. In the public code
  read on 2026-12-19 these were not implemented. Hybrid PQ Signer has them deployed on testnet (agent-policy v7,
  agent-brake, read-only MCP), plus an ML-DSA hybrid admin rule, oracle-priced USD budgets, a pool shared across
  agents and a scanner. Harness has what we lack: an operations focus (TTL, restore, trustlines, payment preflight),
  a mainnet ingestion pipeline, a chat UX and a funded team.
- **OpenFi** overlaps on agent mandates (cap, expiry, allow-list, revoke) with testnet evidence; it adds a bank-debit
  rail we do not have. Its contract source was not read line by line, so absence of an oracle is not claimed.
- **GeekPay, Flyn**: same "agent prepares, human approves" message; no public code, so their enforcement cannot be compared.
- No post-quantum signer verification was found in the sources read. That is not a uniqueness claim.

### Integration ideas (none started; any outreach needs the owner's approval)
1. Offer agent-policy + agent-brake as a reference for Stellar Harness issues #13/#14 (same OZ `stellar-accounts`
   family; check their version first). Effort: 1–2 weeks for an adapter guide and example.
2. Align MCP tool schemas with Harness's planned MCP server (#24) so both can be used together. Effort: days.
3. Testnet demo: an agent paying a Genghis-style x402 endpoint that is on the agent's recipient allow-list. Effort: ~1 week.
4. Scanner warnings from asset-risk sources (issuer clawback/freeze flags; a proof-of-reserves registry such as Assay's once its contract is public). Effort: 2–4 days.
5. Ops checks borrowed from Harness's focus: TTL remaining on our policy and verifier contracts. Effort: 1–2 days.

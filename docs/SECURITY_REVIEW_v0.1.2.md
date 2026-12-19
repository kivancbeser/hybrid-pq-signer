# Security review v0.1.2: findings and fixes

Date: 2026-12-18. Scope: findings from an external, AI-assisted source review of v0.1.1. The
maintainer checked each one against the code and, where possible, reproduced it on Stellar testnet
with throwaway accounts.

This is **not an audit**. All work is testnet-only and unaudited.

Status values:
- **Confirmed**: reproduced or verified in the code.
- **Hardened**: v0.1.1 behaved correctly in the tested cases, but the check was missing or implicit.

## Summary

| # | Finding | Status | Fix (branch `dev/v0.1.2-hardening`) |
|---|---|---|---|
| F1 | Pre-upgrade token approvals survive the upgrade and bypass ML-DSA and the USD cap | **Confirmed on testnet** | Approval discovery, scanner reports `review`, user-approved revocation |
| F2 | Scanner called accounts running an untested account Wasm `protected` | **Confirmed** (code) | `protected` now requires tested account code |
| F3 | Scanner trusted verifier and policy contracts by address only | **Confirmed** (code) | Wasm-hash identity check for verifiers, policy and oracle |
| F4 | Scanner trusted the USD policy without reading its on-chain configuration | **Confirmed** (code) | `validatePolicyRule`: oracle, asset mapping, decimals, price age, freshness, limit, installed rules |
| F5 | Incomplete or inconsistent reads could still be reported as `protected` | Hardened | Re-reads the rule count, checks rule ids and duplicates; refuses and reports `review` |
| F6 | `planUpgrade` checked only admin rules; other unsafe rules stayed open after "upgrade complete" | **Confirmed** (code) | Refuses while any non-admin rule is unprotected or under review |
| F7 | `tested` was a free boolean, not bound to an account, rule or key | **Confirmed** (code) | `testEvidence` bound to account + hybrid rule id + both signer keys; `verifyTestEvidence` checks the chain |
| F8 | Nothing re-inspected the account right before Tighten | Hardened | Every step carries the configuration fingerprint; `assertPlanCurrent` refuses if the rules changed |
| F9 | Tighten could be offered when the remaining rules would not be safe | Hardened | Tighten is planned only if the rules left after removal scan as safe and keep a durable ML-DSA admin rule |
| F10 | (v0.2.0) `protected` was shown while approvals were only partly searched, or not at all | **Confirmed** (code) | `scan.authorization` and `scan.approvals` reported separately; overall `protected` needs complete coverage, else `partial` |
| F11 | (v0.2.0) v1 and v2 allowance rules on one account keep separate budgets, so the classical signer's limits add up; the planner allowed it, and `planPolicyMigration` could leave a v1 rule for another token | **Confirmed on testnet** | Planner refuses mixing, migration removes old rules first and refuses partial migrations, scanner reports `review`. **Not enforced on-chain** (see below) |
| F13 | (v0.2.0, independent review H1) `planPolicyMigration(..., { resume: true })` skipped the mixed-policy check, so it could add v2 while a v1 rule for another token remained | **Confirmed** (code) | Resume refuses while any other allowance policy is active; unit test |
| F14 | (v0.2.0) Migration or limit change deletes the old budget, granting the classical signer a fresh full allowance within 24 h; a spend landing between the check and the removal escaped the check (review M1) | **Confirmed** (code: `leave()` / `uninstall`) | Off-chain: refuse while the window holds spends; steps carry a guard re-checked by `assertPlanCurrent`; fresh-budget adds re-read the old policy's spend events (fail closed); unit tests + web lifecycle on testnet. **Not enforced on-chain** |
| F15 | (v0.2.0, review L1) `discoverApprovals` searched only the first 5 tokens but reported all as searched | **Confirmed** (code) | Chunked filters (up to 25 tokens); unit test |
| F16 | (v0.2.0, review L4) a rule carrying both v1 and v2 was reported as "limits add up" (both are enforced: stricter) | **Confirmed** (code, false positive) | Only reported when no policy bounds every capped rule; unit test |
| F12 | (v0.2.0, test quality) two testnet checks passed for the wrong reason: a token balance error (#10) instead of an authorization or limit refusal | **Confirmed** | Checks now require the specific code (#5114, #3002); the USDC scope check is recorded as deferred until real USDC exists |

## F1: token approvals (SEP-41 allowances)

**Problem.** `approve(from, spender, amount, live_until)` gives `spender` the right to call
`transfer_from` later. That call is authorized by the spender, not by the account, so the account's
`__check_auth`, its rules, ML-DSA and the USD policy never run. Upgrading the account's rules does
not touch allowances that already exist.

**Reproduction.** Script: `sdk/test/approvals-testnet.mjs`. Report:
`approvals-testnet-2026-12-18.json`. Result: 12/12 as expected.
- Account: `CAGWZZTGWXOUQWTHUZAX7DSCI7STNXNZCQSIMJZ43BXBT2HBALNCOY6I`
- Spender: `GAL5YMQW…3V5HTXEZ`

| Step | Result |
|---|---|
| Passkey alone approves 40 XLM to the spender (before the upgrade) | `5e74870d…6f076b` |
| Upgrade: add / test / protect / tighten | `9f5b1d7f…` / `5d3dd8cd…` / `55348091…` / `c2d317a9…` |
| v0.1.1 scanner logic would report | `protected` (allowance not considered) |
| v0.1.2 scanner reports | `review`, 1 active approval found |
| **Spender pulls 30 XLM with `transfer_from`**: no passkey, no ML-DSA, USD budget untouched | `7c1c0e2d…` |
| Revoke with the passkey alone through the hybrid rule | refused, #3002 |
| Revoke with passkey + ML-DSA (`approve(…, 0, …)`) | `944eab5f…` |
| Spender pull after the revoke | refused (#9, insufficient allowance) |
| Scanner after the revoke | `protected`, with the caveat that approvals were only partly assessed |

**Fix.**
- `discoverApprovals` searches the RPC `approve` events emitted by the account and reads the live
  `allowance` for every spender it finds.
- `inspectAccount` runs this search, and the scanner reports `review` while any allowance is
  active.
- `revokeApprovalStep` builds `approve(account, spender, 0, ledger)` through the hybrid rule, so it
  needs passkey + ML-DSA. The web app shows a Revoke button with a confirmation dialog. Nothing is
  revoked automatically.

**Limitation.** The search cannot be exhaustive:
- RPC keeps events for about 7 days.
- On busy tokens the public RPC answers only a bounded range per request. In a 15–20 s time budget
  it covered about 1.5–2.5 days of XLM history.
- Only the tokens the account's rules target are searched.

So the result is always reported as `assessed: 'partial'`, together with the exact ledger range.
A full check needs an indexer that holds the account's whole history; this is on the roadmap.

## F2–F5: scanner trust

`scanAccount(rules, count, ledger, account, trust)` returns `protected` only when all of the
following hold:
- every active rule needs ML-DSA or is limited by the USD policy;
- a non-expiring ML-DSA admin rule exists;
- the account runs a tested Wasm: the OZ 0.8.0 multisig example, hash `223a4d56…`;
- every verifier, policy and oracle the rules rely on matches its reviewed Wasm hash
  (`KNOWN_WASM`);
- every USD policy rule passed `validatePolicyRule`;
- the rules were read completely and consistently;
- no active token approval was found.

Without trust evidence the best result is `review`.

A new `caveats` list states limits that remain even when the account is `protected`:
- payments within the allowance are classical-only;
- approvals were only partly assessed;
- price-age notes from the policy check.

Regression tests: `scripts/test-scanner.mjs`, 35 tests, 16 of them new for v0.1.2.

## F6–F9: upgrade safety

`planUpgrade` now refuses (throws "manual review needed") in each of these cases:
- the inspection is incomplete or changed while it was being read;
- the account code is untested, unless `allowUntestedAccount` is set explicitly;
- an admin rule is neither the known passkey-only rule nor the hybrid rule;
- the hybrid rule expires;
- any other active rule is unprotected or under review;
- the allowance rule's policy configuration is invalid.

Tighten requires `testEvidence` that names this account, this hybrid rule id and exactly the passkey
and ML-DSA keys being locked in. `verifyTestEvidence` re-reads the test transaction from the chain
and checks all three. The boolean `tested` option is rejected, which is a breaking change in the
SDK, now pre-1.0.

Every step carries `basedOn` (a fingerprint of the rule set). `assertPlanCurrent` re-inspects the
account before a step is sent. The web app and the SDK example re-plan one step at a time.

Regression tests: `scripts/test-planner.mjs`, 21 tests (new), covering:
- evidence for another rule, another account or another key;
- a hybrid key swapped between stages;
- incomplete reads;
- untested Wasm;
- leftover passkey-only rules for another contract or for `CreateContract`;
- an unknown-policy token rule;
- an invalid allowance configuration;
- a delegated admin signer;
- an expiring hybrid rule;
- resume after interruption.

## F11: mixed allowance policies — what is enforced where

| Layer | Protection | Enforced by |
|---|---|---|
| One policy contract, several rules (v1 or v2) | One USD budget per account; v2 adds one unit budget per token; every rule must repeat the same limits (#5104) | **on-chain** (policy contract) |
| Creating any rule after the upgrade | Needs the hybrid admin rule: passkey **and** ML-DSA. A stolen passkey cannot create a second allowance | **on-chain** (OZ account + ML-DSA verifier) |
| v1 + v2 (or another deployment of the same code) on one account | Not prevented: the two contracts do not know each other. On testnet (account C, EVIDENCE §7) the passkey alone spent ≈0.8 USD through each 1 USD policy, ≈1.6 USD in total | **nothing on-chain** |
| Planner (`planUpgrade`, `planPolicyMigration`) | Refuses to add a second allowance policy; migration removes old rules first and refuses to leave one for another token | SDK (off-chain) |
| Scanner | Reports `review` with "limits add up"; an unknown policy address (e.g. a copy of v2) is `review` | SDK and web app (off-chain) |

So the spending limits cannot be multiplied **silently or by a passkey thief**: only the owner, signing with
ML-DSA, can create the mix, and every scan reports it. But a wallet that signs a raw `add_context_rule`
without this SDK can still create it, and nothing on-chain stops the classical signer from using both
budgets. A policy cannot check the account's other rules during `install` or `enforce`, because that would mean
calling back into the account that is calling it (Soroban does not allow contract re-entry; inferred from the
platform rules, not tested here). A real on-chain guard would have to live in the account contract, or in one
policy contract that owns all allowance budgets (planned direction for v0.3.0).

## Independent review of the v0.2.0 RC (2026-12-18)

A separate reviewer agent (Codex was not available on this machine) read the contracts, SDK, scanner and docs
(read-only). Results and what was done:

| Id | Severity | Where | Status |
|---|---|---|---|
| H1 resume skipped mixed-policy check | High | off-chain planner | fixed → F13, test |
| M1 budget-reset race (spend between check and removal) | Medium | off-chain planner | fixed → F14, tests |
| M2 docs stated planner properties without "off-chain" | Medium | docs | fixed (MIGRATION, SECURITY, `planPolicyMigration` doc) |
| L1 approval search limited to 5 tokens | Low | off-chain | fixed → F15 |
| L2 no test that only the account can install/enforce/uninstall | Low | on-chain (test gap) | tests added (`only_the_account_itself_can_install_enforce_or_uninstall`, `enforce_records_the_account_auth`) |
| L3 archival test could not tell archival from eviction | Low | on-chain (test gap) | test added (`archival_inside_the_window_keeps_the_spend`) |
| L4 false "limits add up" for both policies on one rule | Low | off-chain scanner | fixed → F16 |
| I1 OZ `remove_policy` leaves a passkey-only rule unlimited | Info | OZ, admin only | the app never offers it; scanner reports `unprotected` |
| I2 64-entry history cap blocks the everyday path for 24 h | Info | on-chain liveness | documented, not a bypass |
| I3 XLM band 0.01–10 USD is wide | Info | config | unit cap is the bound; documented |

Possible on-chain hardening (not done; needs a new policy deployment and review): an admin-signed install
parameter that seeds the shared history with recent spends, so a migration cannot reset it even outside the SDK.

## Validation (2026-12-18)

| Check | Result |
|---|---|
| `cargo test --locked`: ml-dsa-verifier / usd-tier-policy / dual-limit-policy | 6 / 18 / 24 pass |
| `node scripts/test-scanner.mjs` / `test-planner.mjs` / `test-discovery.mjs` | 38 / 40 / 10 pass (after the v0.2.0 review fixes) |
| SDK typecheck | 0 errors in this package |
| `sdk/examples/scan-upgrade-protect.mjs` (testnet; re-plans each step, verifies evidence on-chain) | 16/16 |
| `sdk/test/approvals-testnet.mjs` (testnet) | 13/13 (adds: revoke through the allowance rule refused, #5105) |
| `sdk/test/stages-testnet.mjs` (testnet; F7, F8) | 12/12 |
| `sdk/test/v2-testnet.mjs` account C (testnet; F11) | limits add up on-chain; planner refuses; scanner `review` |
| Web app, local build, full flow with Chrome's virtual authenticator (software, not a device): create → add → test → protect → tighten → use → 3 guided payments | 24/24 steps; account `CAJYJEAQ…P6KBV` scans `protected`, one 0.60 USD passkey-only spend recorded |
| Web app, local build: scan of the account above | `protected`; policy configuration valid; oracle price 0.1164 USD, 125 s old; approvals: none active (partial check) |

## Not changed

- The deployed contracts.
- The v0.1.1 release and its tag.
- The main branch and the public deployment. This work is on `dev/v0.1.2-hardening` until the
  maintainer approves a merge.

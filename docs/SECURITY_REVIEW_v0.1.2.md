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

## Validation (2026-12-18)

| Check | Result |
|---|---|
| `cargo test --locked`: ml-dsa-verifier / usd-tier-policy / dual-limit-policy | 6 / 18 / 24 pass |
| `node scripts/test-scanner.mjs` / `test-planner.mjs` | 35 / 21 pass |
| SDK typecheck | 0 errors in this package |
| `sdk/examples/scan-upgrade-protect.mjs` (testnet; re-plans each step, verifies evidence on-chain) | 16/16 |
| `sdk/test/approvals-testnet.mjs` (testnet) | 12/12 |
| Web app, local build, full flow with Chrome's virtual authenticator (software, not a device): create → add → test → protect → tighten → use → 3 guided payments | 24/24 steps; account `CAJYJEAQ…P6KBV` scans `protected`, one 0.60 USD passkey-only spend recorded |
| Web app, local build: scan of the account above | `protected`; policy configuration valid; oracle price 0.1164 USD, 125 s old; approvals: none active (partial check) |

## Not changed

- The deployed contracts.
- The v0.1.1 release and its tag.
- The main branch and the public deployment. This work is on `dev/v0.1.2-hardening` until the
  maintainer approves a merge.

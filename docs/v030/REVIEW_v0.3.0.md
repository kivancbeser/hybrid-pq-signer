# Separate AI-agent reviews of the v0.3.0 experimental module (2026-12-18)

These reviews were done by AI agents in the same working session (read-only), not by an independent party.

The review was done by a separate reviewer agent (security-qa-reviewer). It was read-only: no builds and no network.
Codex was not available on this machine. **This is not an audit.** A specialist review is still needed before any
value beyond testnet.

Scope:
- `contracts/agent-policy` and `contracts/fn-guard-policy`, with their tests;
- `sdk/src/agent.js`, `sdk/src/approval-index.js` and `sdk/src/scanner.js` (one caveat line);
- `web/console.js`;
- OZ `stellar-accounts` 0.8.0 `do_check_auth`.

## Findings and resolutions

| # | Severity | Finding | Resolution | Regression test |
|---|---|---|---|---|
| F1 | High | The approval index treated an empty page as fully synced, and a full page skipped the rest of that ledger. Both could lead to a false "complete" and then "protected" | **Fixed.** Sync walks bounded windows and pages by cursor. `syncedTo` advances only after a fully read window. A cursor that does not advance, a request budget running out, or an error records a gap | `test-approval-index.mjs`: F1a (approval 15k ledgers in), F1b (3 events in one ledger with page size 2), tiny scan/page sizes, gap position |
| F2 | Medium | If the admin detaches agent-policy (`remove_policy`), the Default agent rule keeps only the agent key and no policy, which is full control. The scanner showed that state as "review" | **Fixed structurally in agent-policy v4 (round 2, N1/N2 below).** Earlier mitigation: `planAgentReplace` (remove the whole rule, then add) is the only change path offered, and the matrix says "never detach". The scanner now reports an admin-scope rule with no policy and no known post-quantum signer as **unprotected**. The contract docs warn about it. The on-chain behaviour is OZ's and cannot be changed by a policy | Rust `hazard_detaching_the_policy_turns_the_agent_rule_into_full_control` (pins the hazard); scanner: agent rule with policy → review, detached → unprotected; `planAgentReplace` never emits `remove_policy` |
| F3 | Medium | One agent could fill the shared 64-entry history and block every agent for 24 h | **Fixed.** At most 16 spends per agent per 24 h (`MAX_AGENT_SPENDS`), 64 per account. The owner is never locked out (the admin rule has no policy) | `one_agent_cannot_fill_the_shared_history`, `pool_history_cap_across_agents_refuses_instead_of_dropping` |
| F4 | Low | The console parsed the demo's key store (`pq-demo-v2`) to find the account | **Fixed.** The app publishes public addresses under `pq-demo-account`; the console reads only that key, inside try/catch | Console smoke test with a canary key store: "console never read the key store", plus a static source check |
| F5 | Low | The simulator checked the recipient before the amount; a muxed recipient showed as "needs-human" | **Fixed.** Order now matches `parse_transfer` (plain address, then amount, then recipient); M-addresses give `NotAllowed` | `test-agent.mjs` F5 |
| F6 | Low | The console rounded the oracle price, never expired simulated spends, and ignored history length | **Fixed.** Exact decimal oracle value; simulated spends carry timestamps and expire after 24 h; history lengths are passed in; an "approximate model" note is shown | Console smoke test (16/16) |
| F7 | Low | The per-tx unit and USD caps shared one error code; some negative tests could pass for another reason; some cases were missing | **Fixed.** New code `PerTxUnitLimitExceeded` (#5224). Added: unit cap alone with USD far below it, CreateContract context, non-address recipient, revoke or pool change without install. The integration negatives have hybrid-rule positive controls. Remaining limit: integration negatives check `is_err()`; the exact codes are pinned in the unit tests | Rust: 6 new tests |
| F8 | Low | Index: no network check; a junk contract could break the check; "complete" leaves a lag | **Fixed.** Network passphrase is checked; `allSettled` with downgrade to "partial"; the coverage reason says "up to ledger N"; the creation ledger is still supplied by the caller (documented) | `test-approval-index.mjs` F8 ×2 |
| F9 | Info | Install accepts any Default rule (could lock the admin rule into transfers only) | **Documented.** The required `valid_until` keeps it off the non-expiring admin rule | none |
| F10 | Info | Emergency signing must be passkey-only (OZ `UnauthorizedSigner` for extra signers); there is no SDK signing helper | **Fixed.** `planEmergencyCall` (suspend/revoke only) and `planResumeAgents` (hybrid). On testnet: passkey-only suspend and revoke confirmed; resume, set_pool_limit, transfer and add_signer through the emergency rule refused | `test-agent.mjs` F10; testnet E2E |
| F11 | Info | The authorization matrix said "on-chain" for an undeployed policy | **Fixed.** It now says "would be on-chain … (not deployed)"; added the "never detach" row | `test-agent.mjs` F11 |

## Checked and found OK by the reviewer

- **Default-scope agent rule** (while the policy is attached): non-contract contexts are refused, CreateContract
  included. So are calls to the account itself, calls to the policy, `approve`, `transfer_from` and other contracts.
- **The agent cannot change its own limits, expiry or rules.** Other rules fail with OZ `UnauthorizedSigner`.
- **Re-entrancy:** paths hold (an agent-rule call into the policy fails closed).
- **Replay:** the digest binds nonce, expiry, invocation and rule ids.
- **Rolling window:** boundaries correct.
- **Arithmetic:** checked; USD rounded up; band comparison exact; staleness checked.
- **Pool:** kept on removal; `set_pool_limit` keeps history; rule ids are never reused.
- **Suspend flag:** fails closed under archival.
- **Muxed recipients:** refused.
- **Console:** makes no submissions and labels its data sources.

## Not enforced anywhere (by design, documented)

- Approvals granted earlier bypass every policy (SEP-41).
- Human-approved payments do not count against agent budgets.
- The oracle is trusted within its band.
- The F2 hazard is OZ behaviour, mitigated only off-chain.


## Round 2 (2026-12-18, three separate AI reviewer agents, read-only)

Reviewers: A+D (contracts, authorization invariants), B+C (SDK, scanner, browser/WebAuthn), E+F (docs, claims,
reproducibility). These are AI agents in the same session, **not an audit**. Severity is the reviewer's; "verified"
means traced in the code; the regression tests were then written and run by the orchestrator.

### Contracts (A+D)

| # | Sev | Finding | Status | Regression test |
|---|---|---|---|---|
| N1 | High | The v3 bound verifier checked that *some* (account, rule) in the key data was active, not that it was the rule the key sits in. A key claiming another active rule, or an attacker-controlled account's rule, verified. The SDK/E2E also derived the next rule id from the rule **count**, which is wrong after any removal (OZ ids are never reused) | **Fixed (v4).** agent-policy is now its own `Verifier`. `install` and every `enforce` require each signer of the rule to be `External(agent-policy, pk‖rule.id‖account)` for exactly this account and rule id (`UnboundSigner` #5225). SDK `nextContextRuleId` gets the id from a simulation of `add_context_rule`; `planAgentDelegation` checks the binding. The separate agent-verifier is superseded | `n1_key_bound_to_another_active_rule_is_refused_at_install` (incl. count≠next id), `n1_key_bound_to_an_attacker_account_is_refused_at_install`, `bound_key_claiming_an_inactive_rule_or_another_account_is_refused`; testnet: #5225 in simulation |
| N2 | Medium | Install accepted plain (unbound) signers, so the F2 hazard could still be built | **Fixed.** Same check | `plain_agent_key_cannot_get_the_agent_policy` |
| N3 | Low | Detaching fn-guard from the emergency rule lets the passkey alone resume agents or raise the pool | **Open, documented.** It still cannot move funds or change signers (CallContract(agent-policy) scope). The scanner reports a classical CallContract rule without a policy as unprotected | `n3_hazard_detaching_fn_guard_lets_the_passkey_resume_documented` |
| N4 | Low | The 64-entry pool history can still be filled with dust payments by 4 agents × 16, or by churning agent rules | **Open, documented.** Availability only (no funds move); the owner is never locked out; agents can be revoked | none |
| N5 | Low | Revoke was undone by detach + re-attach (uninstall deleted the record) | **Fixed.** `Revoked(account, rule)` survives uninstall; install refuses it | `n5_revoke_is_permanent_even_after_detach_and_reattach` |
| N6 | Low | Key data with trailing bytes after the account XDR was accepted | **Fixed.** Exact re-encoding comparison (`InvalidKeyData` #5226) | `n6_key_data_with_trailing_bytes_is_refused` |
| N7–N9 | Info | Oracle trust; rule names are user-chosen; pool limit is per account, not per token | Documented in AGENT_MODULE.md | none |

### SDK, scanner, browser (B+C)

| # | Sev | Finding | Status |
|---|---|---|---|
| B-F1 | **High** | XSS: rule `id`/`valid_until` returned by an arbitrary scanned contract reached `innerHTML` unescaped (app.js, console.js). The same origin's localStorage holds the demo ML-DSA seed and fee-payer secret | **Fixed in the v0.3 workspace.** `validRuleShape` makes non-OZ-shaped rule data `supported:false` (never rendered); all those sinks are escaped. CSP header: **open**. **The v0.2 RC has the same bug: release blocker** (test `v0.3 B-F1` in test-scanner) |
| B-F2 | Medium | Rule reads ran in parallel and were truncated to `count`; a rule added during the read could be silently dropped while the scan stayed "consistent" | **Fixed in v0.3.** No truncation; `rules.length !== count` marks the inspection inconsistent (review). v0.2: blocker |
| B-F3 | Medium | `recentPolicySpends` treated a short page as "whole window searched"; a bounded RPC scan could hide spends and allow a budget reset | **Fixed in v0.3.** Cursor walk per window (complete only when the cursor reaches the window end), plus a check that the oldest searched ledger closed ≥24 h ago (when the RPC offers `getLedgers`) | 
| B-F4 | Medium | "Capped" has no default upper bound; v2 price band not checked against the supported band | **Open** (policy decision: default maximum) |
| B-F5 | Medium | The GitHub Pages fallback origin `*.github.io` is shared by all of the owner's Pages repos (localStorage, WebAuthn RP ID) | **Open** (decision: drop the github.io fallback or block key setup there) |
| B-F6 | Low-Med | Approval index: caller-asserted creation ledger, 120-ledger tail not re-scanned, junk `approve` events can force "partial" | Open |
| B-F7, F8, F11, F13, F14 | Low | Plan-current check ignores Wasm/config changes; corrupted-signature evidence accepts any error; migration planner input checks; unparseable cursor; "Now" column ignores trust | Open |
| B-F9 | Low | Every authenticator labelled "Touch ID" in the legacy UI | Open (wording) |
| B-F10 | Low | d.ts drift | **Fixed** (typecheck 0 errors) |
| B-F12 | Low | Test hook on the production client; token filter untested | **Fixed** (fake RPC applies the topic filter; hook removed) |
| B-F15 | Info | Demo custody: secrets in localStorage (testnet only, labelled) | Documented |

### Docs and reproducibility (E+F)
Overclaims ("independent review", "deployed" before deployment, stale counts) were corrected in AGENT_MODULE,
STATUS, SECURITY, web/index.html. Still open: README/THIRD_PARTY_NOTICES refresh, `rust-toolchain.toml`, CI matrix for the
v0.3 tests, CSP, SHA-pinned GitHub Actions.

## Round 3 (2026-12-19): agent-policy v5 + agent-brake, SDK, MCP, console

A new read-only reviewer agent (AI, not independent of the project's tooling, **not an audit**). It found no critical or high issue.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium | agent-policy's `verify` cannot see which rule it is used in: if the admin adds an agent key to another rule, that key authorizes there without agent limits | **Fixed on-chain in v6** (2026-12-19): the agent signature is bound to the key's own rule through the OZ auth digest (WrongRule 5228). Rust tests `v6_*` (fail on v5 code: mutation-checked), testnet run 40/40. The scanner check stays as a second line |
| 2 | Low | After agent churn within 24 h the shared pool history can fill (HistoryFull, fail closed) before every agent reaches its quota | Documented (lib.rs comment). Fails closed |
| 3 | Low | A passkey rule scoped to agent-policy itself (old fn-guard form) would reach `resume`/`set_pool_limit` | SDK refuses to build it; scanner now flags it; test added |
| 4 | Info | Per-agent budgets reset when the same unrevoked rule is detached and re-attached (admin only; pool kept) | Documented here |
| 5 | Low | Stale fn-guard wording in lib.rs and agent.js docs | Fixed |
| 6 | Low | Simulator checked suspended before revoked (contract: revoked first); MCP `prepare_payment_request` dropped the caveat; "same checks, same order" overstated | Fixed |
| 7 | Low | Console: evidence-file account in an `href` unvalidated; two sandbox values unescaped | Fixed |
| 8 | Info | MCP `tools[name]` resolved prototype names | Fixed (`Object.hasOwn`) |

Missing tests it listed, status 2026-12-19 night: bound key on a non-agent rule (**written**, `v6_*`), brake revoke before
install (**written**), zero amount to an unlisted recipient (**written**), price-age boundary (**written**), oracle
decimals change (**written**), multi-context transactions (**covered** by `nested_transfer_is_checked_like_a_direct_one` and
`v6_verify_refuses_with_the_exact_wrong_rule_error`). Not written: pool HistoryFull after agent replacement (documented, fails closed).

Fresh-copy verification (isolated copy, `npm ci` from lockfiles, release wasm built there):
39 pass, 0 fail, 2 skipped (frontend opt-in, testnet write opt-in), 2 pending (v0.2 USDC, rolling window).
The three release wasm files built in the copy are byte-identical to the deployed ones. Result: `verify-fresh-copy-2026-12-19.json`.

## Round 4 (2026-12-19, night) — AI-assisted read-only review, not a professional audit

Scope: agent-policy v6 verify, SDK signing, scanner, approval/spend search in both trees, v0.2 storage sinks, the
published v0.1.2 hotfix. The reviewer ran nothing; fixes below were tested locally.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium | v6 only binds signatures that go through agent-policy. The agent's ed25519 public key added under another verifier (or as a G-address Delegated signer) gives the agent key holder that rule without limits; the contract cannot see it | **Mitigated off-chain**: scanner flags it ("Agent configuration that bypasses agent limits"), test with positive control. Documented on-chain limitation |
| 2 | Low | Design consequence: an agent signature cannot be part of an auth with >8 contexts or mixing the agent rule with another rule | Documented (AGENT_MODULE limitations) |
| 3 | Info | Extra verify cost (XDR, second sha256, brake call) not measured | **Measured**: about +82,000 CPU instructions per agent payment (+1.3%), see BENCHMARKS |
| 4 | Low | Scanner text claimed a copied v6 key "can authorize" | **Fixed**: v6 strays shown as "Leftover agent keys that cannot authorize"; brake rule shown as "Emergency stop (tighten-only)" |
| 5 | Low | `scripts/lib/hybrid.mjs` did not await async signers | **Fixed** |
| 6 | Medium | v0.2 `test-discovery.mjs` failed after the fail-closed L1 change (CI would break) | **Fixed** in both trees (the v0.3 copy failed too) |
| 7 | Low | 200+ approve events in one ledger → the approval search re-requested the same page until the time budget | **Fixed** in both trees, second attempt. The first fix sent `cursor` with `endLedger`, which the real RPC refuses (-32602); only the fake RPC accepted it. The same mistake was already in the 24 h spend search and the approval index. All failed closed (search reported incomplete, never "safe"). The fakes now enforce the rule, and `sdk/test/paging-testnet.mjs` passes on the live RPC (7 full pages) |
| 8 | Low (plausible) | Short page whose cursor stops early may make a search permanently incomplete on some RPC versions | Open (availability only, fails closed) |
| 9 | Low | `short()` of stored strings unescaped in the web app | **Fixed** in v0.2 and v0.3 |
| 10 | Low | Published v0.1.2 still renders stored scenario HTML / measurements raw and has no CSP meta; same-origin script only | Open — fixed in v0.2.0 (B2-M1); candidate v0.1.3 needs the owner's approval |

Test-quality notes, acted on 2026-12-19 morning: a direct `verify` test asserts the exact `WrongRule` code for ten cases
(other rule, forged ids, mixed rules, too few, none, more than 8, tampered payload, another account, two positive controls); the
brake test has a positive control; the oracle-decimals test asserts `PriceOutOfBounds`. `cargo test`: 64 pass.

## Round 5 (2026-12-19, alpha.2) — AI-assisted self-review by the same assistant that wrote the code, not an audit
Scope: agent-policy v7 diff, `agent-session.js`, `x402.js`, the x402 merchant and facilitator, the playground, the Fystack adapters.

| # | Severity | Finding | Status |
|---|---|---|---|
| 1 | Medium | The agent-key binding check always failed in browsers (`Buffer` is Node-only, and the error was swallowed) | **Fixed**, with a source test; verified by a live browser run |
| 2 | Low | v7 no longer emits `AgentSpent`, so indexers must use the token's `transfer` events | Accepted, documented |
| 3 | Low | The public merchant has no rate limit. Its facilitator pays fees with Friendbot money created in memory | Accepted for a testnet demo; a real deployment needs limits |
| 4 | Low | mpcium drops a leading zero byte of the digest | Handled: such digests are refused and retried, and every signature is verified before use |
| 5 | Info | Playground keys live in `sessionStorage`; any script on the origin could read them | Accepted: worthless keys, strict CSP, separate from the Dashboard account |
| 6 | Info | The client trusts the RPC node for the receipt check and for simulation results | Accepted |

Checked: x402 terms are validated before signing; an owner approval is bound to URL, payee, amount and asset; merchant
text is escaped before display; the merchant delivers only after settlement; a used payment header is refused on testnet.
No known critical issue is open. An independent review has not been done.

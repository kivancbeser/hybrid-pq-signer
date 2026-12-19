# v0.3 status (19 December 2026)

Testnet only, not audited. Latest published release: v0.3.0-alpha.6.

| Part | State |
|---|---|
| agent-policy v7, agent-brake | On testnet, used by the demo and the SDK defaults. Unchanged since alpha.3 |
| agent-policy v8 | Separate testnet contract for [fee measurements](BENCHMARKS.md) only |
| Playground, x402 shop, decision center | Working on testnet. How open payments are handled: [PAYMENT_STATES.md](PAYMENT_STATES.md) |
| Real AI model run | One recorded run; a script stood in for the owner |
| USDC | Circle's testnet USDC, software keys |
| Passkeys | Real Touch ID with v0.1.1 on 18 December. v0.3 was tested with a virtual authenticator and software keys |
| Fystack mpcium | Testnet, local development cluster |
| Fystack Cloud | Sandbox: deposit confirmed, **withdrawal approval pending** |
| Independent audit, users, mainnet | None |

Release notes of every version are in this folder (`RELEASE_NOTES_*`).

---

> **SUPERSEDED (2026-12-19).** Historical status of 2026-12-18. The agent contracts are deployed on testnet since then. Current state: [RELEASE_NOTES_v0.3.0-alpha.1.md](RELEASE_NOTES_v0.3.0-alpha.1.md).

## Historical: v0.3.0 research build: status (2026-12-18)

This workspace (`~/hybrid-pq-signer-v030-exp`) is an APFS copy of the v0.2.0 RC working tree at `eeace4f` plus its
uncommitted changes. The original tree was not modified. Its content hash of diff plus untracked files was
`09422eb7…c5374` before and after this work. Nothing was committed, pushed or deployed.

## Release separation

| | v0.2.0 RC (`~/hybrid-pq-signer`) | v0.3.0 research (this copy) |
|---|---|---|
| Contracts | ml-dsa-verifier, usd-tier v1, dual-limit v2 (deployed on testnet) | + agent-policy, fn-guard-policy (**local only**) |
| SDK | v0.2.0-rc.1 | + `agent.js`, `approval-index.js`, one scanner caveat |
| Web | v2 web app | + Security Console tab (`web/console.js`) |
| Release gates | USDC 6 tests (unfunded), rolling window (passed 2026-12-19), owner approval | Not started; begins after v0.2.0 passes its gates |

## Test results (run 2026-12-18 in this workspace)

| Suite | Kind | Result |
|---|---|---|
| `cargo test` ml-dsa-verifier / usd-tier / dual-limit | unit (v0.2, unchanged) | 6 / 18 / 27 pass |
| `cargo test` fn-guard-policy | unit | **8 pass** |
| `cargo test` agent-policy | 21 unit + 20 integration (real OZ account, real signatures, real SAC) | **41 pass** |
| `stellar contract build` | Wasm | agent_policy 29,603 B (sha256 `0c1c6696…`), fn_guard_policy 11,527 B (`137d2c53…`) |
| `scripts/test-scanner.mjs` / `test-planner.mjs` / `test-discovery.mjs` | unit | 40 (38 v0.2 + 2 for review F2; one v0.2 expectation made stricter: review → unprotected) / 40 / 10 pass |
| `scripts/test-agent.mjs` | simulator and planners | **20 pass** |
| `scripts/test-approval-index.mjs` | forward index (fake RPC with bounded scan, page limit, cursor) | **9 pass** |
| `sdk/test/typecheck.mjs` | types | 0 errors |
| `sdk/test/console-screens.mjs` | browser + testnet reads, desktop 1440 and mobile 390 | **16/16** (no transaction submitted; key-store canary never read) |
| `examples/agent-delegation.mjs`, `custom-policy-config.mjs` | offline | exit 0 |
| `examples/treasury-controls.mjs` | testnet, read-only | exit 0 (on-chain `quote_usd`) |
| v0.2 testnet suites | not rerun in this phase (no change to v0.2 code paths); last run 2026-12-18, see `docs/TEST_MATRIX_v0.2.0.md` | n/a |

**Verified on testnet in this phase:** only read-only paths (console reads, treasury example). **Not verified on
testnet:** agent-policy and fn-guard (not deployed; deployment needs approval).

Separate AI-agent reviews (not an audit): [REVIEW_v0.3.0.md](REVIEW_v0.3.0.md).

## Phase 1 re-examination (v0.2.0)

- **USDC:** the holder still has 0 USDC, so the 6 USDC tests remain pending.
- **Rolling window:** passed on testnet on 2026-12-19 after a real 24 h ([EVIDENCE.md](../EVIDENCE.md) 7.4).
- **Migration concurrency (off-chain guard, v2):**
  - The planner re-checks right before signing (`assertPlanCurrent`). Fresh-budget adds read the old policy's spend
    events and fail closed.
  - **Residual race:** a passkey-only spend included between that final check and the `migrate-remove` /
    `limit-remove` transaction is dropped from history when the last rule leaves. The everyday signer could then
    spend up to one more full limit within 24 h. Exploiting it needs the passkey plus precise timing against an
    owner-initiated admin action. The admin action itself needs passkey + ML-DSA.
  - This is a property of v2's `leave()`, so it cannot be fixed off-chain. The agent policy's pool avoids it
    on-chain (history kept). A v2.1 dual-limit could do the same: keep `Usd`/`Units` when `rules == 0`. **Proposed,
    needs a contract change and deployment approval.**
- **Policy replacement:** `join` refuses a mismatched limit (#5104), and a second allowance policy on the same
  account is refused by the planner and reported by the scanner. Both are off-chain protections, except #5104.
- **"Protected" classification:** the scanner never reports "protected" for:
  - unknown policies, unknown verifiers or changed Wasm (review);
  - unvalidated configuration (review);
  - active approvals (review);
  - incomplete approval history (partial).

  38 scanner tests pin this, and the console check "never says protected without complete approvals" passes. Only
  `coverage: 'complete'` can lead to "protected". The SDK produces it only through the forward index, under the
  conditions in [APPROVAL_INDEXING.md](APPROVAL_INDEXING.md).
- **On-chain vs off-chain:** see the table in [AGENT_MODULE.md](AGENT_MODULE.md#on-chain-vs-off-chain), and
  `SECURITY.md` in v0.2.

## Compatibility matrix

| Item | Status |
|---|---|
| OZ `stellar-accounts` 0.8.0 (soroban-sdk 28.0.0) | Tested (local and testnet for v0.2; local only for agent-policy) |
| OZ 0.9.0-rc.1 / main | Not tested (`recipient_guard`, `spending_limit` rewrite) |
| OZ < 0.7.3 | Unsupported (security advisory) |
| Reflector Pulse-style `lastprice(asset)` | Tested. Beam (paid, `caller` argument) is not compatible |
| XLM SAC | Tested |
| USDC (Circle testnet) | Experimental (v0.2 tests pending funding) |
| Muxed recipients | Refused by agent-policy (fail closed) |
| Manatee ML-DSA verifier | Verified interop (v0.2, testnet) |
| Classic G-accounts | Unsupported (cannot run policies) |
| Wallet / tool integrations (smart-account-kit, Policywright, x402) | Proposals only |

## Examples

| # | Example | Runs | Verified |
|---|---|---|---|
| 1 | Existing account upgrade: `sdk/examples/scan-upgrade-protect.mjs` | testnet | yes (v0.2, 16/16) |
| 2 | Treasury controls: `sdk/examples/treasury-controls.mjs` | testnet, read-only | yes (read-only) |
| 3 | AI-agent delegation: `sdk/examples/agent-delegation.mjs` | offline | simulated only |
| 4 | Wallet scanning: `sdk/examples/scan-only.mjs` | testnet, read-only | yes (v0.2) |
| 5 | Custom policy configuration: `sdk/examples/custom-policy-config.mjs` | offline | encoding only |

## Roadmap

1. **v0.2.0 gates:** USDC funding and 6 tests; rolling window tomorrow; owner approval to commit, push, merge, tag
   and deploy.
2. **v0.3.0-alpha** (after v0.2.0, with approval):
   - deploy agent-policy and fn-guard to separate testnet addresses;
   - run the integration scenarios on testnet with a software agent key;
   - real Touch ID for the emergency stop;
   - console reads a real agent.
3. Independent specialist review of agent-policy before any value beyond testnet.
4. Key management: second-device ML-DSA signer (see [KEY_MANAGEMENT.md](KEY_MANAGEMENT.md)), rotation flows,
   recovery design review.
5. Forward approval index as an optional service for wallets that create accounts.
6. Watch OZ 0.9.0: adopt `recipient_guard` if it is audited and fits.

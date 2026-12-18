# v0.2.0 release candidate: final test matrix (2026-12-18)

Run on the maintainer's Mac against Stellar testnet. "Software passkey" = in-memory P-256 key producing real
WebAuthn assertions; "virtual authenticator" = Chrome DevTools WebAuthn. Neither is a device; the only
real-device (Touch ID) evidence is EVIDENCE §1 (v0.1.x flow).

## Results

| Suite | Kind | Result | Report |
|---|---|---|---|
| `cargo test --locked` ml-dsa-verifier / usd-tier-policy / dual-limit-policy | unit | 6 / 18 / 24 pass | — |
| `scripts/test-scanner.mjs` | unit | 37 pass | — |
| `scripts/test-planner.mjs` | unit | 29 pass | — |
| `scripts/test-discovery.mjs` (fake RPC) | unit | 6 pass | — |
| `sdk/test/typecheck.mjs` | types | 0 errors in this package | — |
| `sdk/examples/scan-upgrade-protect.mjs` | testnet, v1 flow | 16/16 | regression run |
| `sdk/test/security-testnet.mjs` | testnet, adversarial | 5/5 | regression run |
| `sdk/test/approvals-testnet.mjs` | testnet, F1 | 13/13 | `docs/approvals-testnet-2026-12-18.json` |
| `sdk/test/stages-testnet.mjs` | testnet, F7/F8 | 12/12 | `docs/stages-testnet-2026-12-18.json` |
| `sdk/test/v2-testnet.mjs` | testnet, v2 | run 1: 30 pass + 1 deferred (after correction, F12); regression run: 30/31, one RPC overload ("preflight queue full") → SDK fixed; rerun: **30 pass · 1 deferred · 0 failed** | `docs/v2-testnet-2026-12-18.json`, `…-rerun.json` |
| `sdk/test/multi-asset-testnet.mjs` | testnet, XLM + USDC | **7 pass · 5 deferred · 0 failed** (no testnet USDC yet) | `docs/multi-asset-testnet-2026-12-18.json` |
| `sdk/examples/multi-asset-wallet.mjs` | testnet, wallet example | upgrade + USDC rule + 5 XLM passkey-only + 25 XLM refused #5114 + hybrid | console |
| `sdk/examples/interop-manatee-verifier.mjs` | testnet, interop | upgrade with Manatee's verifier, corrupted signature refused, scan protected | `docs/interop-manatee-testnet-2026-12-18.json` |
| Web functional flow (local build, virtual authenticator) | browser + testnet | 24/24 steps, twice (before and after the dashboard change) | recorder marks |
| Web scanner (local build) | browser + testnet | quick 1.3 s, deep with incremental result, cancel, preview estimates (4 cases) | screenshots `docs/img/v020-*.jpg` |
| `sdk/test/v2-rolling-check.mjs` | testnet, rolling window | **pending** (due after 2026-12-19 13:12 UTC) | — |

## Findings → regression tests

| Finding | Unit tests | Testnet tests |
|---|---|---|
| F1 pre-upgrade approvals bypass | scanner: active approval → review; discovery: coverage, revoked not active | approvals 13/13 (bypass reproduced; found; passkey-alone revoke refused #3002 and #5105; revoke with ML-DSA; pull refused #9) |
| F2 untested account Wasm | scanner: interface-match → review, unreadable → review; planner: refused unless allowed | — |
| F3 verifier/policy identity | scanner: changed ML-DSA, passkey verifier, policy code → review; not checked → review | interop: Manatee hash matched before use |
| F4 policy configuration | scanner: invalid / not validated / on Default rule → review; planner: invalid config blocks | v2 B: settable oracle → "not a reviewed price feed" → review |
| F5 incomplete reads | scanner: count changed, duplicates, unreadable → review; planner: incomplete refused | — |
| F6 other unsafe rules | planner: leftover rule, CreateContract, unknown policy block | stages: sneaky passkey-only rule blocks re-planning |
| F7 unbound `tested` | planner: evidence for other rule/account/key refused, `tested` rejected | stages: on-chain evidence checks (account, rule, key) |
| F8 changes between stages | planner: fingerprint on every step | stages: `assertPlanCurrent` refuses a stale step |
| F9 unsafe tighten | planner: expiring hybrid not durable; interrupted resume | SDK example 16/16 |
| F10 overall status overclaim | scanner: partial coverage → `partial`; quick → `partial`; only complete → `protected` | approvals: after revoke → `partial`, never `protected` |
| F11 mixed v1/v2 allowances | planner: mixing refused, migration order, partial migration refused, unknown policy copy → review; scanner: v1 + v2 → review | v2 C: limits add up on-chain (≈0.8 + ≈0.8 USD with two 1 USD policies); planner refused; scanner review |
| F12 tests passing for the wrong reason | — | checks now require #5114 / #3002; USDC scope check deferred |
| (robustness) RPC overload during signing | — | `client.simulate` retries transient errors, contract errors returned unchanged; v2 rerun clean |

## Deferred (need maintainer action or time)

1. Five USDC transfer checks + one USDC rule-scope check: fund `GBZNNFC4MDZWWCBGGAL4WM5H7UKLDBX5IZKQM5KLSUUEJA4Z64GPWBT2`
   at https://faucet.circle.com (USDC → Stellar Testnet), then run `node sdk/test/multi-asset-testnet.mjs` and
   `node sdk/test/v2-testnet.mjs`.
2. Rolling-window expiry: `node sdk/test/v2-rolling-check.mjs docs/v2-testnet-2026-12-18.json` after
   2026-12-19 13:12 UTC.
3. Real-device (Touch ID) run of the v2 flow: needs the maintainer at the device.

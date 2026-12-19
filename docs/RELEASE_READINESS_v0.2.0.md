# v0.2.0 release readiness (2026-12-18)

**Verdict: ready as a release candidate for review; not ready for a final `v0.2.0` tag** until the six deferred
USDC checks run with real testnet USDC (the rolling-window check passed on 2026-12-19). If USDC cannot be funded, release with USDC marked experimental (as now).
Updated 2026-12-19: v0.1.2 merged in, browser hardening and paging fixes added (see release notes). 2026-12-18 (part 3): v2 is usable in the web app; independent review done and its findings fixed.

| Area | State | Evidence |
|---|---|---|
| Contracts | v2 deployed at a separate testnet address; v1 untouched; 51 Rust tests | `deployments/testnet-v2.json` |
| On-chain behaviour | dual limits, fail-closed pricing, concurrency, mixed-policy add-up reproduced | TEST_MATRIX, EVIDENCE §7 |
| SDK 0.2.0-rc.1 | 107 unit tests (scanner 43, planner 40, discovery 10, security regressions 14), types check, examples run on testnet; budget-reset guard; transient RPC retry | TEST_MATRIX |
| Scanner honesty | `protected` only with complete coverage; real accounts show `partial` | F10 tests |
| v2 web app | create with v2, guided upgrade to v2, limits, previews, v1 compatibility, user-initiated migration with guard: **22/22 on testnet, twice** (virtual authenticator) | `docs/web-v2-lifecycle-2026-12-18.json`, `docs/img/v020-web-*.jpg` |
| Dashboard (v0.1 flow) | 24/24 flow ×2, quick/deep/cancel, preview, mixed warning | screenshots, add-on video |
| Independent review | separate reviewer agent (Codex unavailable): 1 high, 1 medium, 1 doc, 4 low; all fixed or tested; no on-chain bug found | SECURITY_REVIEW (F13–F16) |
| Interop | Manatee's deployed verifier used in a hybrid rule; corrupted signature refused | interop report |
| Docs | README, SECURITY, EVIDENCE, MIGRATION, COMPATIBILITY, MULTI_ASSET, release notes, plan | — |
| Video | `v020-addon.mp4` (74.9 s), read-only scans + verified figures only; not published | media workspace |
| USDC transfers | **not verified** (no testnet USDC yet) | 5 + 1 deferred |
| Rolling window | **pass** (2026-12-19 14:34 UTC): spends older than 24 h stop counting, the payment is accepted again ([tx](https://stellar.expert/explorer/testnet/tx/9163e7ee4b0257da128550755745d81f256b8d3f679b5dfa3357d80eecff070f)) and the cap still applies | `docs/v2-rolling-window-2026-12-18.json` |
| Real device | v2 not yet run with Touch ID | — |
| Audit | none | — |

## Remaining limitations

1. Payments within the allowance are signed by the passkey alone: not post-quantum protected.
2. Mixed v1/v2 protection is off-chain (planner/scanner). An admin (passkey + ML-DSA) can still add a second
   policy contract; the chain will then honour both budgets.
3. Approval discovery sees only about 7 days of RPC events; older approvals cannot be ruled out → `partial`.
4. Oracle trust: Reflector testnet only; the settable test oracle is test-only and flagged by the scanner.
5. Migration v1 → v2 starts a fresh spending history.
6. Budget-reset and mixed-policy protections are off-chain (SDK, web app): an admin who bypasses them can still reset a budget or add a second policy.
7. Automated runs use software passkeys; no audit; testnet only.
8. AI-agent spending: design only (`AGENT_SPENDING_DESIGN.md`), implementation planned for v0.3.0.

# v0.2.0 release readiness (2026-12-18)

**Verdict: ready as a release candidate for review; not ready for a final `v0.2.0` tag** until the six deferred
USDC checks run with real testnet USDC and the rolling-window check passes (after 2026-12-19 13:12 UTC). If
those cannot be completed, release with USDC marked experimental (as now).

| Area | State | Evidence |
|---|---|---|
| Contracts | v2 deployed at a separate testnet address; v1 untouched; 48 Rust tests | `deployments/testnet-v2.json` |
| On-chain behaviour | dual limits, fail-closed pricing, concurrency, mixed-policy add-up reproduced | TEST_MATRIX, EVIDENCE §7 |
| SDK 0.2.0-rc.1 | 72 unit tests, types check, examples run on testnet; transient RPC retry added | TEST_MATRIX |
| Scanner honesty | `protected` only with complete coverage; real accounts show `partial` | F10 tests |
| Dashboard | local build verified (24/24 flow ×2, quick/deep/cancel, preview, mixed warning) | screenshots, add-on video |
| Interop | Manatee's deployed verifier used in a hybrid rule; corrupted signature refused | interop report |
| Docs | README, SECURITY, EVIDENCE, MIGRATION, COMPATIBILITY, MULTI_ASSET, release notes, plan | — |
| Video | `v020-addon.mp4` (74.9 s), read-only scans + verified figures only; not published | media workspace |
| USDC transfers | **not verified** (no testnet USDC yet) | 5 + 1 deferred |
| Rolling window | **pending** (time-gated) | — |
| Real device | v2 not yet run with Touch ID | — |
| Audit | none | — |

## Remaining limitations

1. Payments within the allowance are signed by the passkey alone: not post-quantum protected.
2. Mixed v1/v2 protection is off-chain (planner/scanner). An admin (passkey + ML-DSA) can still add a second
   policy contract; the chain will then honour both budgets.
3. Approval discovery sees only about 7 days of RPC events; older approvals cannot be ruled out → `partial`.
4. Oracle trust: Reflector testnet only; the settable test oracle is test-only and flagged by the scanner.
5. Migration v1 → v2 starts a fresh spending history.
6. The web app scans and previews v2 accounts but does not create them; upgrades in the web app still use v1.
7. Automated runs use software passkeys; no audit; testnet only.
8. AI-agent spending: design only (`AGENT_SPENDING_DESIGN.md`), implementation planned for v0.3.0.

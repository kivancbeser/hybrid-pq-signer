# v0.2.0 proposed deployment plan (nothing done yet; each step needs the maintainer's approval)

Prepared 2026-12-18. Testnet only. No mainnet, no real funds, no paid services. The existing v1 policy
(`CBS5S3WD…ALTU`), verifier and accounts are never upgraded or replaced; the v2 policy already lives at its own
testnet address (`CCUHZWDI…ZG32`, see `deployments/testnet-v2.json`).

| # | Step | Who | Reversible? | Gate |
|---|---|---|---|---|
| 0 | Fund USDC holder `GBZNNFC4MDZWWCBGGAL4WM5H7UKLDBX5IZKQM5KLSUUEJA4Z64GPWBT2` at https://faucet.circle.com (USDC → Stellar Testnet, 20 USDC) | maintainer | testnet tokens only | — |
| 1 | Run `node sdk/test/multi-asset-testnet.mjs` and `node sdk/test/v2-testnet.mjs`; update EVIDENCE §7, README, MULTI_ASSET. USDC loses "experimental" only if all checks pass | Claude, local | yes | 0 |
| 2 | After 2026-12-19 14:33 UTC (15:33 Malta): `sh scripts/check-rolling-window.sh` (real passkey-only payment after 24 h + read-only check; changes nothing if run early) | Claude, local | yes | — |
| 3 | Optional: real Touch ID run of the v2 flow in the local build | maintainer at device | yes | — |
| 4 | Independent review: **done 2026-12-18** (separate reviewer agent; findings fixed, F13–F16). A human/specialist review is still recommended before mainnet | reviewer | — | — |
| 5 | Push branch `dev/v0.1.2-hardening` to GitHub; CI runs. If the Vercel project is Git-connected, it builds a **preview** URL only; production stays v0.1.2 | maintainer approves | branch can be deleted | 4 |
| 6 | Check the preview: v2 policy card (create, limits, migration status), payment preview, scanner (quick/deep/cancel), guided demo, Developers tab; confirm no test bypass is exposed (`?test` paths off) | Claude + maintainer | — | 5 |
| 7 | Merge to `main` (pull request), tag `v0.2.0` on the merge commit, GitHub release with these notes. `v0.1.0-hackathon`, `v0.1.1` and `v0.1.2` (the 2026-12-19 security hotfix, already published) untouched. Main now contains the hotfix: merge it into this branch first (done 2026-12-19; conflicts were in sdk/index.d.ts, sdk/src/account.js, web/app.js) | maintainer approves | tags/releases can be deleted; merge revertable | 6 |
| 8 | Promote to production on Vercel (and GitHub Pages fallback) | maintainer approves | **instant rollback**: Vercel "Promote" the previous v0.1.2 deployment (never v0.1.1: it has the XSS); Pages: revert commit | 7 |
| 9 | Publish the v0.2.0 add-on video (unlisted first) | maintainer | yes | 8 |
| 10 | npm publish of the SDK — **not proposed**; the SDK stays installable from Git until audited | — | — | — |

Pending local changes since `eeace4f` (not committed, awaiting approval): v2 web app, budget-reset guard,
review fixes, new tests and docs. Proposed as one local commit after review.

Rollback triggers after step 8: any scan reporting `protected` with incomplete approval coverage, any page path
that signs without the passkey, or a broken v0.1 account flow.

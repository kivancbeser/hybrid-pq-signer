# v0.2.0 proposed deployment plan (nothing done yet; each step needs the maintainer's approval)

Prepared 2026-12-18. Testnet only. No mainnet, no real funds, no paid services. The existing v1 policy
(`CBS5S3WD…ALTU`), verifier and accounts are never upgraded or replaced; the v2 policy already lives at its own
testnet address (`CCUHZWDI…ZG32`, see `deployments/testnet-v2.json`).

| # | Step | Who | Reversible? | Gate |
|---|---|---|---|---|
| 0 | Fund USDC holder `GBZNNFC4MDZWWCBGGAL4WM5H7UKLDBX5IZKQM5KLSUUEJA4Z64GPWBT2` at https://faucet.circle.com (USDC → Stellar Testnet, 20 USDC) | maintainer | testnet tokens only | — |
| 1 | Run `node sdk/test/multi-asset-testnet.mjs` and `node sdk/test/v2-testnet.mjs`; update EVIDENCE §7, README, MULTI_ASSET. USDC loses "experimental" only if all checks pass | Claude, local | yes | 0 |
| 2 | After 2026-12-19 13:12 UTC: `node sdk/test/v2-rolling-check.mjs docs/v2-testnet-2026-12-18.json` | Claude, local | yes | — |
| 3 | Optional: real Touch ID run of the v2 flow in the local build | maintainer at device | yes | — |
| 4 | Independent review of the diff `v0.1.1..dev/v0.1.2-hardening` (security-qa-reviewer / Codex) | reviewer | — | 1–2 |
| 5 | Push branch `dev/v0.1.2-hardening` to GitHub; CI runs. If the Vercel project is Git-connected, it builds a **preview** URL only; production stays v0.1.1 | maintainer approves | branch can be deleted | 4 |
| 6 | Check the preview: scanner (quick/deep/cancel), preview form, guided demo, Developers tab; confirm no test bypass is exposed (`?test` paths off) | Claude + maintainer | — | 5 |
| 7 | Merge to `main` (pull request), tag `v0.1.2` and `v0.2.0` on the merge commit, GitHub release with these notes. `v0.1.0-hackathon` and `v0.1.1` untouched | maintainer approves | tags/releases can be deleted; merge revertable | 6 |
| 8 | Promote to production on Vercel (and GitHub Pages fallback) | maintainer approves | **instant rollback**: Vercel "Promote" the previous v0.1.1 deployment; Pages: revert commit | 7 |
| 9 | Publish the v0.2.0 add-on video (unlisted first) | maintainer | yes | 8 |
| 10 | npm publish of the SDK — **not proposed**; the SDK stays installable from Git until audited | — | — | — |

Rollback triggers after step 8: any scan reporting `protected` with incomplete approval coverage, any page path
that signs without the passkey, or a broken v0.1 account flow.

# v0.2.0: dual limits, multi-asset, honest scan results (release candidate, not published)

Testnet only · unaudited · branch `dev/v0.1.2-hardening`, prepared 2026-12-18. It includes every v0.1.2 security
fix ([RELEASE_NOTES_v0.1.2.md](RELEASE_NOTES_v0.1.2.md)). Nothing is published, pushed or deployed to the live
site until the maintainer approves. Tags `v0.1.0-hackathon` and `v0.1.1` and their evidence are unchanged.

## New

- **Dual-limit policy v2**, deployed to a **separate** testnet address
  `CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32` (v1 `CBS5S3WD…ALTU` untouched, no account migrated):
  - shared rolling-24 h USD limit across all tokens of an account;
  - independent rolling-24 h unit cap per token, so a wrong low oracle price cannot raise the token outflow;
  - price sanity band; missing, stale, future, non-positive or out-of-band prices fail closed;
  - checked arithmetic, USD rounded up, refused attempts consume nothing.
- **XLM + USDC**: XLM verified on testnet. Circle testnet USDC (`CBIELTK6…DAMA`, issuer `GBBD47IF…FLA5`):
  install, shared budget, separate unit budget and Reflector pricing verified; **transfers experimental** until
  verified with real testnet USDC.
- **Scanner results in two parts**: the account's own authorization rules, and external token approvals. Overall
  `protected` needs complete approval coverage; real accounts are at best `partial` ("rules protected ·
  approvals not fully checked").
- **Quick and deep scans**, incremental results, cancellation. Measured on testnet (median of 3): quick
  4.1 s → 0.95 s, deep 17.3 s → 4.1 s, with the same approval coverage (120,000 ledgers) and findings.
- **Mixed-policy protection**: v1 + v2 allowance rules on one account are refused by the planner and reported
  `review` by the scanner (their limits add up; shown on testnet). `planPolicyMigration` removes the old rule
  first.
- **Dashboard**: overall and two-part status, shared USD and per-token limits left, oracle price, age and band,
  authorization preview (an estimate; the chain decides), approval coverage, upgrade evidence.
- **SDK 0.2.0-rc.1**: `mode`, `onQuick`, `signal`, `planPolicyMigration`, `getUnitAllowance`, v2 constants,
  bounded read concurrency, updated TypeScript types. Examples: `multi-asset-wallet.mjs`,
  `interop-manatee-verifier.mjs` (Manatee's deployed ML-DSA verifier in the hybrid rule).
- **RPC robustness**: read-only simulations retry transient RPC overload (thrown or returned as a simulation
  error such as "preflight queue full"); contract errors are returned unchanged.

## Security findings in this release ([SECURITY_REVIEW_v0.1.2.md](SECURITY_REVIEW_v0.1.2.md))

- **F10** overall `protected` was shown while approvals were searched only partly → status split; fixed, tested.
- **F11** mixed v1/v2 allowances add up (confirmed on testnet). **Protection is off-chain only**: the planner
  refuses and the scanner flags it. On-chain, one policy contract enforces one budget (#5104 refuses different
  limits within it) and adding a rule needs ML-DSA, but nothing on-chain stops a second policy contract being
  added by the account admin.
- **F12** three tests passed for the wrong reason (no balance, #10) → they now require the expected contract
  error, and the unproven USDC check is deferred.
- Mapping of F1–F12 to their tests: [TEST_MATRIX_v0.2.0.md](TEST_MATRIX_v0.2.0.md).

## Breaking changes

`tested` → `testEvidence`; `scan.status` gained `partial`. See [MIGRATION_v0.2.md](MIGRATION_v0.2.md).

## Evidence

[EVIDENCE §7](EVIDENCE.md), [TEST_MATRIX_v0.2.0.md](TEST_MATRIX_v0.2.0.md): v2 30 pass / 1 deferred / 0 failed
(rerun after the RPC retry fix), multi-asset 7 pass / 5 deferred,
approvals 13/13, stages 12/12, Manatee interop, web flow 24/24 (virtual authenticator, not a device).
Unit tests: Rust 6 + 18 + 24, scanner 37, planner 29, discovery 6; TypeScript declarations type-check.

## Known limitations

- Payments within the allowance need only the classical signer: **not post-quantum protected**.
- Approval discovery covers only recent RPC history (about 7 days).
- USDC transfers not yet verified; rolling-window expiry on testnet pending (due after 2026-12-19 13:12 UTC);
  archival only unit-tested.
- Migration from v1 does not carry the spending history over.
- No real-device (Touch ID) run of the v2 flow yet; the web app does not create v2 accounts yet.
- Not audited.

## Before publishing (needs approval)

See [DEPLOYMENT_PLAN_v0.2.0.md](DEPLOYMENT_PLAN_v0.2.0.md).

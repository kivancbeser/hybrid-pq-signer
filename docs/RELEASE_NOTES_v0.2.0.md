# v0.2.0: dual limits, multi-asset, honest scan results (release candidate, not published)

Testnet only · unaudited · branch `dev/v0.1.2-hardening`, prepared 2026-12-18. It includes the published v0.1.2
security fix ([RELEASE_NOTES_v0.1.2.md](RELEASE_NOTES_v0.1.2.md)) and an earlier unpublished hardening round
([RELEASE_NOTES_v0.2.0-hardening.md](RELEASE_NOTES_v0.2.0-hardening.md)). The live site stays on v0.1.2
until the maintainer approves. Tags `v0.1.0-hackathon`, `v0.1.1` and `v0.1.2` and their evidence are unchanged.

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
- **v2 in the web app**: policy version selector (v2 default, v1 still supported); new accounts with v2 (shared
  USD + XLM cap, optional USDC rule marked experimental); guided upgrade of passkey-only accounts directly to v2;
  limit changes; explicit, user-initiated v1 → v2 migration (never automatic); per-token caps, oracle health
  (age, band), migration status and a token-aware authorization preview on the dashboard; v2 guided scenario
  (#5114 within the USD allowance); developer examples for `planAllowanceChange` / `planPolicyMigration`.
- **Budget-reset guard (off-chain)**: migration and limit changes are refused while the 24-hour window holds
  spends, re-checked right before signing, and adds that create a fresh budget first re-read the old policy's
  spend events (fail closed). Without it, a migration would hand the classical signer a fresh full allowance.
- **RPC robustness**: read-only simulations retry transient RPC overload (thrown or returned as a simulation
  error such as "preflight queue full"); contract errors are returned unchanged.

## Security findings in this release ([SECURITY_REVIEW_v0.1.2.md](SECURITY_REVIEW_v0.1.2.md))

- **F10** overall `protected` was shown while approvals were searched only partly → status split; fixed, tested.
- **F11** mixed v1/v2 allowances add up (confirmed on testnet). **Protection is off-chain only**: the planner
  refuses and the scanner flags it. On-chain, one policy contract enforces one budget (#5104 refuses different
  limits within it) and adding a rule needs ML-DSA, but nothing on-chain stops a second policy contract being
  added by the account admin.
- **F13–F16** (independent review): migration resume skipped the mixed-policy check (fixed); budget reset on
  migration / limit change incl. a race (off-chain guard); approval search limited to 5 tokens (fixed); false
  "limits add up" for both policies on one rule (fixed). Contract test gaps L2/L3 closed (3 new Rust tests).
- **F12** three tests passed for the wrong reason (no balance, #10) → they now require the expected contract
  error, and the unproven USDC check is deferred.
- Mapping of F1–F12 to their tests: [TEST_MATRIX_v0.2.0.md](TEST_MATRIX_v0.2.0.md).
- **B-F1 (high, affected the public v0.1.0 and v0.1.1 demos)**: a malicious contract scanned with "Scan any account" could return
  HTML in rule fields that were rendered unescaped (stored XSS on the app origin, where the testnet demo keys live).
  Fixed: on-chain rules must have the OpenZeppelin shape and a bounded count, otherwise the account is `unsupported`;
  every rendered field is escaped; explorer links accept only well-formed ids. Reproduced locally only.
  Published separately as v0.1.2 on 2026-12-19.
- **B-F3 (medium)**: the scan could treat a partial spend-event window as complete → now complete only when the
  cursor walk reaches the end and the oldest ledger is ≥ 24 h old.
- **B-F2 (medium)**: a rule list longer or shorter than the reported count was silently truncated → now reported as
  a mismatch.
- **Event paging (2026-12-19)**: the 24 h spend search, and an unreleased fix to the approval search, sent `cursor` together with `endLedger`, which
  the real RPC refuses. Searches with a full page ended as incomplete (failed closed). Fixed; test doubles now enforce the rule and
  `sdk/test/paging-testnet.mjs` checks full pages on the live RPC.
- An RPC outage is reported as "could not be read", no longer as "not an OpenZeppelin account".
- Browser hardening: Content-Security-Policy without `unsafe-inline`/`unsafe-eval` for scripts (one hashed import
  map), `frame-ancestors 'none'`, COOP, no inline handlers or styles. New demo keys are refused on the shared
  `*.github.io` origin; existing ones stay readable. See [BROWSER_SECURITY.md](BROWSER_SECURITY.md).
  Tests: `scripts/test-security-regressions.mjs` (14).
- Authorization profile in the scan: hybrid / passkey with limits / delegated agent / approvals / unverified /
  unlimited classical / unsupported, with the configured limits; no category is called "safe". The demo's default
  everyday allowance is 2 USD per 24 h; raising it asks for confirmation.

## Breaking changes

`tested` → `testEvidence`; `scan.status` gained `partial`. See [MIGRATION_v0.2.md](MIGRATION_v0.2.md).

## Evidence

[EVIDENCE §7](EVIDENCE.md), [TEST_MATRIX_v0.2.0.md](TEST_MATRIX_v0.2.0.md): v2 30 pass / 1 deferred / 0 failed
(rerun after the RPC retry fix), multi-asset 7 pass / 5 deferred,
approvals 13/13, stages 12/12, Manatee interop, web flow 24/24 (virtual authenticator, not a device).
Web v2 lifecycle (UI driven, testnet): 22/22, run twice. Unit tests: Rust 6 + 18 + 27, scanner 43, planner 40,
discovery 10, security regressions 14, v0.1.2 hotfix tests 4; TypeScript declarations type-check.

## Known limitations

- Payments within the allowance need only the classical signer: **not post-quantum protected**.
- Approval discovery covers only recent RPC history (about 7 days).
- USDC transfers not yet verified; rolling-window expiry was verified on testnet after a real 24 h (2026-12-19);
  archival only unit-tested.
- Migration from v1 does not carry the spending history over.
- No real-device (Touch ID) run of the v2 flow yet (automated runs use a software / virtual authenticator).
- Not audited.

## Before publishing (needs approval)

See [DEPLOYMENT_PLAN_v0.2.0.md](DEPLOYMENT_PLAN_v0.2.0.md).

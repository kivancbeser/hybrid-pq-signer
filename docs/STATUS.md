# Status log

All work is testnet-only and unaudited.

## 2026-12-17 — Milestone 1: Manatee-compatible verifier on testnet
- `contracts/ml-dsa-verifier` is Manatee Wallet's verifier, vendored unchanged (MIT, commit
  `e243f9005568dbac393a44e713a720805a568262`, licence in `THIRD_PARTY_LICENSES/`). We use it unchanged
  so the signature format is identical: context `manatee-wallet/v1`, `key_data = sha256(pk) || any`,
  `sig_data = pk || sig`, ML-DSA-44/65/87.
- Our tests (6) check it against `@noble/post-quantum` 0.7.1 signatures: valid for 44/65/87, extra
  key_data bytes ignored, empty context rejected, flipped bit / other message rejected, swapped public
  key rejected (4102), malformed lengths rejected (4100/4101).
- Native host CPU per verify: ML-DSA-44 1,668,593 · ML-DSA-65 2,668,458 · ML-DSA-87 4,296,747.
- Deployed: `CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF`
  (tx `068b1c13915cfaaa124951c0b3176bd4081e6795ad1ec4d558954b423d005810`). Our build's Wasm hash
  (`2617761f…`) differs from Manatee's (`041be009…`) because the build profile and package name differ; the
  source is identical.
- Cross-verification (`scripts/cross-verify.sh`, result in `docs/cross-verify-testnet-2026-12-17.txt`):
  the same vectors give identical results on our verifier and Manatee's testnet verifier
  `CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43` (valid ×3 accepted, empty-context ×3
  rejected, swapped key → 4102 on both).

## 2026-12-17 — Milestone 2: hybrid authorization + cumulative USD policy
- `contracts/usd-tier-policy` (soroban-sdk 28 + OZ stellar-accounts 0.8.0): rolling-24h USD budget per
  account, priced by Reflector, shared across tokens/rules; only `transfer(from=account)` on the
  configured token; all rule signers required; missing/zero/negative/future/stale price rejected;
  USD rounded up; overflow rejected; history cap fails closed; install only on a token-scoped rule.
  18 unit tests pass.
- Account: OZ `multisig-smart-account/account` example at v0.8.0 (`ddc327eb`), built locally.
  Rule 0 = Default, signers passkey (WebAuthn P-256 verifier) + ML-DSA-44, no policy → both required for
  everything, including admin and upgrade. Rule 1 = `CallContract(XLM SAC)`, passkey only, USD policy.
- Testnet e2e (`scripts/e2e-testnet.mjs`, report `docs/e2e-testnet-2026-12-17.json`): 18/18 as expected.
  The passkey is a software P-256 key producing real WebAuthn assertions; the browser demo uses a real one.
  Rejected scenarios were rejected in signed simulation (not submitted), with the inner contract error.
  Error codes: 3002 = OZ `UnvalidatedContext`, 5105 = policy `NotAllowed`, 5110 = `DailyLimitExceeded`.

## 2026-12-17 — Review fixes, demo, Trustless Work spike
- Independent review (security-qa agent; Codex CLI is not installed on this Mac): no critical/high.
  Fixed: M1 token decimals now checked against the token contract at install; M3 clients refuse to
  sign an invocation other than the requested call; L2 Keychain secrets passed on stdin, not argv;
  I2 e2e expectations pinned to exact error codes. Open: M2 oracle trust (add native-unit cap),
  L1 64-entry history cap, L3 uninstall resets history (documented), missing tests listed in review.
- Policy redeployed: `CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU`. e2e rerun 18/18,
  account `CA4ZICLLJBVBFZLAQNB7MDZSYCNRFHMALEK5TOTXYAVJEFCXBLZYICRE`; hybrid admin tx
  `c7145943cdeebcac0a5c7f21b3df43a23b274844bb33e46eababc1076d2d51d0`, passkey-only payment
  `95928766dbaee1eca8bd88b8c50b46ce0189c4b0476077fd77e4ad53c3761d1d`, hybrid 20 XLM payment
  `48919064c838cbbf1eb7b665a1f844833cf2a52a862d0be753ad1ebbe349dd66`.
- Web demo (`web/`) with a real WebAuthn passkey: page loads without errors; browser auth digest equals
  the Node digest, which equals the account's on-chain `auth_digest()`. Passkey ceremony not yet run
  (needs the user's device).
- Trustless Work: escrow roles are `Address` (contract addresses can authorize). Creating an escrow goes
  through the TW API (API key, i.e. a TW account) and approved Wasm hashes are not public, so the spike
  is blocked on an API key. The contract source repo has no licence: we only call deployed contracts.

## 2026-12-17 · Existing accounts
- Browser fix: `Buffer` is not in the stellar-sdk browser bundle; account deploy now uses Uint8Array (real Touch ID account CD3IFJ2… created and policy enabled afterwards).
- `scripts/upgrade-existing-testnet.mjs`: passkey-only OZ account upgraded in place (add_signer ML-DSA with the passkey, then hybrid add_context_rule). 8/8 on testnet. Evidence in docs/EVIDENCE.md.
- Web: new **Existing accounts** tab: read-only rule inspector (flags classical-only rules without the USD policy; explains G… and non-OZ cases) and a live in-place upgrade demo with the real passkey (not yet run with Touch ID).
- Automated e2e now pays a separate recipient wallet (RECIPIENT env); two runs recorded (merchant wallet, user's testnet wallet).

## 2026-12-17 · Hardening for submission
- Scanner (then `web/scanner.js`, 14 tests; now `sdk/src/scanner.js`, 19): rules with unknown policies are "review" even when ML-DSA is listed (OZ lets policies decide); unreadable/unknown → never "protected".
- Upgrade demo reads progress from chain (resumes after interruption; refuses wrong order). Before/after comparison.
- `scripts/upgrade-existing-testnet.mjs` 23/23: interrupted stage 1, DuplicateSigner on retry, failed stage 2 (5102, 3002), wrong ML-DSA key, key rotation, address + balance per phase.
- README, SECURITY.md, LICENSE, THIRD_PARTY_NOTICES.md, docs/EVIDENCE.md (generated by scripts/build-evidence.mjs). Account Wasm rebuild reproduces hash 223a4d56….
- Trustless Work: not pursued further (needs a TW account + API key; escrow-aware policy out of time budget). Documented as a limitation.

## 2026-12-17 · Final security validation, SDK, positioning
- Compared with Stellar's *Adding ML-DSA to an Existing Account*: the recommended order is add → test → tighten. The earlier `add_signer` flow made an untested ML-DSA key mandatory at once; the SDK and web demo now add a separate hybrid admin rule, test it on-chain (corrupted signature and different key refused), add the allowance rule, and only then remove the passkey-only admin rule.
- `sdk/` (JS + `index.d.ts`): inspectAccount (compatibility tested / interface-match / unsupported), planUpgrade, usdPolicyParams, getAllowance, prepareAccountCall. Example `scan-upgrade-protect.mjs` 16/16 on testnet with tx size and fee.
- `sdk/test/security-testnet.mjs` 5/5: OZ threshold policy 1-of-2 lets the passkey alone pay (scanner: review); leftover passkey-only Default rule and passkey-only `CallContract(self)` rule let the passkey alone change admin rules (scanner: unprotected); hybrid control refuses (#3002); two concurrent passkey payments of 60% each: one succeeds, one fails on-chain.
- Web demo rewritten on the SDK; browser-checked with a software test authenticator (create → add → test → protect → tighten → use; guided demo on rule ids ≠ 0). Browser dependencies vendored in `web/vendor/` for static hosting.
- Positioning: "Adaptive security infrastructure for existing Stellar smart accounts" — Scan / Upgrade / Protect. Pitch, video script, evidence checklist and prior-art comparison in `docs/`.

## 2026-12-17 · Published
- Repository: https://github.com/kivancbeser/hybrid-pq-signer (public, MIT). Commits use the account's GitHub noreply address.
- GitHub Pages: https://kivancbeser.github.io/hybrid-pq-signer/ (served from `main`, HTTPS enforced; root redirects to `web/`).
- Smoke test of the published URL (in-app browser, no passkey ceremony): page served over HTTPS, `isSecureContext` true, WebAuthn API present, 36 assets loaded with no failed requests and no console errors, testnet banner shown, RPC calls go only to `soroban-testnet.stellar.org`, testnet passphrase in use, nothing in localStorage before the visitor acts, read-only scan of `CD3IFJ2…ADMFZ` returns *protected* (OZ 0.8.0, tested).
- Not yet tested on the published URL: passkey creation and signing with a real device (needs the owner; passkeys created on localhost do not work on github.io).
- CI workflow (`.github/workflows/ci.yml`) is prepared but not pushed yet: the GitHub CLI token lacks the `workflow` scope.

## 2026-12-17 · Release preparation
- Live demo: the upgrade and demo panels now refresh right after the passkey is created. Found while recording the automated demo.
- CI green on `main`, including the optional testnet job (run 50089237137).
- Submission package expanded in docs/SUBMISSION.md, with prior art from Stellar hackathon builds via Stellar Raven/Scout.
- Release v0.1.0-hackathon published with the owner's approval (notes: docs/RELEASE_NOTES_v0.1.0-hackathon.md). It includes the demo video, teaser and thumbnail, recorded on the live testnet demo with a disclosed software passkey.

## 2026-12-17 · Vercel hosting and product positioning
- Positioning: "Upgrade security. Keep your account." Adaptive post-quantum security infrastructure for Stellar smart accounts, labelled Testnet Beta / Developer Preview. Hackathon wording was removed from the app; competition material stays in docs/SUBMISSION.md. The release `v0.1.0-hackathon` is kept unchanged.
- Primary demo: https://hybrid-pq-signer.vercel.app/ (Vercel Hobby, static build `scripts/build-site.mjs`, auto-deploys from `main`). Fallback: GitHub Pages.
- Verified on the Vercel domain with a software (virtual) authenticator:
  - full flow 24/24 steps;
  - upgraded account CAKYQ56C…C5FQ, where the scan shows the hybrid admin rule plus the everyday rule with the USD policy;
  - no console errors and no failed requests;
  - only the site and soroban-testnet were contacted;
  - Reflector price loaded;
  - repo files (contracts/, docs/, .git) are not served.
- Real Touch ID run on the Vercel domain: done on 2026-12-18. See the section below.

## 2026-12-18 · Real Touch ID on the production domain
- The owner ran the full flow on https://hybrid-pq-signer.vercel.app with macOS Touch ID: a platform authenticator, user verified, AAGUID b5397666-….
- The on-chain WebAuthn signer key equals the registered credential's public key.
- Hybrid account CBGO3LIS…JO3J. Existing passkey-only account CDKZRR…VZR5 upgraded in place: add, test, protect, tighten, then guided demos 1–3.
- 11 hashes (account setup, upgrade and payments) were read back from Horizon as successful. The expected refusals (corrupted ML-DSA signature, #5110) never reached the chain.
- One Add attempt was rejected with Error(Auth, InvalidInput): the Touch ID prompt was confirmed about 35 minutes after the auth entry was signed, past its ~100-ledger validity. The retry succeeded. This is documented as a usability limitation, not changed (feature freeze).
- EVIDENCE §1.1 and screenshots in docs/img/touchid-vercel-*.jpg.

## 2026-12-18 · v0.1.1
- Demo video, teaser and thumbnail regenerated on the Vercel domain with the new positioning; the software passkey is disclosed on screen. Published in release v0.1.1 with the owner's approval. v0.1.0-hackathon is unchanged.

## 2026-12-18 — v0.1.2 security hardening (branch `dev/v0.1.2-hardening`, not merged)
- External AI-assisted source review of v0.1.1 checked finding by finding. Confirmed on testnet: a
  token approval granted before the upgrade survives it and lets the spender pull funds without
  ML-DSA or the USD cap (`sdk/test/approvals-testnet.mjs`, 12/12, `docs/approvals-testnet-2026-12-18.json`).
- Scanner now requires trust evidence for `protected` (tested account Wasm, reviewed verifier, policy
  and oracle Wasm, validated policy configuration, complete reads, no active approval). Planner
  refuses conflicting or unverifiable configurations; Tighten needs on-chain-verified test evidence
  bound to account, rule and keys; steps are re-checked against a configuration fingerprint.
- Unit tests: scanner 35, planner 21. Testnet: SDK example 16/16.
- `contracts/dual-limit-policy` v0.2.0 (shared USD allowance + per-token unit cap + price band,
  XLM/USDC design): 24 unit tests, built (Wasm `6a93bb99…`), not deployed.
- Reflector testnet feed checked on-chain: USDC and XLM priced (14 decimals). Circle testnet USDC SAC
  `CBIELTK6…DAMA` identified. Live USDC test blocked on obtaining testnet USDC (faucet is manual).
- Docs: SECURITY_REVIEW_v0.1.2, MULTI_ASSET, COMPATIBILITY, ROADMAP, release notes draft; CAP naming
  corrected to Protocol 30 / CAP-0087.

## 2026-12-18 (part 2) — v0.2.0 release candidate (branch, not published)
- Scanner splits authorization rules from external token approvals; overall `protected` only with complete
  approval coverage, otherwise `partial`. Stage-change and evidence-misuse testnet test 12/12; approvals 13/13
  (passkey-alone revoke refused through both the hybrid and the allowance rule).
- Dual-limit policy v2 deployed to a new testnet address `CCUHZWDI…ZG32` (approved by the maintainer), plus a
  TEST-ONLY settable oracle fixture for fail-closed tests. Live v2 tests: 31 checks; one USDC scope check deferred.
- Found and fixed: the planner could add a v2 allowance rule next to a v1 rule (limits add up); now refused, and
  `planPolicyMigration` removes the old rule first. Also: two tests initially passed for the wrong reason (a token
  balance error, #10, instead of an authorization refusal); both corrected, one recorded as deferred.
- XLM + USDC: install, shared budget, pricing verified; USDC transfers deferred (needs Circle faucet funding).
- Scanner performance: quick 4.1 s → 0.95 s, deep 17.3 s → 4.1 s, same coverage.
- Dashboard: two-part status, v2 limits, oracle band, authorization preview, quick/deep/cancel. Web flow 24/24.
- SDK 0.2.0-rc.1, migration guide, multi-asset example, Manatee verifier interop PoC.
- Agent spending: design only (`docs/AGENT_SPENDING_DESIGN.md`).

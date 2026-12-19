# Browser security (v0.2.0 candidate, prepared 2026-12-19; not deployed)

## Headers (vercel.json, primary host = Vercel)
| Header | Value / purpose |
|---|---|
| Content-Security-Policy | `default-src 'none'`; `script-src 'self'` + the SHA-256 of the single inline import map (no `unsafe-inline`, no `unsafe-eval`); `style-src 'self'`; `img-src 'self' data:`; `media-src 'self'`; `connect-src 'self' https://soroban-testnet.stellar.org https://friendbot.stellar.org`; `base-uri 'none'`; `form-action 'none'`; `frame-ancestors 'none'`; `object-src 'none'` |
| X-Frame-Options | `DENY` (clickjacking, with `frame-ancestors 'none'`) |
| Referrer-Policy | `strict-origin-when-cross-origin` (explorer links do not leak the path/hash) |
| Permissions-Policy | WebAuthn only for this origin; camera, microphone, geolocation off |
| X-Content-Type-Options | `nosniff` |
| Cross-Origin-Opener-Policy | `same-origin` |

Changes made for the policy: the inline `onsubmit` handler was removed (listener in app.js); inline `style="…"`
attributes in rendered HTML were replaced by classes and a `data-w` width set through the CSSOM. The vendored
stellar-sdk contains `new Function("return this")` only as a fallback when `globalThis` is missing (never reached
in current browsers), so no `unsafe-eval` is needed. If the import map changes, re-run the hash step
(see `scripts/serve-local.mjs` and the CSP generator in the release plan) or the app will not load.

**Validated locally** (`node scripts/build-site.mjs && node scripts/serve-local.mjs 5181`, which sends exactly the
vercel.json headers): page loads, scan of a real testnet account and the Security Console oracle panel work, zero
`securitypolicyviolation` events. Passkey creation was not exercised in this run (needs a person / Touch ID).

## Untrusted data reaching the page
| Source | Handling |
|---|---|
| On-chain context rules of any scanned contract | Shape-validated (`validRuleShape`): non-OZ shapes make the account *unsupported* and are never rendered. All fields escaped (review B-F1 fix) |
| Rule count | Must be an integer 0–512 |
| Policy configs | Read only from known policy contracts; values escaped |
| RPC errors / messages | Escaped (`describe`) |
| Tx hashes, contract ids in explorer links | Link only when well-formed (64 hex / strkey), otherwise `#` |
| Token metadata | Not read from chain; symbols come from a local allowlist |
| URL parameters | None read (only `#console` hash comparison) |
| Imported configurations | None (no import feature) |
| Approval events (spender/token) | Must parse as an `Address`; escaped |

## Credential storage (testnet demo)
`localStorage['pq-demo-v2']` holds the demo ML-DSA-44 seed, a Friendbot-funded fee-payer secret and the passkey
credential id. This is a **testnet demo convenience** and is labelled as such; any script on the origin could read
it, which is why the XSS fix and CSP matter. Real use needs separate custody of the ML-DSA key (see KEY_MANAGEMENT).

## WebAuthn RP ID and the GitHub Pages fallback
Passkeys are created with `rp.id = location.hostname`, so a passkey made on `hybrid-pq-signer.vercel.app` works only
there, and one made on `kivancbeser.github.io` works only there. **`*.github.io` is shared by every Pages repository of
the same owner**: they share localStorage and the RP ID, and Pages cannot send CSP/X-Frame-Options headers.

Plan (prepared, not deployed):
- Vercel is the primary interactive app.
- On `*.github.io` the app now refuses to create **new** demo keys and shows a fallback notice; scanning works.
- Accounts already created on github.io keep working there: nothing is deleted, no storage is cleared, and their
  passkeys stay usable (they cannot move to Vercel because the RP ID differs; a user who wants to leave creates a new
  account on Vercel and moves testnet funds with the old one, or simply lets the testnet account go).

## Review round (2026-12-19, AI reviewer agent, not an audit)

No remaining path from on-chain rule data to unescaped HTML was found. Follow-ups:

| # | Severity | Finding | Status |
|---|---|---|---|
| B2-M1 | Medium | Values read back from localStorage/sessionStorage reached `innerHTML` unescaped (numbers today, not checked on load). Matters on the shared `*.github.io` origin | Fixed: escaped; stored measurement HTML must match its exact format; scenario results persist only a pass/fail flag |
| B2-M2 | Medium | GitHub Pages gets none of the vercel.json headers | Partly fixed: the same CSP is now also a `<meta>` tag (Pages cannot do `frame-ancestors`, so Pages stays frameable) |
| B2-M3 | Medium | Profile showed "Hybrid authorization enforced" even with untested account code or an inconsistent read | Fixed: that card needs trusted code and a consistent read; otherwise the rules are listed as unverified. Test added |
| B2-L1 | Low | 24 h spend search falls back to an estimate when `getLedgers` fails, and a fast local clock can drop spends | Open, documented. A malicious RPC can always hide events |
| B2-L2 | Low | Approval search can over-state "none active in ledgers X–Y" with an unparseable cursor | Open (coverage stays "partial") |
| B2-L3 | Low | The static regex test misses some sinks; no render test with a markup rule name | Partly addressed (more sinks escaped); render tests still to write |

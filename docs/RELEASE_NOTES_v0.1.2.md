# v0.1.2: security fix (2026-12-19)

**Testnet Beta / Developer Preview. Testnet only. Not audited.** This release contains only a security fix on top of
v0.1.1. No new features.

## Fixed: HTML injection through on-chain rule data (stored XSS)

"Scan any account" reads the authorization rules of whatever contract address is entered. In v0.1.1 a contract
written to return malformed rule data could put HTML into two fields of the scan result (the rule id and
`valid_until`), which the page displayed without escaping. Script running on the demo's origin could read the demo's
browser storage, which on testnet holds the demo ML-DSA seed, the fee-payer secret and the passkey credential id, and
could ask for passkey signatures.

- Found during an AI-assisted code review on 2026-12-19 and reproduced **locally only**, with a fake RPC server. No
  malicious contract was deployed and nothing was sent to the public site.
- We have no evidence that anyone used it. A static site cannot observe visitors' browsers, so we cannot rule it out either.
- Affected: v0.1.0-hackathon and v0.1.1 on https://hybrid-pq-signer.vercel.app/ and https://kivancbeser.github.io/hybrid-pq-signer/,
  when a visitor scanned a contract that returns crafted rule data.

### Changes
- `sdk/src/account.js`: rule data must have the OpenZeppelin `stellar-accounts` ContextRule shape and the rule count
  must be an integer 0–512. Anything else makes the account `unsupported`, so it is never rendered.
- `web/app.js`: the rule id and `valid_until` are escaped; explorer links are only built for well-formed transaction
  hashes and addresses, and link text is escaped.
- `scripts/test-xss-hotfix.mjs`: regression tests (all fail on v0.1.1, pass on v0.1.2).

## What users of v0.1.0 / v0.1.1 should do
Testnet only, no real funds are involved. As a precaution:
1. If you scanned contracts you did not create, treat the demo keys in that browser as possibly exposed.
2. To start fresh, clear the site data for the demo domain in your browser settings, then create a new demo
   account. This removes the demo keys from that browser; old testnet accounts stay on-chain. The release itself
   deletes nothing.
3. Never reuse a demo passkey or demo key for anything else.
Updating does not remove existing demo data, so nobody is locked out.

## Not in this release
Content-Security-Policy and the other browser hardening come with v0.2.0.

## Verify
```bash
node scripts/test-xss-hotfix.mjs
node scripts/test-scanner.mjs
```

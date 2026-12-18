# v0.1.1

**Hybrid PQ Signer: Upgrade security. Keep your account.** Adaptive post-quantum security infrastructure for Stellar smart accounts. Testnet Beta / Developer Preview · unaudited · MIT.

No contract or SDK changes since v0.1.0-hackathon. That release stays unchanged as the historical hackathon release.

## Changes
- **Hosting:**
  - Primary demo: https://hybrid-pq-signer.vercel.app/. GitHub Pages remains as a fallback.
  - The site is a static build (`scripts/build-site.mjs`, `vercel.json`) that publishes only the web app and `sdk/src`, with security headers.
- **Positioning:**
  - Presented as an independent open-source product, labelled Testnet Beta.
  - Implemented use cases are listed separately from future ones.
  - The app notes that passkeys belong to the site that created them.
- **Web fix:** the upgrade and demo panels now refresh right after the passkey is created.
- **Real-device evidence:** On 2026-12-18 a real macOS Touch ID passkey completed the full in-place upgrade on the production domain: add, test, protect and tighten, then the three payment scenarios. Every hash was read back from Horizon ([EVIDENCE §1.1](https://github.com/kivancbeser/hybrid-pq-signer/blob/main/docs/EVIDENCE.md)).
- **Docs:** README, Getting Started, Integration guide (hosting and passkey origins), SECURITY (real-device verification, signature expiry note).

## Media
- `demo-90s.mp4` (≈90 s), `teaser-30s.mp4` (≈30 s) and `thumbnail.png`.
- App footage was recorded on https://hybrid-pq-signer.vercel.app with Chrome's virtual authenticator, a software passkey; this is disclosed on screen. It is not Touch ID footage.
- Sped-up parts are labelled TIME-LAPSE.
- The real Touch ID run is documented separately in EVIDENCE §1.1.

## Known limitations
- Testnet only, unaudited.
- In the demo, the ML-DSA key is kept in browser storage.
- Payments under the allowance are passkey-only, so they are not post-quantum protected.
- Single oracle (Reflector). Only OpenZeppelin `stellar-accounts` 0.8 has been tested.
- Signed authorization entries expire after about 100 ledgers, so Touch ID must be confirmed promptly.

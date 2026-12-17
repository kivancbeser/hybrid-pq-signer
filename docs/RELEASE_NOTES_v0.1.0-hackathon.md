# v0.1.0-hackathon

**Hybrid PQ Signer: adaptive security for existing Stellar smart accounts.** Stellar testnet only · unaudited · MIT.

## What's in it
- **Scan:** `inspectAccount` reads an OpenZeppelin `stellar-accounts` 0.8 smart account's context rules on-chain and reports every path where a classical key can act alone. Unknown setups are reported as unsupported, never as secure.
- **Upgrade in place:** `planUpgrade` follows Stellar's add → test → protect → tighten order. It resumes after an interruption and refuses configurations it cannot reason about. The address and balance stay the same.
- **Protect:** `usd-tier-policy`, an OpenZeppelin `Policy`:
  - passkey-only payments draw on a rolling-24-hour cumulative USD allowance, priced by Reflector;
  - stale, future-dated and non-positive prices are refused;
  - above the allowance, and for every admin or upgrade action, passkey + ML-DSA is required.
- **ML-DSA verifier:** Manatee Wallet's verifier, used unchanged (MIT).
- **SDK:** JavaScript with TypeScript declarations, a runnable example and a typed consumer example.
- **Live demo (testnet):** https://kivancbeser.github.io/hybrid-pq-signer/

## Verified
- **Local:**
  - verifier 6/6 and policy 18/18 (`cargo test --locked`);
  - scanner 19/19;
  - TypeScript typecheck clean.
- **Testnet:**
  - SDK upgrade + payments 16/16;
  - bypass, concurrency and nested-call tests 10/10;
  - end-to-end 18/18;
  - upgrade-existing 23/23.
- **CI:** cargo, scanner, typecheck, vendor reproducibility and `npm audit`. An optional testnet job (Friendbot only, no secrets) is green.
- **Evidence:** all transaction hashes and contract IDs are in [docs/EVIDENCE.md](EVIDENCE.md).

## Known limitations
- Testnet only, unaudited, no formal verification.
- In the demo, the ML-DSA key lives in browser storage. A real wallet needs separate-device custody and a recovery path.
- Payments under the allowance are passkey-only, so they are not post-quantum protected by design.
- Single oracle (Reflector). Only OZ 0.8 has been tested.
- The real Touch ID run is documented separately from software-authenticator runs.

## Media
Attached to the GitHub release: `demo-90s.mp4` (≈92 s), `teaser-30s.mp4` (≈31 s), `thumbnail.png`. App footage was recorded on the live testnet demo with Chrome's virtual authenticator (a software passkey, disclosed on screen), not Touch ID. Sped-up parts are labelled TIME-LAPSE.

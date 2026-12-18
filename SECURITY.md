# Security

**Status: Testnet Beta / Developer Preview. Testnet only. Not audited. Do not use with real funds.**

## Reporting a vulnerability

Please open a private report through GitHub's "Report a vulnerability" (Security tab) on this repository. Do not open a public issue for security problems. This is a personal open-source project: there is no bug bounty and no response-time guarantee.

## What the contracts enforce

- Rule 0 (`Default`) has no policy, so OpenZeppelin requires **every** signer: passkey **and** ML-DSA-44. It covers everything, including signer, rule and policy changes and code upgrades.
- The everyday rule lets the passkey alone call `transfer(from = account, to, amount)` on one configured token, and nothing else (`approve`, `burn`, other functions and other contracts are refused).
- The USD tier policy prices each transfer with Reflector (`amount × price`, rounded up) and keeps a **rolling 24-hour** total per account; a transfer that would exceed the allowance is refused. Splitting a payment does not help, because the total is cumulative.
- The policy refuses missing, zero/negative, future and stale prices (`max_price_age`, 1–3600 s), and checks token and oracle decimals at install.
- Replay is prevented by Soroban authorization nonces. Clients sign with an expiration of current ledger + 100 (about 8 minutes).

## What is *not* protected

- **Payments within the allowance are authorized by the passkey alone and are not post-quantum protected.** This is the design trade-off, chosen per account by its allowance.
- **Oracle trust.** A wrong low price from Reflector raises the effective allowance. A second cap in native token units and a price band exist in the v0.2.0 dual-limit policy, which is unit-tested but **not deployed**.
- **Token approvals (confirmed on testnet, v0.1.2 review).** An allowance granted with `approve` before the upgrade survives it: the spender's `transfer_from` is authorized by the spender, so neither ML-DSA nor the USD allowance applies. The scanner now searches recent `approve` events (partial: RPC history only) and reports `review` while an allowance is active; revoking needs passkey + ML-DSA and is never done automatically. See [docs/SECURITY_REVIEW_v0.1.2.md](docs/SECURITY_REVIEW_v0.1.2.md).
- **Other rules.** The policy only covers the rule it is installed on. Any other rule that lets a classical key act alone is a way around the protection. The scanner (`sdk/src/scanner.js`) reports such rules, but it is a heuristic tool for OZ `stellar-accounts` 0.8 accounts: it checks that the account, verifier, policy and oracle code match reviewed Wasm hashes and validates the policy configuration, but it does not audit that code; unknown or changed contracts are reported for review instead of trusted.
- **History cap.** At most 64 passkey-only spends per rolling 24 h are stored; when full, passkey-only payments are refused until entries expire (a liveness limit, not a bypass). Uninstalling the policy (needs both signatures) clears the history.

## Upgrading existing accounts

The SDK and web demo follow Stellar's *Adding ML-DSA to an Existing Account*: **add** a new non-expiring `Default` rule with passkey + ML-DSA (nothing removed), **test** it on-chain (and check that a corrupted signature and a different ML-DSA key are refused), add the allowance rule, and only then **tighten** by removing the old passkey-only admin rule(s). Until the last step the account remains exactly as exposed as before, and the scanner keeps reporting it as unprotected. `planUpgrade` refuses admin rules it does not understand (threshold or other policies, delegated or unknown signers): with a policy, OpenZeppelin lets the policy decide which signers suffice, so a threshold below the number of signers can make ML-DSA optional — demonstrated on testnet in `docs/EVIDENCE.md` §3.

The earlier `scripts/upgrade-existing-testnet.mjs` adds ML-DSA directly to the existing rule (`add_signer`), which makes an untested key mandatory at once. It is kept as evidence for failure-path behaviour, not as the recommended flow.

## Verified on a real device
On 2026-12-18 a real macOS Touch ID passkey, created on the production domain, completed the in-place upgrade (add → test → protect → tighten) and the payment scenarios on testnet. See [EVIDENCE §1.1](docs/EVIDENCE.md). This shows that the flow works end to end with a platform authenticator. It is not an audit.

Signed authorization entries expire after about 100 ledgers (roughly 8 minutes). If a Touch ID prompt is confirmed later than that, the contracts reject the transaction in simulation with `Error(Auth, InvalidInput)`. Nothing is submitted and no fee is charged; run the step again.

## Concurrency and nested calls

- Two passkey-only payments prepared against the same allowance state and submitted together: one succeeds, the other fails on-chain; the budget is never exceeded (`sdk/test/security-testnet.mjs`).
- A payment made inside another contract still reaches the account as a `transfer` context, so the policy prices and caps it (#5110 above the remaining allowance). If the account must also authorize the outer call, that context matches no passkey-only rule (#3002) unless ML-DSA signs too (`sdk/test/nested-testnet.mjs`, fixture `contracts/test-forwarder`).
- The SDK refuses to sign anything but the exact requested invocation with no sub-invocations; dApp flows that need nested authorization are therefore not supported by the SDK yet.

## Supported configurations

- Tested: OpenZeppelin `stellar-accounts` 0.8.0 multisig account (Wasm `223a4d56…`), XLM via its Stellar Asset Contract, Reflector `Other("XLM")`, OZ WebAuthn verifier, ML-DSA-44 via the Manatee verifier.
- Scanned but untested: other accounts exposing the OZ rule interface (`interface-match`). Stellar's guide notes OZ versions before 0.8.0 sign a different digest.
- Unsupported: other contract accounts, classic `G…` accounts, admin rules with policies, delegated or unknown signers (manual review).

## Key custody and lockout

- In the web demo, the ML-DSA-44 key and a throwaway fee-payer key are stored in the browser's `localStorage`. This is **demo-only custody**. A production wallet needs the ML-DSA key in independent, backed-up storage.
- After **tighten**, every admin action needs the registered ML-DSA key. **If it is lost, the account can no longer be administered**; only passkey payments within the allowance remain. Back the key up before tightening. Keys can be rotated while still held (tested in `scripts/upgrade-existing-testnet.mjs`). The planner only tightens when a non-expiring `Default` rule containing ML-DSA exists, so the account never loses its last admin rule.
- The Node test scripts keep their test keys in the macOS Keychain (`security` CLI, account `hybrid-pq-signer`) and sign deployer transactions through the `stellar` CLI's secure store. No key is stored in this repository.

## Review so far

**v0.1.2 review (2026-12-18, AI-assisted external source review, verified by the maintainer, not an audit):** nine findings on scanner trust, token approvals and upgrade safety; all addressed on branch `dev/v0.1.2-hardening`. Details and testnet evidence: [docs/SECURITY_REVIEW_v0.1.2.md](docs/SECURITY_REVIEW_v0.1.2.md).


An internal AI-assisted security review (not an independent audit) found no critical or high issues. Fixed: token-decimals check at install, invocation check before signing, Keychain writes via stdin, error-code handling. Open: oracle trust (above), dust spends filling the 64-entry history, history reset on uninstall, and missing tests (Rust integration with the real account, multicall, muxed recipients, `valid_until` expiry, archival). See `docs/STATUS.md`.

## Dependencies

All versions are pinned (`Cargo.toml` `=` versions, `scripts/package-lock.json`). npm packages were installed with `--ignore-scripts`; `npm audit` reported 0 vulnerabilities on 2026-12-17.

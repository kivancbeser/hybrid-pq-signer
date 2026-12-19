# Key management design (v0.3.0, design only, nothing implemented)

The account has three kinds of key, each with a different custody need:

- **passkey**: the everyday key, on the owner's device;
- **ML-DSA-44**: the post-quantum admin factor;
- **agent keys**: delegated, with limited power.

Today the demo keeps the ML-DSA key in browser storage. That is a demo, not real custody.

Guiding rule: **no recovery path may authorize admin actions with fewer factors than the hybrid rule**, unless the
owner has chosen that path explicitly and documented trade-offs, and the scanner reports it.

## 0. Development and production are different

| | This repository today (development only) | Required before production |
|---|---|---|
| Passkey | Device passkey, or a software key in the demo | Device passkey with user verification, and a second registered passkey |
| ML-DSA key | Browser storage | A separate device or a managed key service; never in a web page's storage |
| Agent key | Session storage; optionally 2 of 3 `mpcium` nodes on one computer | A key service or MPC nodes on separate machines with separate administrators |
| x402 facilitator and shop keys | In memory | A managed key with rate limits and monitoring |

**Provider interface (exists in the SDK).** An agent signer is `{ publicKey, sign(digest), label }`; an owner signer is `{ verifier, keyData, sign(digest), kind }`.
A provider gets a 32-byte digest and returns a signature. It must show or log what it signs, use a maintained cryptographic implementation, never export the
key, and fail closed. Our side checks that the call is exactly the requested one before asking for a signature.

**Who is responsible.** Operator: key service, backups, rotation, monitoring, access lists. Owner: approvals, keeping both factors apart, the emergency stop.
Contract: limits and expiry. The operator cannot raise a limit without the owner's two keys.

**Key services.** Which cloud key service or HSM offers ML-DSA-44 in the form Stellar's verifier accepts has not been tested here. Check the provider's current
documentation, then test with a throwaway key before choosing one.

**Enrollment:** create the key in its final home → register it in a new rule → prove it with a real transaction and a refused corrupted signature → remove the old path.

## 1. Separate-device ML-DSA custody

| Option | How | Pros | Cons | Status |
|---|---|---|---|---|
| A. Second device (phone app or CLI) | The ML-DSA seed lives on a second device. The web app sends the auth digest (32 bytes) by QR code or deep link; the device signs and returns 2,420 bytes. The digest binds the account, nonce, expiry and rule ids, so a signature cannot be reused | True two-device admin; no new on-chain code | 2.4 KB signature over QR needs animated QR or a relay | Proposed |
| B. Hardware or secure element | Needs ML-DSA in firmware | Strongest | No mainstream hardware wallet with ML-DSA was verified | Research |
| C. Encrypted seed backup + passphrase | Seed encrypted with Argon2id and a user passphrase, stored offline | Simple | Single-device signing at use time | Proposed as backup only |
| D. OS keychain (macOS Keychain / Windows DPAPI) for a desktop signer | Seed never in browser storage | Better than localStorage | Same device as the passkey (one device compromise) | Proposed (the rolling-window test already stores test keys this way) |

The digest the second device signs must be shown to the user decoded: contract, function, amounts, rule. A blind
signature defeats the point.

## 2. Key rotation

| Key | Rotation (all under the hybrid rule) | Notes |
|---|---|---|
| ML-DSA | `add_signer(admin_rule, new_mldsa)`, then test the new key, then `remove_signer(admin_rule, old_id)` | The same add → test → tighten pattern as the upgrade. Never remove the old key before the new one has authorized a real transaction |
| Passkey | Same, on the admin rule and on every everyday or emergency rule that lists it | The scanner must show that no rule still lists the old passkey |
| Agent key | Add a new agent rule, then remove the old rule | The pool keeps the history, so no reset |

## 3. Backup and recovery

| Scenario | Recovery | Bypass risk |
|---|---|---|
| Lost passkey, ML-DSA available | Not enough: the admin rule needs both. Needs either a pre-registered **second passkey** on the admin rule as an alternative rule (passkey2 + ML-DSA), or option 4 below | A second admin rule (passkey2 + ML-DSA) has the same strength as the first: **no downgrade** |
| Lost ML-DSA, passkey available | Restore the ML-DSA seed from backup (1C). Without a backup: option 4 | Never add a "passkey alone can reset ML-DSA" rule: that is a classical bypass |
| Lost device (both) | Seed backup + new passkey through a pre-registered recovery rule | See 4 |
| Agent key leaked | Passkey-only emergency rule: `suspend`, then `revoke` (tighten-only, on-chain) | None: it cannot loosen anything |

## 4. Social / time-locked recovery (high risk: design and trade-offs first)

OZ has a `social_recovery` policy on main and v0.9.0-rc.1, not in 0.8.0 and unaudited. A post-quantum-consistent
variant would require:

- guardians that are themselves hybrid (classical + ML-DSA) signers, or a threshold of post-quantum keys;
- a **time lock** (e.g. 7 days) during which the owner's passkey alone can cancel, which is tighten-only;
- a public on-chain event, so the scanner and console can warn: "recovery pending, executes at …".

Trade-off: any recovery path is an additional way to take over the account. If guardians are classical-only, the
account is **not** post-quantum protected against a quantum attacker who can forge guardian signatures. The scanner
must report such a rule as "review", never "protected". **Not to be implemented before a specialist review.**

## 5. Emergency delegation revocation

Already prototyped (on-chain, local tests):

- `suspend(account)` stops every agent at once;
- `revoke(account, rule)` stops one agent permanently;
- both are callable with the passkey alone through the emergency rule (fn-guard).

`resume` and new agent rules need passkey + ML-DSA. Off-chain addition (proposed): a "panic" button in the console
that builds the suspend transaction for the passkey and shows exactly what it does.

## Decisions needed from the owner

1. Second device form factor for ML-DSA (phone PWA vs CLI).
2. Whether a second admin rule (passkey2 + ML-DSA) is acceptable as the recovery path for a lost passkey.
3. Whether to research guardian recovery at all, given the post-quantum trade-off.

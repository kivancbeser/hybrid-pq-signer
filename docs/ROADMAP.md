# Long-term security roadmap (design only, nothing here is implemented)

Status: designs written on 2026-12-18. Nothing on this page is built. Effort figures are rough
estimates for one developer with AI assistance, plus external review time. They are not
commitments.

Rule for every item: **no classical-only recovery or bypass** may be added to an account whose
admin needs ML-DSA. Anything that can change signers or rules must itself require a post-quantum
signature, or a delay that a post-quantum signer can veto.

## Priority order

Security work comes first.

1. Full approval history (indexer)
2. Separate-device ML-DSA custody
3. Key rotation and recovery
4. Multiple-oracle validation
5. Independent audit, then mainnet readiness
6. AI agent policies
7. Treasury / DAO
8. Escrow-aware authorization

### 0. Full approval history (follows from finding F1)

- **Architecture:** an indexer (self-hosted, or a public one with a documented trust model) keeps
  every `approve` event per account. The scanner queries it and reports `assessed: 'complete'` only
  with a full history since the account was deployed.
- **Trade-offs:** adds an off-chain dependency that must not be trusted blindly. Its result can be
  verified spot by spot with live `allowance` reads.
- **Effort:** about 1–2 weeks.
- **Value:** closes the largest gap found in the v0.1.2 review.

## 1. Separate-device ML-DSA key custody

- **Architecture:**
  - The ML-DSA key lives on a second device, either a phone app or a hardware-backed signer.
  - The wallet sends the 32-byte authorization digest and a human-readable summary of the
    invocation. The second device shows the summary, signs and returns `pk || sig`.
  - The transport is a QR code or a relayed, end-to-end encrypted channel; the relay never sees
    keys.
- **Trade-offs:**
  - It is a real second factor, but UX cost rises for every large payment and admin action.
  - Phones have no ML-DSA in secure hardware today, so the key is software-protected, wrapped by a
    hardware key.
- **Effort:** about 4–6 weeks for a prototype; security review of the transport.
- **Ecosystem value:** high. It is the missing piece to make "two factors" mean two devices.

## 2. Secure key rotation and recovery

- **Rotation:**
  1. Add a new hybrid rule with the new ML-DSA key (signed by the current passkey + ML-DSA).
  2. Test it.
  3. Remove the old rule.

  This is the same add → test → tighten machinery, already implemented for the first upgrade.
- **Recovery (design):** a timelocked recovery rule.
  - The proposal itself must be post-quantum signed. Options: a guardian ML-DSA key, or a threshold
    of guardian ML-DSA keys.
  - The recovery can only execute after a delay, e.g. 7 days.
  - During the delay, the current hybrid rule can cancel it.
  - No passkey-only or classical guardian path may change rules.
- **Trade-offs:** guardians add social and operational risk, and a delay slows legitimate recovery.
  It needs an OZ-compatible timelock policy (to be designed and reviewed).
- **Effort:** about 3–5 weeks plus review.
- **Ecosystem value:** high. Without it, losing the ML-DSA key locks the account's admin functions.

## 3. Multiple-oracle validation

- **Architecture:** the policy reads two or more independent feeds (e.g. Reflector CEX/DEX plus a
  second provider). It uses the lower price when the feeds agree within a tolerance, and refuses the
  classical path when they disagree beyond it.
- **Trade-offs:**
  - More CPU and fees per payment.
  - Availability falls if any one feed is down. That is fail-closed, so only the classical path is
    affected.
- **Effort:** about 2–3 weeks.
- **Ecosystem value:** medium to high. v2's unit cap and band already reduce single-oracle risk.

## 4. AI agent spending policies

- **Architecture:** an agent gets its own classical or delegated signer on a dedicated rule with the
  dual-limit policy, an allow-list of recipients or contracts, and an expiry (`valid_until`).
  Anything outside needs the owner's passkey + ML-DSA.
- **Trade-offs:** an agent key is hot by definition, so limits must stay small. Agent tooling
  already has many spending-limit projects (see [PRIOR_ART.md](PRIOR_ART.md)). Our increment would be
  the post-quantum owner path and the scanner.
- **Effort:** about 2–3 weeks.
- **Ecosystem value:** medium. It is a crowded space.
- **Full design with prior-art comparison (OZ, Stellar x402, Coinbase Spend Permissions, ERC-7715/7710):**
  [AGENT_SPENDING_DESIGN.md](AGENT_SPENDING_DESIGN.md). Key additions: agent spends count against the account's
  shared USD budget, `approve` is refused for agents, recipient allow-list, expiry by `valid_until`.

## 5. Treasury and DAO integrations

- **Architecture:** an m-of-n hybrid rule where each member signs with passkey + ML-DSA, plus a
  small operations allowance.
- **Trade-offs:** threshold policies interact with "all signers required" semantics. The scanner
  must learn to verify that every k-subset still needs ML-DSA.
- **Effort:** about 3–4 weeks.
- **Ecosystem value:** medium. It needs a pilot user to set requirements.

## 6. Escrow-aware authorization (e.g. Trustless Work)

- **Architecture:** an allow-listed escrow contract and its functions on a separate rule, so
  releases to known escrows can use the everyday path within limits, while funding new escrows needs
  ML-DSA.
- **Trade-offs:** it depends on the escrow contract's own security and upgrade policy, which must be
  pinned by Wasm hash.
- **Effort:** about 2–3 weeks after a design review with that project.
- **Ecosystem value:** depends on adoption. Not started, and no contact made.

## 7. Independent security audit and mainnet readiness

Prerequisites:
- items 0–2 done;
- a frozen contract version;
- a threat model and invariants written down;
- fuzzing of the policy (amount, price and time boundaries);
- a reproducible build and published Wasm hashes;
- an incident and upgrade policy.

After that comes an independent audit by a qualified firm, a funded and scheduled engagement.

**Mainnet only after** the audit's findings are fixed and re-reviewed. Even then: small limits, an
opt-in beta, and clear "unaudited code" labels for any component not covered.

- **Effort:** months, including the audit lead time.
- **Ecosystem value:** required before anyone should hold real value with it.

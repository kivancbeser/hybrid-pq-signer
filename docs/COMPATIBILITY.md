# Compatibility, threat model and integration guide

Applies to SDK branch `dev/v0.1.2-hardening`. Testnet only, unaudited.

Each item is marked as **implemented**, **designed (not deployed)** or **planned**.

## Compatibility matrix

### Accounts

| Account | Scan | Upgrade in place | Status |
|---|---|---|---|
| OZ `stellar-accounts` 0.8.0 multisig example, Wasm `223a4d56…` | full; can be reported `protected` | yes (add → test → protect → tighten) | implemented, tested on testnet |
| Other OZ-compatible Wasm (answers `get_context_rules_count` / `get_context_rule`) | rules are read; best result is `review` | refused unless `allowUntestedAccount: true` | implemented |
| Non-OZ smart accounts (C…) | `unsupported` | no | implemented |
| Classic accounts (G…) | `unsupported` | no (funds must first move to a smart account) | implemented |

### Signers, policies and oracles

| Item | Address / Wasm | Treated as |
|---|---|---|
| ML-DSA verifier (this project, Manatee source) | `CBHSPKS2…6ZZF` / `2617761f…` | post-quantum |
| ML-DSA verifier (Manatee testnet) | `CANJ3PIM…6J43` / `041be009…` | post-quantum |
| OZ WebAuthn verifier | `CCEZKI36…VSP6` / `e63a030d…` | classical |
| Delegated signer (G or C address) | — | classical |
| Any verifier with a different Wasm, or unknown | — | `review` |
| USD tier policy v1 | `CBS5S3WD…ALTU` / `ddba3aee…` | allowance (configuration validated) |
| Dual-limit policy v2 | `CCUHZWDI…ZG32` / `6a93bb99…` (deployed 2026-12-18) | allowance (configuration, band and unit budget validated) |
| v1 and v2 allowance rules on one account | — | `review` (separate budgets: limits add up) |
| TEST-ONLY settable oracle fixture | `CDR6YHSW…3L5F` / `146b0d91…` | never trusted: `review` |
| Any other policy (threshold, weighted, spending-limit…) | — | `review` |
| Reflector testnet feed | `CCYOZJCO…RN63` / `25fc3060…` | the only accepted oracle |

Scan results have two parts: **authorization rules** (`scan.authorization`) and **external token approvals**
(`scan.approvals.coverage`). Overall `protected` needs complete approval coverage, which RPC history cannot give,
so real accounts show at best **`partial`** ("rules protected · approvals not fully checked").

### Assets

| Asset | Token contract | v1 policy | v2 policy |
|---|---|---|---|
| XLM | native SAC `CDLZFC3S…GCYSC` | supported | supported, band 0.01–10 USD; tested on testnet (`docs/v2-testnet-2026-12-18.json`) |
| USDC (Circle testnet issuer `GBBD47IF…FLA5`) | SAC `CBIELTK6…DAMA` | not supported | supported on testnet, band 0.95–1.05 USD; transfers, caps and refusals tested on 2026-12-19 ([19 checks](v030/usdc-dual-limit-testnet.json), see [MULTI_ASSET.md](MULTI_ASSET.md)) |
| Anything else, including other tokens named USDC | — | unsupported | unsupported |

## Threat model

### What the protection covers (implemented)

- **A stolen or forged classical key** (passkey, delegated G key), including a future quantum
  attacker who forges P-256 or Ed25519. With such a key the attacker:
  - can spend at most the remaining allowance (v1: USD; v2: USD and token units) within 24 hours;
  - cannot pay above the allowance;
  - cannot call anything other than `transfer` on the allowance's token;
  - cannot change signers, rules or policies;
  - cannot upgrade the account code.

  All of these need the ML-DSA signature through the hybrid rule.
- **Upgrade mistakes.** The planner refuses to remove the old path until the ML-DSA key has been
  proven on-chain through the exact rule and with the exact keys. It also refuses when another
  unsafe path exists or when the account changed since planning.

### What it does not cover

| Threat | Why | Mitigation |
|---|---|---|
| Payments within the allowance with a stolen classical key | by design they need only the classical signer | keep limits small; v2 adds a unit cap |
| Token approvals granted before or outside the upgrade | `transfer_from` is authorized by the spender, not the account | the scanner searches recent approvals (partial) and offers user-approved revocation; full history needs an indexer (roadmap) |
| Wrong oracle price | the oracle is trusted | v1: none. v2: unit cap and sanity band. Multiple oracles: roadmap |
| Compromised ML-DSA key together with the passkey | both factors lost | rotation and recovery design: [ROADMAP.md](ROADMAP.md) |
| Loss of the ML-DSA key after Tighten | admin actions need it | back it up before Tighten; separate-device custody is on the roadmap |
| Bugs in OZ, the verifiers, the policy or Soroban | not audited | testnet only; independent audit before any mainnet use |
| Demo key storage | the web demo keeps the ML-DSA seed in browser storage | demo only; never use real funds |
| A malicious RPC | the SDK refuses to sign an invocation that differs from the requested call, and simulates after signing | use a trusted RPC; the scanner's reads are only as trustworthy as the RPC |

**On "post-quantum".** Only actions that need the ML-DSA signature are protected against a quantum
attacker. The passkey path is classical. Passkey payments within the allowance are not post-quantum
protected.

## Integration guide for wallet developers

1. **Scan.** Run `inspectAccount(client, account, { token })` and show `scan.status`,
   `scan.issues` and `scan.caveats`. Treat `review` as "not protected". Treat approvals as
   `partial` unless you have your own indexer.
2. **Plan.** `planUpgrade(inspection, { passkey, mldsa, token, policy, params, testEvidence, testRecipient })`
   throws for anything it cannot reason about. Show that message to the user; do not work around it.
3. **Execute one step at a time.**
   - `assertPlanCurrent(client, account, step)`;
   - sign with the signers named in `step.signers`;
   - submit;
   - re-inspect;
   - re-plan.
4. **Test.** After the test transaction, build
   `testEvidence({ account, ruleId, signers: [passkey, mldsa], hash })` and check it with
   `verifyTestEvidence`. Only then pass it to `planUpgrade`, which then offers Tighten.
5. **Approvals.** For each `inspection.approvals.active` entry, offer `revokeApprovalStep(...)`.
   Revoke only after the user confirms it explicitly.
6. **Payments.** Use the allowance rule id with the passkey only. Use the hybrid rule id with passkey
   + ML-DSA above the allowance. `getAllowance` shows what is left.

Runnable examples (testnet, throwaway keys):
- `sdk/examples/scan-only.mjs <C… address>`: read-only, works on any account.
- `sdk/examples/scan-upgrade-protect.mjs`: full upgrade.
- `sdk/examples/consumer.ts`: TypeScript usage.

### Deployment and migration guidance

- **New contracts get new addresses.** The deployed v1 policy is never changed in place. A v2
  deployment gets its own address and is listed in `POLICY_VERSIONS`.
- **Moving an account from v1 to v2 is a manual, admin-authorized change.** Add a v2 allowance rule
  (passkey + ML-DSA), test it, then remove the v1 rule (passkey + ML-DSA). Nothing is migrated
  automatically. While both rules exist, the passkey can use either allowance. Remove the old rule
  promptly; the scanner lists both.
- **Pin and verify.** Record the Wasm hash of every deployed contract and add it to `KNOWN_WASM`.
  The scanner treats changed code as `review`.

## Interoperability (research notes, 2026-12-18; nothing was contacted or modified)

| Project | Possible integration | Feasibility (inferred, not confirmed with maintainers) |
|---|---|---|
| **OpenZeppelin `stellar-accounts`** | The policy implements OZ's `Policy` trait; the scanner reads OZ context rules | **Highest.** No changes on their side; any OZ account can install the policy. A first external proof of concept: a standalone script that scans OZ's own example accounts and installs v1 on a fresh OZ account, which `scan-upgrade-protect.mjs` already does |
| **Manatee Wallet** | Same ML-DSA verifier format (we reuse its verifier); the scanner already recognizes its testnet verifier | High on our side (scanner support exists). A Manatee-side allowance would need their adoption |
| **Nido / Perch** | Different policy framework (ML-DSA-65); the scanner would report its policies as `review` | Medium. It would need their policy's semantics documented before the scanner can trust it |

Proof of concept built (2026-12-18, isolated, nothing external modified):
`sdk/examples/interop-manatee-verifier.mjs` upgrades a fresh OZ account whose hybrid rule uses **Manatee's
deployed testnet ML-DSA verifier** (`CANJ3PIM…`, Wasm `041be009…` matching the reviewed hash) instead of this
project's. add → test (a corrupted signature was refused by Manatee's verifier) → protect (dual-limit v2) →
tighten all landed, and the scanner reports the rules `protected`. Evidence:
`docs/interop-manatee-testnet-2026-12-18.json`. This shows the two projects' ML-DSA signers are
interchangeable at the verifier level; it says nothing about Manatee's wallet UX or their plans.

Next realistic step: scanner support for real OZ-based accounts deployed by other projects, read-only, with no
change to their repositories. It needs a list of public testnet accounts and their Wasm hashes. Any contact or
pull request waits for the maintainer's approval.

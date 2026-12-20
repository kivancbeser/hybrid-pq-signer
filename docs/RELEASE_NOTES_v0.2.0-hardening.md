# v0.2.0 hardening (formerly the unpublished "v0.1.2" release candidate; ships inside v0.2.0)

Testnet only, unaudited. Branch `dev/v0.1.2-hardening`, prepared on 2026-12-18. It will be
published only after the maintainer approves it.

## Security fixes

All nine findings and their evidence are in [SECURITY_REVIEW_v0.1.2.md](SECURITY_REVIEW_v0.1.2.md).

- **Token approvals (confirmed on testnet).** An allowance granted before the upgrade still let the
  spender move tokens afterwards with no ML-DSA and no USD cap. The SDK now:
  - finds recent approvals (`discoverApprovals`; a partial check, honestly labelled);
  - reports the account as `review` while an allowance is active;
  - offers a user-approved revocation that needs passkey + ML-DSA (`revokeApprovalStep`).
- **Scanner trust.** An account is `protected` only when all of the following hold:
  - the account runs tested code;
  - every verifier, policy and oracle matches its reviewed Wasm hash;
  - the USD policy configuration validates (oracle, asset mapping, decimals, price age and
    freshness, limit, installed rules);
  - the rules were read completely and consistently;
  - no active approval was found.

  Otherwise it is `review`. New `caveats` list.
- **Upgrade safety.** `planUpgrade` refuses:
  - incomplete, untested or conflicting configurations;
  - expiring hybrid rules;
  - invalid allowance configurations.

  Tighten needs test evidence bound to the account, the hybrid rule and both keys, verified on-chain.
  Steps carry a configuration fingerprint, and `assertPlanCurrent` re-inspects before each step.

## SDK changes

**Breaking (pre-1.0):**
- `planUpgrade({ tested })` was replaced by `testEvidence`.
- `scan.caveats` was added.
- `compatibility` can be `'unknown'`.

New functions and constants:
- `validatePolicyRule`, `discoverApprovals`, `revokeApprovalStep`, `testEvidence`,
  `verifyTestEvidence`, `assertPlanCurrent`, `configFingerprint`, `wasmHash`
- `KNOWN_WASM`, `KNOWN_ORACLES`, `SUPPORTED_ASSETS`, `POLICY_VERSIONS`, `V2_ASSETS`,
  `dualLimitParams`

Other changes:
- `inspectAccount` accepts `approvals` and `onProgress` options.
- `view()` retries transient RPC errors.
- New example `sdk/examples/scan-only.mjs`.

## Web app

- Shows policy configuration, oracle price and age, and approvals.
- Revoke button with a confirmation dialog.
- Loading states.
- Status wording: protected / limited / review required / not protected.

## Also on the branch (not part of v0.1.2)

- `contracts/dual-limit-policy` v0.2.0: shared USD allowance, per-token unit caps, price band,
  XLM + USDC design. 24 unit tests. **Not deployed.** See [MULTI_ASSET.md](MULTI_ASSET.md).
- [COMPATIBILITY.md](COMPATIBILITY.md): matrix, threat model, integration and migration guidance.
- [ROADMAP.md](ROADMAP.md): designs only.

## Tests

| Suite | Result |
|---|---|
| Rust: verifier / v1 policy / v2 policy | 6 / 18 / 24 |
| Scanner unit tests | 35 |
| Planner unit tests | 21 |
| TypeScript typecheck | clean |
| Testnet: SDK example | 16/16 |
| Testnet: approvals reproduction | 12/12 |

## Unchanged

- Deployed contracts.
- The v0.1.0-hackathon and v0.1.1 releases.
- `main` and the public deployment, until approved.

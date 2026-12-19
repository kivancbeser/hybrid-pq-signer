# Package for an independent security review

**Status: not audited.** Earlier reviews were done with AI tools ([REVIEW_v0.3.0.md](REVIEW_v0.3.0.md)). This page collects what a professional reviewer needs.

## Scope
| Component | Where | Version | In scope |
|---|---|---|---|
| agent-policy | `contracts/agent-policy` | v7, testnet `CD775F3B…OPML`, Wasm `18965535…132a` | Yes, first |
| agent-brake | `contracts/agent-brake` | testnet `CC772AEV…OM4Y`, Wasm `1c720bbd…82fb` | Yes |
| ML-DSA verifier | `contracts/ml-dsa-verifier` | testnet `CBHSPKS2…6ZZF` | Yes |
| USD allowance v1 / v2 | `contracts/usd-tier-policy`, `contracts/dual-limit-policy` | testnet `CBS5S3WD…ALTU` / `CCUHZWDI…ZG32` | Yes |
| SDK (signing, planner, scanner) | `sdk/src` | see `version.json` | Yes |
| MCP server | `sdk/mcp` | same | Yes, small |
| x402 shop and facilitator | `x402` | official `@x402` 2.34.0, unmodified | Integration only |
| Fystack adapters | `integrations/` | sandbox / local | Integration only |
| Web app | `web` | same | Yes: key storage, output escaping, CSP |
| fn-guard-policy, agent-verifier | `contracts/` | research, not used by the app | No |

Exact dependency versions: `Cargo.lock` and `package-lock.json` in each folder. Full addresses and hashes: [deployment record](../../deployments/testnet-v030-exp.json).

## Trust assumptions
| We trust | For | If it fails |
|---|---|---|
| OpenZeppelin `stellar-accounts` 0.8.0 | Rule matching and signer checks | Account security fails |
| Stellar's ML-DSA host function (CAP-0087) | Post-quantum signatures | Admin protection falls back to the passkey |
| Reflector | XLM price inside a fixed range | Wrong USD limits, still bounded by limits in XLM units |
| The owner | Not adding an agent's key to another rule | That agent can avoid its limits ([details](REVIEWER_QUICKSTART.md)) |
| RPC server | Correct reads for the scanner and simulations | Wrong display or refused payments. Contracts still decide |
| Not trusted | AI model, shops, invoices, payment headers, the MCP client | Bounded by `agent-policy` |

Who may do what: [AUTHORIZATION_MATRIX.md](AUTHORIZATION_MATRIX.md). Threats and the test for each: [AGENT_MODULE.md](AGENT_MODULE.md).

## Administration and upgrades
- The policy contracts have **no administrator and no upgrade function**. A new version is a new address.
- Moving an account to a new version is an owner action with both keys: add the new rule, test it, then remove the old one.
- Replacing an agent: remove the whole rule, then add a new one (`planAgentReplace`). The shared budget keeps its history.

## Emergency procedure
1. Suspend all agents with the passkey alone (`planEmergencyCall`, or **Suspend all agents** in the app).
2. Revoke the affected agent. This is final for that rule.
3. Scan the account for other rules, reused keys and token approvals.
4. Resume only after the cause is clear. This needs both keys.

## Keys
Creation, rotation, recovery and what is missing for production: [KEY_MANAGEMENT.md](KEY_MANAGEMENT.md).

## Reproducing the checks
`node scripts/verify.mjs --clean` tests a commit from a fresh clone. Comparing the Wasm with the deployed hashes also needs `stellar contract build` (stellar-cli 30.0.1).

## Questions we want answered first
1. Can any order of removing, re-adding or replacing agents lower the recorded spending of the shared budget?
2. Can an agent signature be accepted under another rule, account or network?
3. Is the 24-hour window correct at its edges, and when storage entries expire or are restored?
4. Can the emergency rule be used for anything except stopping agents?
5. Can a nested contract call move tokens without `agent-policy` seeing it?
6. Does the scanner ever report "protected" for an account that a classical key can still empty?

## Known open points
- Storage rent dominates agent payment fees ([BENCHMARKS.md](BENCHMARKS.md)). A cheaper design changes the accounting and needs its own review.
- If an admin adds an agent's key to another rule, no contract of ours can stop it.
- A spend included between the final check and a limit change of the **v2 everyday allowance** can be missed (see [STATUS](STATUS_v0.3.0.md)). The agent budget does not have this gap.

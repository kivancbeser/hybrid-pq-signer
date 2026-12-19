# Reviewer guide: Hybrid PQ Signer (v0.3.0 experimental workspace)

Open-source adaptive authorization for Stellar smart accounts: passkey + ML-DSA (post-quantum) hybrid admin,
capped passkey-only allowances, and an experimental module for delegated AI-agent payments.
**Testnet only. Not audited.** The reviews listed below were done by AI agents, not by an independent party.

## One command

```
node scripts/verify.mjs            # local: contract tests, SDK tests, typecheck, pins, evidence consistency
node scripts/verify.mjs --testnet-read    # + read-only check of every recorded testnet tx hash
```
It writes `verify-result.json` (machine-readable: pass / fail / skipped / pending per check). Testnet writes are
never run by default (`--testnet-write` needs `E2E_TESTNET_WRITE=1`).

## What is original and what is reused

| Part | Origin |
|---|---|
| Smart account, context rules, policy/verifier interfaces, WebAuthn verifier | OpenZeppelin `stellar-accounts` 0.8.0 (unmodified, pinned) |
| ML-DSA-44 verifier contract | Manatee Wallet's source, unchanged (MIT; see THIRD_PARTY_NOTICES), calling Stellar's CAP-0087 host functions |
| `usd-tier-policy` (v1), `dual-limit-policy` (v2) | this project |
| `agent-policy` v7 (policy **and** agent-key verifier), `agent-brake`; `fn-guard-policy` (superseded, unsupported) | this project, v0.3 experimental |
| SDK scanner / upgrade planner / approval index / agent helpers, MCP server, web app and console | this project |
| Price oracle | Reflector (testnet), read-only |

No custom cryptographic primitive: Ed25519, P-256/WebAuthn and ML-DSA-44 only.

## Entry points
- Contracts: `contracts/agent-policy/src/lib.rs` (`enforce`, `install`, `require_bound_signers`, `impl Verifier`),
  `contracts/agent-brake/src/lib.rs`, `contracts/dual-limit-policy/src/lib.rs`.
- SDK: `sdk/src/scanner.js` (classification), `sdk/src/account.js` (`inspectAccount`, planner, spend guard),
  `sdk/src/agent.js` (delegation, emergency, simulator), `sdk/src/approval-index.js`.
- MCP (read-only, no keys): `sdk/mcp/server.mjs`, docs `docs/v030/MCP.md`.
- Testnet E2E: `scripts/e2e-agent-testnet.mjs` → `docs/v030/e2e-agent-testnet-*.json`.

## Invariants the agent module claims (and where they are tested)
1. An agent key is valid only for the one (account, rule) it is bound to, and only while agent-policy is installed
   on that rule and not revoked (`n1_*`, `bound_agent_key_*`, `n5_*`, `n6_*`).
2. Agent rules can only make plain `transfer` calls of allowed tokens to allowed recipients within per-tx, daily,
   and shared-pool limits (unit tests + testnet #5224, #5212, #5205, #5214, failed-on-chain pool race).
3. The emergency rule (passkey only) can suspend all agents or revoke one; it cannot resume, raise limits, move funds,
   or change signers (testnet #5304, #3002, #3007, #3016).
4. Resume, delegation and limit changes need passkey + ML-DSA (hybrid admin rule).
5. The scanner never reports "protected" when anything is unreadable, unknown, inconsistent or partially covered.

## Known limitations (not hidden)
See `docs/v030/REVIEW_v0.3.0.md` (all findings and status). Notably:
- **Administrator mistake the contract cannot prevent:** an admin (passkey + ML-DSA) who adds an agent's public key under
  another verifier, or as a G-address signer, gives that key a rule without agent limits. The scanner flags it.
- N4 (payment history can be filled with dust: availability, bounded at 16 payments per agent).
- B-F5 (github.io is a shared origin; new demo keys are refused there).
- Passkeys in automated runs are **software P-256 WebAuthn assertions**, not Touch ID.
- Agent USD limits depend on the Reflector oracle (staleness and a price band are enforced).

## Supported vs experimental
- Supported (v0.2 scope, testnet): scanner, hybrid admin, v1/v2 allowance policies, upgrade planner.
- Experimental (v0.3): agent-policy v7, agent-brake, emergency rule, MCP server, console, playground, x402 client and merchant, MPC agent keys, Fystack Cloud adapter (mock-tested only).

# v0.3.0 implementation plan: restricted spending for AI agents

Status: **plan only.** No v0.3.0 contract is written until v0.2.0 passes its release gates: the USDC transfer
checks, the rolling-window check, the maintainer's approval and an independent review. Builds on
[AGENT_SPENDING_DESIGN.md](AGENT_SPENDING_DESIGN.md). Prior art was re-checked on 2026-12-18 by a read-only
research agent. "C" = confirmed in the cited source; "I" = inferred, or seen only in a search snippet.

## 1. What exists already (reuse first)

| Need | Existing | Reuse decision |
|---|---|---|
| Delegated key in a narrow scope | OZ `stellar-accounts` context rule: `CallContract(token)` + an extra signer + policies (C, MIT) | **Reuse as is.** The agent is one more signer in one more rule |
| Expiry | OZ `valid_until` on context rules, plus `update_context_rule_valid_until` (C) | **Reuse.** The planner requires it on agent rules |
| Revocation | OZ `remove_context_rule` / `remove_signer` (C) | **Reuse.** Both are admin actions, so passkey + ML-DSA |
| Rolling spend limit | OZ `spending_limit` (per token, native units, ledger window) (C); this project's v2 dual limit (shared USD + per-token units) | **Reuse v2**, so the agent and the human's everyday rule share the USD budget |
| Per-transaction cap | Agent Card "Tx Max" policy (C; hackathon code, unreviewed) | Pattern only. Implement inside the new policy |
| Recipient allow-list | No OZ policy (C). REAPP / MandateRegistry (SCF #43, "merchant restrictions", I) and Stellar AI Agent Kit ("destination restrictions", I) list it, but delivery is not verified | **Inspect both repos** (license, code) before writing one; build only if neither is a sound account policy |
| Step-up above a threshold | OZ thresholds are N-of-M, with no amount-based escalation, and rules are not auto-discovered (C) | Off-chain flow: the agent fails, a human signs through the hybrid rule. **Not an on-chain guarantee** |
| Post-quantum human authorization | Not found elsewhere ("not found", not "unique") | This project's hybrid admin rule |
| x402 / MPP | Pay through smart-account auth entries; OZ policies are pointed to for limits (C/I) | Compatible: no change needed |

## 2. Scope of v0.3.0

1. **Agent policy contract** (`contracts/agent-policy`), installed on an agent rule next to the v2 policy:
   - **recipient allow-list** (max 16 addresses) for `transfer(from, to, amount)`: `to` must be listed;
   - **per-transaction cap** in token units;
   - **function allow-list**: `transfer` only, with `from` == account. Anything else, including `approve`, is
     refused (lesson of F1: no pull allowances);
   - **refuses its own reconfiguration**: install, uninstall and changes need the account's admin (hybrid) rule.
     The agent rule's scope `CallContract(token)` never covers the account itself.
2. **Agent rule shape**: `CallContract(token)`, signers `[agentKey]`, policies `[v2 dual limit, agent policy]`,
   and a **mandatory `valid_until`** (planner refuses an agent rule without expiry; default 7 days, max 30).
3. **SDK** (`planAgentGrant`, `planAgentRevoke`, `planAgentRenew`):
   - attenuation only: the agent's limits are always ≤ the human everyday limits, and recipients must be a
     subset of an explicit list;
   - every grant, renewal and revocation is an admin step (passkey + ML-DSA) with `assertPlanCurrent`;
   - scanner: agent rules get their own level (`agent-limited`) with exposure =
     min(per-tx cap × …, unit cap, shared USD), listed recipients and expiry; no expiry = `review`.
4. **Human step-up** (SDK/UX): when the agent's payment would exceed its caps, it returns
   `needs-human-authorization` with a prepared invocation, and the human signs through the hybrid rule. Documented
   as off-chain.
5. **Fast kill switch (research item)**: a passkey-only rule allowed **only** to remove agent rules would be
   faster than an ML-DSA admin action. It needs a policy that inspects the `remove_context_rule` argument.
   Ship it only if it can be proven never to touch non-agent rules; otherwise revoke = admin action.
6. **Web**: an "Agents" card with grant (limits, recipients, expiry), live exposure, revoke, and the step-up preview.

Out of scope: pull-based spend permissions, sub-agent delegation chains, mainnet.

## 3. Threats → controls (on-chain vs off-chain)

| Threat | Control | Where |
|---|---|---|
| Agent key stolen | per-tx cap, unit cap, shared USD budget, allow-listed recipients, expiry | **on-chain** |
| Agent widens its rights | rule changes need the hybrid admin rule | **on-chain** (OZ + ML-DSA) |
| Agent uses `approve` / other functions | function allow-list in the agent policy | **on-chain** |
| Agent drains through many small payments | rolling unit and USD budgets (64-entry history) | **on-chain** |
| Forgotten grant | mandatory expiry; scanner flags agent rules without one | on-chain expiry; **off-chain** planner and scanner |
| Over-limit payment needs a human | the agent fails closed; the human signs via the hybrid rule | **off-chain** flow |
| Agent and human together exceed the user's intent | the agent shares the v2 USD budget with the human's everyday rule | **on-chain** |

## 4. 30-day milestones (start only after v0.2.0 gates)

| Week | Deliverable | Acceptance |
|---|---|---|
| 1 | License and code review of reapp-poc, stellar-ai-demo and the Agent Card Tx Max policy; reuse decision; contract spec and tests written first | Decision record; test list reviewed |
| 2 | `agent-policy` contract + unit tests (allow-list, per-tx cap, function filter, no self-change, auth by the account only, archival) | `cargo test` green; separate testnet deployment (new address) |
| 3 | SDK planners + scanner level + testnet tests: grant, pay within limits, refused recipient, refused `approve`, expiry, revoke, step-up | All pass on testnet with real transactions |
| 4 | Web Agents card; independent security review; docs (on-chain vs off-chain table) | Review findings fixed or documented; maintainer approval |

Effort: about 4 weeks part-time with AI assistance. Specialist review is required; AI review does not replace it.

## 5. Open questions

- Does OZ plan a recipient or allow-list policy (version after 0.8 / 0.9)? Check before week 2.
- Can a policy safely restrict `remove_context_rule` to agent rules (kill switch)? Needs a proof and tests.
- Agent key custody (HSM / secure enclave / server) is outside this project; document the interface only.

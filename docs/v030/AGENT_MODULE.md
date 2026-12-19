# AI-agent security module (v0.3.0, EXPERIMENTAL)

> Status: experimental. Two Soroban contracts with local tests, an SDK simulator and planners, and a
> read-only Security Console. **Experimental testnet deployment (new addresses, `deployments/testnet-v030-exp.json`), not audited.** Testnet end-to-end evidence: `docs/v030/e2e-agent-testnet-*.json`.

## Goal

The owner of an OpenZeppelin `stellar-accounts` smart account can let one or more AI agents spend
from the account. The rules are set by the owner and enforced by the chain. The agent never holds the owner's
passkey or ML-DSA key.

## Components

| Component | Path | What it is |
|---|---|---|
| `agent-policy` (v7) | `contracts/agent-policy` | An OZ `Policy` attached to each agent rule, **and** the OZ `Verifier` for agent keys. An agent key's data is `ed25519 pk ‖ rule id (u32 BE) ‖ account XDR`; install and every check require each signer of the rule to be such a key for exactly this account and rule, and a key verifies only while the policy is installed on that rule and not revoked. Detaching the policy or revoking kills the key (review F2, N1). It enforces per-payment caps, rolling 24 h caps per agent and a shared pool across agents (at most 4 agents per account, review N4), allowed tokens and recipients, expiry, revocation and suspension. v5 added `agent-brake`. **v6**: an agent signature carries the auth payload and the context rule ids; `verify` recomputes the OpenZeppelin auth digest from them and requires every id to be the key's own rule, so a copy of the key on any other rule never verifies (review v0.3 #1, error `WrongRule` 5228). **v7**: same checks; it no longer emits its own `AgentSpent` event, because the x402 Stellar scheme refuses any event except the token's `transfer`. The spend record is that `transfer` event plus `status` and `get_pool` |
| `agent-brake` (new in v5) | `contracts/agent-brake` | A tiny contract whose **only** state-changing functions are `suspend(account)` (bumps an epoch) and `revoke(account, rule)` (permanent). Each needs the account's own authorization. The passkey-only emergency rule is `CallContract(agent-brake)` with no policy, so it cannot reach anything that loosens a limit: this fixes review N3 structurally instead of relying on a detachable policy. agent-policy treats an account as suspended while the brake epoch differs from the epoch it last acknowledged; `resume` (passkey + ML-DSA) acknowledges it |
| `fn-guard-policy` | `contracts/fn-guard-policy` | Earlier design for the emergency rule. Still deployed, but that emergency form is **unsupported** (N3): the SDK refuses it with `EMERGENCY_CONFIG_UNSUPPORTED` |
| SDK | `sdk/src/agent.js` | `agentParams`, `validateAgentConfig`, `boundAgentKeyData`, `nextContextRuleId` (simulation, not the rule count), `planAgentDelegation` (checks the binding), `planAgentReplace`, `planEmergencyRule`, `planEmergencyCall`, `planResumeAgents`, `simulateAgentPayment` (read-only), `readAgentState`, `AGENT_AUTH_MATRIX` |
| MCP server | `sdk/mcp/server.mjs` | Local, read-only, no keys: see [MCP.md](MCP.md) |
| Console | `web/console.js` | Read-only Security Console: on-chain scan, budgets, oracle health, history, simulated agents, simulator, human-approval preview |

Reused unchanged: the OZ account and `do_check_auth`, context rules with `valid_until`, rule removal, the
Reflector SEP-40 interface, and the pricing and rounding code from our v0.2 dual-limit policy.

## Architecture

```mermaid
flowchart LR
  subgraph Account["OZ smart account (same address)"]
    R0["Rule: admin · Default<br/>passkey + ML-DSA · no policy"]
    R1["Rule: agent A · Default · valid_until<br/>agent key · policy: agent-policy"]
    R2["Rule: agent B · Default · valid_until<br/>agent key · policy: agent-policy"]
    R3["Rule: emergency · CallContract(agent-brake)<br/>passkey · no policy"]
    R4["Rule: everyday · CallContract(XLM)<br/>passkey · policy: dual-limit v2"]
  end
  Agent["AI agent<br/>(own ed25519 key only)"] -->|transfer| R1
  Owner["Owner device<br/>passkey"] --> R3
  Owner --> R4
  Owner2["Owner + ML-DSA<br/>(separate custody)"] --> R0
  R1 --> AP[("agent-policy<br/>per-agent budgets<br/>shared pool<br/>suspend flag")]
  R2 --> AP
  R3 --> BR[("agent-brake<br/>suspend · revoke only")]
  AP -. reads .-> BR
  AP --> Oracle[("Reflector SEP-40")]
  R4 --> DL[("dual-limit v2")]
```

## Who can authorize what (enforced on-chain unless noted)

| Action | Agent key | Passkey alone | Passkey + ML-DSA |
|---|---|---|---|
| Pay within agent limits to an allowed recipient | yes (agent-policy) | no rule for it | yes |
| Pay above limits, to a new recipient or in another token | **no** | no | yes (human escalation) |
| Suspend every agent | no | yes, through the emergency rule (agent-brake) | yes |
| Revoke one agent (permanent) | no | yes, through the emergency rule (agent-brake) | yes |
| Resume agents | no | **no** | yes |
| Add or remove an agent, change limits, extend expiry, change pool | no | no | yes (OZ admin rule) |
| Approve a spender | no | no | yes. **Approvals that already exist bypass every policy** (scanner, F1) |

Principle: actions that only tighten need less authorization than actions that loosen.

## Checks on every agent payment (on-chain, in this order, fail closed)

1. OZ: the selected rule exists, is not past `valid_until` (ledger), and its type matches the context. All signers
   must belong to the selected rules (`UnauthorizedSigner`), and each signature must verify over the auth digest. The
   nonce and expiry ledger prevent replay.
2. Every signer of the rule signed (#5206).
3. The account is not suspended (#5222), the agent is not revoked (#5221), and `now < expires_at` (#5220).
4. The call is `transfer(from = account, to, amount)` on a listed token (#5205, #5211). `to` must be a plain address;
   muxed addresses are refused.
5. `to` is on the allow-list (#5212). This check applies even to zero amounts.
6. Per-payment caps: units (#5224) and USD (#5213).
7. Price: missing, ≤ 0, from the future, older than `max_price_age` or outside the token's band → refused
   (#5207–5210).
8. Rolling 24 h caps: the agent's units of this token (#5215), the agent's USD (#5214), and the shared pool (#5216).
   USD is rounded up.
9. History is capped at 16 spends per agent and 64 per account per 24 h (#5217): an excess payment is refused,
   never dropped. A single agent cannot fill the shared history (review F3).

Install refuses:
- invalid limits: per-tx ≤ daily ≤ pool;
- an expiry that is past, or more than 30 days away;
- duplicate tokens or recipients, or more than 4 tokens or 16 recipients;
- wrong token decimals;
- an oracle without a price;
- a rule with no `valid_until`;
- a rule scoped to another contract.

## On-chain vs off-chain

| Protection | Where |
|---|---|
| Caps, allow-lists, expiry, revocation, suspension, price checks | **On-chain** (agent-policy) |
| Passkey alone can only suspend or revoke | **On-chain**: the emergency rule can only call agent-brake, which has no other function |
| Admin changes need passkey + ML-DSA | **On-chain** (OZ rule without policies) |
| Removing and re-adding agents cannot reset the pool | **On-chain**: the pool and its history are kept when its last agent leaves; `set_pool_limit` keeps the history |
| A new agent rule starts with an empty per-agent history | On-chain behaviour; the pool still counts all spends |
| Simulator decisions, human-approval preview, config validation before install | **Off-chain** (SDK and UI). This is a model only; the chain decides |
| Existing token approvals | Not enforceable by any policy. The scanner reports the approvals it can find (off-chain) |

## Threat model (summary)

| Threat | Mitigation | Test |
|---|---|---|
| Agent overspends by splitting payments | Rolling cumulative caps; USD rounded up | `splitting_does_not_bypass_daily_limits`, `agent_over_limits_is_refused_and_nothing_moves` |
| Several agents together exceed the owner's intent | Shared pool | `shared_pool_caps_multiple_agents`, `two_agents_share_the_pool` |
| Agent pays an attacker | Recipient allow-list | `unlisted_recipient_is_refused`, `unlisted_recipient_and_token_are_refused` |
| Agent changes its own limits, extends expiry or adds signers | Agent rule accepts only `transfer`; admin functions need the hybrid rule | `agent_cannot_escalate_or_change_its_own_restrictions` (with positive control) |
| Agent uses `approve` or `account.execute` | Refused | `agent_cannot_approve_or_execute_arbitrary_calls` (with positive control) |
| Agent selects the admin, emergency or another agent's rule | OZ refuses missing or foreign signers | `agent_cannot_use_the_admin_emergency_or_other_agent_rules` |
| Replay of a signed authorization | Soroban nonce + expiry | `replayed_authorization_is_refused`, `signature_for_one_amount_cannot_be_used_for_another` |
| Nested dApp call moving the account's tokens | The inner `transfer` context is checked the same way; an outer context needing account auth is refused | `nested_transfer_is_checked_like_a_direct_one` (with positive control) |
| Stale, missing or manipulated price | Fail closed: age, future, ≤ 0, band | `stale_future_missing_and_out_of_band_prices_fail_closed`, `stale_price_refuses_agent_payment_end_to_end` |
| Stolen agent key | Bounded by caps, allow-list and expiry; passkey-only emergency stop | `passkey_alone_can_suspend_and_revoke_but_not_resume` |
| Stolen passkey | Can stop agents, cannot loosen anything or resume | same test, and `passkey_alone_cannot_raise_the_pool_or_pay_beyond_agent_limits` |
| Budget reset by removing and re-adding agents | Pool kept on-chain | `removing_and_re_adding_agents_does_not_reset_the_pool`, `removing_an_agent_rule_with_the_hybrid_rule_keeps_the_pool` |
| Pre-existing approval drains tokens | Not preventable by policies (SEP-41). The scanner reports it | `approval_granted_by_the_owner_bypasses_every_policy_documented` |
| History filled with tiny payments | 16 per agent, 64 per account; further agent payments are refused (DoS of agents, not of the owner, who pays through the hybrid rule) | `one_agent_cannot_fill_the_shared_history`, `pool_history_cap_across_agents_refuses_instead_of_dropping` |
| Admin detaches the policy from an agent rule (`remove_policy`) | **On-chain (v4+):** the agent key stops verifying, because agent-policy is also its verifier and checks that it is installed on that rule. Re-attaching cannot undo a revoke |

## Tests

```bash
cd contracts/agent-brake && cargo test --locked
```

```bash
cd contracts/agent-policy && cargo test --locked
```

```bash
node scripts/test-agent.mjs
```

```bash
node scripts/test-approval-index.mjs
```

```bash
node sdk/test/console-screens.mjs
```

The last command needs a local server on port 5176. Results are in [STATUS_v0.3.0.md](STATUS_v0.3.0.md).

The integration tests (`test_account.rs`) use a test account contract that calls OZ stellar-accounts 0.8.0 `do_check_auth` (not the deployed account Wasm), real ed25519 signatures over the
OZ auth digest, real Soroban auth entries and real SAC transfers. The owner's passkey and ML-DSA key are **ed25519
stand-ins** there: these tests cover rule and policy logic, not the WebAuthn or ML-DSA verifiers. Those verifiers have
their own tests and testnet evidence in v0.2.

Separate AI-agent reviews (not independent, not an audit): [REVIEW_v0.3.0.md](REVIEW_v0.3.0.md).

## Limitations
- **v6 binding covers agent-policy signatures only.** If an admin adds the agent's ed25519 public key to another rule
  under a different verifier, or as a G-address signer, the agent key holder can use that rule without agent limits.
  The contract cannot see other verifiers; the scanner flags it. Never reuse an agent key elsewhere.
- An agent signature can only authorize transactions whose contexts all use the agent's own rule (at most 8 contexts).

- Current testnet deployment (2026-12-19): agent-policy **v7** `CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML` (33,442 B, `18965535…`), same agent-brake. End-to-end run: 40/40 as expected, [report](e2e-agent-testnet-2026-12-19T114218.json).
- Previous deployment, still recognised by the scanner: agent-policy v6 `CCVIARDN7RA7IUEIQOZLEYPYDZC4RVXCRXNMI7KL2M2YULSQOCX2NKXF` (34,111 B, `dd583e84…`), agent-brake `CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y` (2,740 B, `1c720bbd…`). End-to-end run: 40/40 as expected, [report](e2e-agent-testnet-2026-12-19T004928.json), including an admin copying an agent key onto another rule (refused with WrongRule). v5, v4, v3 and `agent-verifier` are superseded and left deployed.
- Agent signatures use the v6 format (`agentSignature` / `agentSigner` in the SDK). A key copied onto another rule cannot authorize there, but it still verifies on its own rule: remove the copy anyway.
- Detaching agent-policy from an agent rule no longer gives the agent key any power (v4), but change agents by replacing the whole rule anyway (`planAgentReplace`). N3 is fixed by agent-brake (v5). If an owner adds a **policy-less** passkey rule that targets agent-policy itself, that rule could call `resume`: the SDK never builds one; it would be an owner configuration error that agent-policy cannot detect.
- At most 4 agents per account, 16 agent payments per agent and 64 per account per 24 h (limits micropayment agents; bounds the cost of every check, review N4).
- Emergency suspend and revoke must be signed by the passkey alone (OZ refuses extra signers); `planEmergencyCall` builds that call (F10; exercised on testnet).
- Payments within agent limits are authorized by the agent key alone, so they are not post-quantum protected.
- The oracle is trusted within its band.
- At most 64 spends per budget per 24 h.
- `Default`-scope agent rules: every context the agent authorizes is routed through the policy, which accepts only
  plain transfers. External research recommends `CallContract(token)` scoping. Install accepts that form too, for
  single-token agents.
- Pool limit changes and agent removal need the hybrid rule. Per-agent history starts fresh for a new rule.
- Human-approved payments do not count against agent budgets. To count agent spends against the owner's everyday
  allowance, combine with dual-limit v2 on a per-token agent rule (tested).
- OZ allows at most 5 policies per rule and 15 signers per rule.
- `recipient_guard` (OZ main / v0.9.0-rc.1, unaudited) overlaps with our allow-list. Revisit once 0.9.0 is final.

# Who can authorize what (v0.3, testnet, unaudited)

| Action | Keys that must sign | Post-quantum key needed? | Enforced by |
|---|---|---|---|
| Everyday payment inside the USD allowance | passkey | **No** | `usd-tier-policy` / `dual-limit-policy` |
| Payment above the allowance | passkey + ML-DSA-44 | Yes | admin rule of the OpenZeppelin account |
| Agent payment inside its limits | the agent's own Ed25519 key | **No** | `agent-policy` |
| Agent payment with a split key (Fystack `mpcium`) | 2 of 3 nodes produce one Ed25519 signature | **No** | `agent-policy`; the contract sees an ordinary agent key |
| Payment an agent was refused, approved by a person | passkey + ML-DSA-44 over that exact payment | Yes | admin rule |
| Suspend all agents, revoke one agent | passkey | No | emergency rule, which can only reach `agent-brake` |
| Resume agents | passkey + ML-DSA-44 | Yes | `agent-policy` through the admin rule |
| Add an agent, change limits, change signers, upgrade code | passkey + ML-DSA-44 | Yes | admin rule |

## What this means
- **Post-quantum protection covers the admin rule**: large payments and every change. It does not cover payments inside an allowance or an agent's
  limits. Someone who could forge those classical signatures could still spend up to those limits.
- **Agent budgets are for agents only.** The shared budget adds up payments signed by agent keys. A payment the owner approves does not use it.
- **A refusal is free.** The client asks the contract in a simulation with a real signature. A refused call is not submitted.
- **Amount and count are separate limits.** Besides the USD budget, an agent can record 16 payments in any 24 hours and all agents together 64.
- An approval (`approve`) that the account gave a third party earlier bypasses every rule. The scanner searches for these.

## Which accounts
| Account | Supported |
|---|---|
| OpenZeppelin `stellar-accounts` 0.8.0 smart account | Yes, tested. An existing one keeps its address ([upgrade steps](../INTEGRATION.md)) |
| Other contract accounts with the same interface | Scan only, untested |
| Classic Stellar accounts (`G…`) | No. They cannot run contract policies |

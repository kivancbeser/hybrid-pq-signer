# Design: restricted spending for AI agents

Status: **design only, not implemented.** It is deferred until the v0.2.0 product (dual-limit v2, XLM + USDC) is
fully validated on testnet. Research date: 2026-12-18. "Confirmed" means read in the cited source; everything else
is this project's inference.

## 1. Goal

An autonomous agent pays for things on the user's behalf (API calls, x402 resources, small purchases):

- it can make **permitted payments within predefined limits** without a human;
- **high-value actions need human-controlled, stronger authorization** (passkey + ML-DSA);
- the agent **cannot change its own permissions**;
- permissions **expire** and can be **revoked**;
- **token, recipient and operation** restrictions are enforced **on-chain**, not by the agent's software.

## 2. What exists (prior art)

| Implementation | Model | Relevant lesson |
|---|---|---|
| OpenZeppelin `stellar-accounts` (Stellar) | Context rules (scope + signers + policies, optional expiry), policies such as a spending limit over a rolling window of ledgers, for `CallContract` token rules ([context rules](https://docs.openzeppelin.com/stellar-contracts/accounts/context-rules), [policies](https://docs.openzeppelin.com/stellar-contracts/accounts/policies)) | Confirmed: the building blocks exist. An agent is one more signer in one more narrowly scoped rule |
| Stellar x402 | Stellar's x402 material says OZ smart accounts provide signers, context rules and policies for spending limits and scoped permissions; an x402 MCP server is announced as planned ([Stellar blog](https://www.stellar.org/blog/foundation-news/x402-on-stellar), [docs](https://developers.stellar.org/docs/build/agentic-payments/x402)) | Agent payments on Stellar are expected to run through smart-account auth, which is exactly where this project's policies sit |
| Agent Card (community, testnet) | Smart account + spending-limit policy + per-transaction cap, agent key bound to a USDC-scoped rule ([repo](https://github.com/402md/agentcard)) | Close to this design; unverified third-party code, not reviewed here |
| Coinbase / Base Spend Permissions (EVM) | The user grants a **spender** a periodic token allowance (`token`, `allowance`, `period`); only that spender can pull; revocable by the user, or by the spender ([Base docs](https://docs.base.org/base-account/reference/onchain-contracts/spend-permissions), [cookbook](https://docs.base.org/cookbook/spend-permissions-ai-agent)) | A **pull** model, like SEP-41 `approve`. This project's F1 finding shows why that is risky here: a pull bypasses the account's own rules. Prefer a **push** model (the account signs each payment through a limited rule) |
| MetaMask Advanced Permissions (ERC-7715 request + ERC-7710 delegation) | A dapp or agent requests permissions; caveats enforced by contracts can only narrow a delegation, never widen it ([MetaMask docs](https://docs.metamask.io/smart-accounts-kit/concepts/advanced-permissions/), [delegation](https://docs.metamask.io/smart-accounts-kit/concepts/delegation/overview/)) | "Attenuation only" is the right rule for sub-agents. The docs disagree on the RPC method name and a related ERC discussion is marked inactive ([thread](https://ethereum-magicians.org/t/a-map-of-the-agent-mandate-ercs-what-each-one-actually-does/29421)): not a stable standard yet |

Nothing found combines agent limits with a **post-quantum** admin path. That is the incremental value here, not
the agent limits themselves, which OZ and others already offer.

## 3. Proposed architecture (on what this project already has)

```
Rule H  Default            signers [passkey, ML-DSA]   no policy             ← human, every admin change and large payment
Rule E  CallContract(XLM)  signers [passkey]           dual-limit v2         ← human everyday payments (exists today)
Rule A1 CallContract(USDC) signers [agentKey]          agent-policy (new)    valid_until = expiry ledger
```

- **Agent key.** A classical key the agent holds (ed25519 through OZ's verifier, or a delegated `G…` account).
  It never sees the passkey or the ML-DSA seed.
- **Scope.** `CallContract(token)`: OZ only matches the rule for calls to that token contract, so the agent cannot
  call `add_context_rule` / `remove_context_rule` / `upgrade` on the account (those are calls to the account
  itself). **The agent cannot change its own permissions** because only rule H can, and H needs ML-DSA.
- **Expiry.** OZ's `valid_until` on the rule: after that ledger the rule is inactive. Short by default (7 days).
- **Agent policy (new contract, extends dual-limit v2):**
  - function allowlist: `transfer` only. **`approve` is refused**, otherwise the agent could create a pull
    allowance that outlives the rule (the F1 bypass);
  - recipient allowlist (exact addresses, set at install, changeable only through rule H);
  - per-transaction maximum, rolling-24 h unit cap and USD cap, price band, fail closed on oracle problems;
  - **the agent's spends also count against the account's shared USD budget** (rule E), so adding an agent never
    raises the total classical-only exposure above the one number the user chose. The scanner reports
    "classical exposure = shared USD limit", not a sum;
  - events per spend, so a wallet can show the agent's activity.
- **High value.** Anything above the agent's limits fails; the agent asks the human, who signs through rule H
  (passkey + ML-DSA). The policy never escalates by itself.
- **Revocation.** `remove_context_rule(A1)` through rule H. Expiry covers the case where the human cannot sign in
  time. A faster passkey-only "kill switch" is possible only as a policy that can do nothing but **remove agent
  rules**. It reduces power, so it adds no bypass, but it is still a classical admin path, and the scanner would
  have to understand it precisely. It is deferred; until then, revocation needs ML-DSA.
- **Sub-agents.** Not supported. Delegation would follow ERC-7710's attenuation-only rule: a child rule must be
  strictly inside its parent's limits, checked by the policy at install.

## 4. Threats and how the design answers them

| Threat | Answer | Residual risk |
|---|---|---|
| Prompt-injected agent pays an attacker | recipient allowlist, per-tx max, daily caps | allowlisted recipients can still be paid up to the caps |
| Agent key stolen | same caps; expiry; revocation through H | up to the caps until revoked or expired |
| Agent creates a lasting allowance | `approve` refused by the function allowlist; scanner deep scan still searches approvals | — |
| Agent escalates its own rights | rule scope excludes the account itself; H needs ML-DSA | — |
| Oracle wrong or stale | unit caps; band; fail closed | none beyond v2's |
| Quantum attacker forges the agent key | bounded by the same caps (the agent key is classical, like the passkey) | caps, until revoked |
| Too many rules, user confusion | the scanner lists every agent rule with its expiry, caps and recipients | UX work needed |

## 5. What would have to be built (not started)

1. `agent-policy` contract (v3): dual-limit v2 plus function allowlist, recipient allowlist, per-tx max and
   shared-budget accounting with rule E. Unit tests as for v2 (24 + about 15 new).
2. Scanner: an `agent` rule level (classical, capped, expiring, recipients listed); exposure is reported as one
   shared number; flag agent rules without expiry or without a recipient allowlist.
3. SDK: `planAgentGrant({ agentKey, token, recipients, perTxMax, dailyUnits, expiresInLedgers })`, `planAgentRevoke`.
4. Testnet proof: an agent script that pays an allowlisted recipient, is refused for another recipient, for
   `approve`, above its caps, after expiry, and after revocation.
5. Optional x402 demo, only once Stellar's x402 tooling for smart accounts is available on testnet.

Realistic effort: about 2–3 weeks for items 1–4 with AI assistance, plus specialist review of the policy before
any non-testnet use. Not a 30-day mainnet milestone.

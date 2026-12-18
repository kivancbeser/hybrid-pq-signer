# Migrating to SDK v0.2.0 and policy v2

Status: release candidate, testnet only, unaudited. Nothing here changes an account automatically.

## 1. Code changes (SDK v0.1.x → v0.2.0)

### `tested` → `testEvidence` (breaking)

v0.1.x accepted `planUpgrade(insp, { tested: true })`, a boolean nobody could check. A wallet could pass it for the
wrong account, rule or key and the planner would offer **tighten**, removing the passkey-only admin rule. v0.2.0
throws on `tested` and needs evidence bound to the account, the hybrid rule id and both signer keys.

```diff
- const [step] = planUpgrade(insp, { ..., tested });
- if (step.step === 'test') tested = true;
+ const [step] = planUpgrade(insp, { ..., testEvidence: evidence });
+ if (step.step === 'test') {
+   evidence = testEvidence({ account, ruleId: step.ruleIds[0], signers: [passkey, mldsa], hash: r.hash });
+   await verifyTestEvidence(client, evidence); // reads the transaction on-chain: account, rule ids, keys
+ }
```

Store the evidence object (it holds no secret). A wallet that only stored a test hash can rebuild it with
`testEvidence(...)` and must pass `verifyTestEvidence` before planning (the web app does this).

### Scan results (behavior change)

| v0.1.x | v0.2.0 |
|---|---|
| `scan.status`: `protected` / `review` / `unprotected` | `scan.authorization`: the same three values, for the account's own rules |
| — | `scan.approvals`: `{ coverage: 'none' \| 'partial' \| 'complete', active, detail }` |
| `protected` could be shown with approvals only partly searched | `scan.status` is `protected` only with complete approval coverage; protected rules with incomplete coverage are `partial` |

Show users both answers. Never call an account "fully secure" from `scan.status === 'partial'`.

### Scan modes

`inspectAccount(client, account, { mode: 'quick' })` reads rules, code identity and policy configuration (about
1 s on testnet). `mode: 'deep'` (the default) also searches recent `approve` events (a few seconds). `onQuick`
delivers the quick result first; `signal` cancels.

### Before every step

Call `assertPlanCurrent(client, account, step)` right before sending a planned step. It re-reads the rules and
throws if they changed since the plan was made.

## 2. Account changes (policy v1 → v2)

Existing v1 accounts keep working; v1 is not modified or retired. Moving an account to v2 is the owner's choice:

1. Inspect: `inspectAccount(client, account, { mode: 'deep' })`. Proceed only if `scan.authorization` is
   `protected` and no approval is active.
2. Plan: `planPolicyMigration(insp, { passkey, mldsa, token: C.xlm, toPolicy: C.dualLimitPolicy, params })`.
3. Send `migrate-remove` (passkey + ML-DSA). From now until step 4, the passkey alone can move nothing: payments
   need both keys. This order means the two allowances never coexist.
4. Re-inspect, then send `migrate-add` (passkey + ML-DSA).
5. Optional: add a USDC rule under the same v2 policy (`allowanceRuleArgs` with `token: C.usdc`). It joins the
   shared USD budget with its own unit cap.

What does not carry over: the v1 spending history. The v2 budget starts empty, so in the 24 h after migrating the
classical signer could spend up to one extra v2 limit on top of what it spent under v1. Migrate when the v1
allowance is mostly unused, or set a lower v2 limit for the first day.

Do not add a v2 rule while a v1 rule is still active: the planner refuses it and the scanner reports `review`,
because the limits would add up (shown on testnet: `docs/v2-testnet-2026-12-18.json`, account C).

## 3. Choosing limits

| Parameter | Meaning | Guidance |
|---|---|---|
| `dailyLimitUsd` | Shared across every token of the account, rolling 24 h | What the user accepts losing if the passkey is stolen in one day |
| `dailyLimitUnits` | Per token, rolling 24 h | `dailyLimitUsd / (lowest plausible price)`; bounds the damage of a wrong low oracle price |
| `priceBandUsd` | Prices outside are refused (fail closed) | XLM `[0.01, 10]`, USDC `[0.95, 1.05]` (`V2_ASSETS`) |
| `maxPriceAge` | Older prices are refused (fail closed) | ≤ 900 s (Reflector testnet updates every 300 s) |

Every rule of one account must use the same `dailyLimitUsd`, and every rule for one token the same
`dailyLimitUnits`; the contract refuses mismatches (`#5104`).

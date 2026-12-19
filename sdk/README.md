# hybrid-pq-signer SDK · v0.2.0-rc.1

JavaScript SDK (ES modules, TypeScript declarations in `index.d.ts`, checked with `tsc`) for wallets that want to
**scan, upgrade and protect** existing OpenZeppelin `stellar-accounts` smart accounts with a post-quantum
ML-DSA signer and an on-chain spending allowance. The web app in `../web` runs on exactly this code.

> **Testnet only · unaudited · not published to npm.** Use it from this repository. A small payment within the
> allowance needs only the classical signer, so it is **not** post-quantum protected.

## Quickstart (5 minutes, no keys needed)

```bash
cd sdk && npm ci --ignore-scripts
node examples/scan-only.mjs C…                 # read-only scan of any account
node examples/multi-asset-wallet.mjs           # upgrade + XLM/USDC v2 allowance + payments (Friendbot, software passkey)
node examples/scan-upgrade-protect.mjs         # the v1 flow, with every check recorded
```

```js
import { createClient, inspectAccount, planUpgrade, assertPlanCurrent, testEvidence, verifyTestEvidence,
  dualLimitParams, V2_ASSETS, TESTNET_CONTRACTS as C } from './src/index.js';

const client = createClient({ readSource: feePayer.publicKey() });
const params = dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: 25, dailyLimitUnits: 200, priceBandUsd: V2_ASSETS.XLM.band });
let evidence;
for (;;) {
  const insp = await inspectAccount(client, account, { mode: 'quick' });
  const [step] = planUpgrade(insp, { passkey, mldsa, token: C.xlm, policy: C.dualLimitPolicy, params, testEvidence: evidence, testRecipient });
  if (!step) break;
  await assertPlanCurrent(client, account, step);               // refuses if the rules changed since planning
  const r = await client.invokeAsAccount({ feePayer, account, ...step, signers: step.signers.map((s) => (s === 'passkey' ? passkey : mldsa)) });
  if (step.step === 'test') { evidence = testEvidence({ account, ruleId: step.ruleIds[0], signers: [passkey, mldsa], hash: r.hash }); await verifyTestEvidence(client, evidence); }
}
```

## API

| Need | Function |
|---|---|
| Scan | `inspectAccount(client, account, { mode: 'quick' \| 'deep', token, onProgress, onQuick, signal })` → `scan.authorization` (the account's own rules), `scan.approvals` (external allowances: `coverage` `none`/`partial`/`complete`, `active[]`), `scan.status` overall (`protected` only with complete approval coverage; otherwise at best `partial`), `trust.policyConfigs`, `compatibility` |
| Approval discovery | `discoverApprovals(client, account, tokens, { lookbackLedgers, timeBudgetMs, concurrency, signal })` — recent RPC history only, always `partial` |
| Revoke an approval | `revokeApprovalStep({ account, token, spender, hybridRuleId, ledger })` → step needing passkey + ML-DSA. Never sent automatically |
| Upgrade | `planUpgrade(inspection, { passkey, mldsa, token, policy, params, testEvidence, testRecipient })` → `add` → `test` → `protect` → `tighten` |
| Evidence | `testEvidence({ account, ruleId, signers, hash })`, `verifyTestEvidence(client, evidence)` (checks the transaction on-chain) |
| Stage safety | `assertPlanCurrent(client, account, step)` — call before every step |
| Policy v1 → v2 | `planPolicyMigration(inspection, { passkey, mldsa, token, toPolicy, params })` → `migrate-remove` then `migrate-add` |
| Install / change limits | `planAllowanceChange(inspection, { passkey, mldsa, policy, dailyLimitUsd, tokens })` → one step at a time (`limit-remove`, `limit-add`) |
| Budget-reset guard (off-chain) | `budgetResetRisks`, `assertNoBudgetReset`, `assertNoRecentSpends`; steps carry `guard`, re-checked by `assertPlanCurrent`. Errors have `code: 'BUDGET_RESET'` and `retryAfter` (unix s) |
| Policy params | v1 `usdPolicyParams({ oracle, token, asset, dailyLimitUsd, maxPriceAge })` · v2 `dualLimitParams({ oracle, token, asset, tokenDecimals, dailyLimitUsd, dailyLimitUnits, priceBandUsd, maxPriceAge })` (exact decimal conversion) |
| Allowances | `getAllowance(client, policy, account)` (v1 and v2, shared USD) · `getUnitAllowance(client, policy, account, token)` (v2 per-token units) |
| Policy validation | `validatePolicyRule(client, account, rule)` — oracle identity and code, token/asset mapping, decimals, freshness, v2 band and unit budget |
| Signing | `client.prepareAccountCall(...)` → signed, re-simulated, **unsubmitted** transaction · `client.invokeAsAccount(...)` submits and returns hash, fee, envelope size |
| Signers | `webauthnSigner({ publicKey, verifier, getAssertion })`, `mldsa44Signer(seedHex, verifier)` (Manatee-compatible format) |
| Constants | `TESTNET_CONTRACTS`, `POLICY_VERSIONS`, `V2_ASSETS`, `SUPPORTED_ASSETS`, `KNOWN_WASM`, `ALLOWANCE_POLICIES` |

`createClient({ maxConcurrentReads = 6 })` bounds concurrent read-only simulations and retries transient RPC errors
(queue full, 429/503, processing limit) with exponential backoff.

## Policy v1 and v2

| | v1 `usd-tier-policy` | v2 `dual-limit-policy` |
|---|---|---|
| Testnet address | `CBS5S3WD…ALTU` (since v0.1.0) | `CCUHZWDI…ZG32` (2026-12-18, separate deployment) |
| Limits | shared rolling-24 h USD | shared rolling-24 h USD **and** per-token rolling-24 h units **and** price sanity band |
| Wrong low oracle price | can let more tokens through the USD limit | unit cap still holds; band refuses out-of-range prices |
| Assets | XLM tested | XLM tested; USDC (Circle testnet) installed and priced on testnet, **spending experimental** until USDC transfers are verified |
| Existing v1 accounts | keep working, unchanged | not migrated automatically: use `planPolicyMigration`, only once the v1 24-hour window is empty (a policy forgets its history with its last rule) |

Never run v1 and v2 allowance rules side by side: their budgets are separate, so the classical signer's limits add
up. The planner refuses it and the scanner reports `review`. Rules of the **same** v2 policy for different tokens
share one USD budget, which is intended.

## Breaking changes from v0.1.x

See [`../docs/MIGRATION_v0.2.md`](../docs/MIGRATION_v0.2.md). In short:

- `planUpgrade(..., { tested: true })` throws. Pass `testEvidence` (bound to account, rule id and signer keys) instead.
- `scan.status` gained `partial` and no longer means "account fully secure". Read `scan.authorization` for the rules and `scan.approvals` for allowances.
- `inspectAccount` takes `mode: 'quick' | 'deep'`; `approvals: false` still works and equals `quick`.

## Tests

```bash
node ../scripts/test-scanner.mjs && node ../scripts/test-planner.mjs && node ../scripts/test-discovery.mjs   # unit, no network
node test/typecheck.mjs
node test/v2-testnet.mjs           # dual-limit v2 on testnet (Reflector + TEST-ONLY settable oracle)
node test/multi-asset-testnet.mjs  # XLM + USDC; USDC spends are DEFERRED without testnet USDC
node test/approvals-testnet.mjs    # pre-upgrade approvals, discovery, revoke
node test/stages-testnet.mjs       # config changes between stages, evidence misuse
node test/security-testnet.mjs     # adversarial configurations
```

## Compatibility

| | Status |
|---|---|
| OpenZeppelin `stellar-accounts` 0.8.0 account (Wasm `223a4d56…`) | tested on testnet |
| Other accounts answering `get_context_rules_count` / `get_context_rule` | `interface-match`: scanned, untested — review before upgrading |
| Other contracts, classic `G…` accounts | `unsupported` |
| ML-DSA verifiers | this project's (`CBHSPKS2…`) and Manatee's testnet verifier (`CANJ3PIM…`), cross-verified on the same vectors (`docs/cross-verify-testnet-2026-12-17.txt`) |

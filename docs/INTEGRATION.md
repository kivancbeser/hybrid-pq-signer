# Integration guide (for wallet developers)

How a wallet that already uses OpenZeppelin `stellar-accounts` smart accounts can add **Scan**, **Upgrade** and **Protect**. Everything below is testnet-only, unaudited and unpublished. Use the SDK from this repository (`sdk/`), and review the code before you rely on it.

## 1. Check compatibility

| | |
|---|---|
| Tested | OZ `stellar-accounts` **0.8.0** multisig account (Wasm `223a4d56…`). WebAuthn passkeys through OZ's verifier. ML-DSA-44 through the Manatee verifier. XLM (SAC) with Reflector `Other("XLM")`. |
| Scanned, untested | Other accounts answering `get_context_rules_count` / `get_context_rule` (reported as `interface-match`). OZ < 0.8.0 signs a different digest (Stellar docs). |
| Not supported | Classic `G…` accounts; other contract accounts; admin rules with policies (e.g. thresholds), delegated or unknown signers (`planUpgrade` throws "manual review"). |
| Runtime | Node 20+ or a modern browser. `@stellar/stellar-sdk` **16.4.1** (17.x changed the XDR API). Dependencies are pinned. |

```js
import { createClient, inspectAccount } from './sdk/src/index.js';
const client = createClient({ readSource: anyFundedTestnetG });   // source for read-only simulations
const insp = await inspectAccount(client, account, { token: XLM, mode: 'deep' }); // 'quick': no approval search
// insp.scan.authorization ('protected' | 'review' | 'unprotected')  — the account's own rules
// insp.scan.approvals { coverage: 'none' | 'partial' | 'complete', active }  — external SEP-41 allowances
// insp.scan.status ('protected' | 'partial' | 'review' | 'unprotected')  — overall
// insp.scan.issues, insp.scan.caveats, insp.passkeyAloneCan { smallPayment, largePayment, adminChange, upgradeCode }
```

Show both answers and `scan.issues` to the user as they are. Do not turn `review` or `partial` into
`protected`: an approval granted earlier lets its spender move tokens without any of the account's signers,
and RPC history only covers about 7 days. Use `onQuick` to show the quick answer while the deep scan runs, and
an `AbortSignal` to cancel it.

## 2. Signers

```js
import { webauthnSigner, mldsa44Signer, TESTNET_CONTRACTS as C } from './sdk/src/index.js';
const passkey = webauthnSigner({ publicKey /* 65-byte P-256 */, verifier: C.webauthnVerifier,
  getAssertion: (challenge) => /* navigator.credentials.get({ publicKey: { challenge, userVerification: 'required', ... } }) */ });
const mldsa = mldsa44Signer(seedHex, C.mldsaVerifier);   // custody of the seed is yours
```

The ML-DSA key needs real custody: a separate device, encrypted backup, or an HSM. The web demo keeps it in localStorage, which is **only acceptable on testnet**. After the upgrade, losing it means no more admin changes.

## 3. Upgrade: add → test → protect → tighten

```js
import { planUpgrade, usdPolicyParams, corruptSigner } from './sdk/src/index.js';
const params = usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: 50, maxPriceAge: 900 });
let tested = false;
for (;;) {
  const [step] = planUpgrade(await inspectAccount(client, account), { passkey, mldsa, token: C.xlm, policy: C.usdTierPolicy, params, tested, testRecipient });
  if (!step) break;
  const signers = step.signers.map((s) => (s === 'passkey' ? passkey : mldsa));
  if (step.step === 'test') {      // a broken ML-DSA signature must be refused before the real test
    await client.prepareAccountCall({ feePayer, account, ...step, signers: [passkey, corruptSigner(mldsa)] }).then(() => { throw new Error('not refused'); }, () => {});
  }
  const r = await client.invokeAsAccount({ feePayer, account, ...step, signers });
  console.log(step.step, r.hash, r.envelopeBytes, r.feeChargedStroops);
  if (step.step === 'test') tested = true;
}
```

- Progress comes from chain state, so running the loop again after a crash resumes safely.
- **tighten** is only offered after `tested`, and only if a non-expiring `Default` rule containing ML-DSA exists. The account can never lose its last admin rule.
- Show the user what each step changes. `sdk/examples/scan-upgrade-protect.mjs` is a complete runnable version.

## 4. Payments

```js
// Within the allowance: passkey only, on the allowance rule
await client.invokeAsAccount({ feePayer, account, contractId: C.xlm, fn: 'transfer', args, signers: [passkey], ruleIds: [allowanceRuleId] });
// Above it: passkey + ML-DSA, on the hybrid admin rule
await client.invokeAsAccount({ feePayer, account, contractId: C.xlm, fn: 'transfer', args, signers: [passkey, mldsa], ruleIds: [hybridRuleId] });
// Remaining allowance (rolling 24 h)
const { remainingUsd } = await getAllowance(client, C.usdTierPolicy, account);
```

`prepareAccountCall` signs and re-simulates without submitting. Use it to show the fee and to catch refusals before the user waits:

| Code | Meaning |
|---|---|
| #5110 | Over the allowance |
| #3002 | No rule satisfied, e.g. ML-DSA missing |
| #5105 | Not a plain transfer on the configured token |

The SDK refuses to sign anything except the exact requested invocation, with no sub-invocations.

## 5. The policy contracts

**v2 dual-limit (recommended for new integrations, testnet `CCUHZWDI…ZG32`, source `contracts/dual-limit-policy`):**
install params `{ asset, daily_limit_usd, daily_limit_units, max_price_age, min_price_usd, max_price_usd, oracle,
token, token_decimals }` (build them with `dualLimitParams`). One shared USD budget per account across all its v2
rules and tokens, plus one unit budget per token; every rule must repeat the same limits (#5104 otherwise). Extra
views: `get_unit_budget`, `remaining_units`. Errors: 5114 unit cap, 5115 price out of band. Moving an account
from v1: [MIGRATION_v0.2.md](MIGRATION_v0.2.md). Never keep v1 and v2 rules together.

**v1 USD tier (existing accounts), testnet `CBS5S3WD…ALTU`, source `contracts/usd-tier-policy`:**

- **Install params:** `{ asset, daily_limit_usd (7 dp), max_price_age (1..=3600 s), oracle, token, token_decimals }`. Token decimals are checked against the token at install.
- **One budget per account,** shared across rules and tokens. Installing a second rule with a different limit is refused.
- **Spends** are recorded for 24 h. At most 64 per window; beyond that it fails closed.
- **Prices** that are missing, zero, negative, future-dated or stale are refused. USD amounts round up.
- **Only `transfer(from = account)` on the configured token** passes; nested transfers are counted too.
- **Views:** `get_budget`, `remaining_usd`, `get_rule_config`, `quote_usd`.

## Limitations

See [SECURITY.md](../SECURITY.md):

- The oracle is trusted.
- Payments within the allowance are not post-quantum protected.
- The scanner reads rules, not contract code.
- No audit.

## Hosting and passkey origins
- WebAuthn credentials are bound to the relying-party ID. The web app uses `location.hostname` as the RP ID, so each host has its own passkeys and its own accounts. The two hosted copies are https://hybrid-pq-signer.vercel.app/ (primary) and https://kivancbeser.github.io/hybrid-pq-signer/ (fallback).
- Register passkeys only on a stable production domain, never on temporary preview URLs: a credential created on a preview URL cannot be used anywhere else.
- `node scripts/build-site.mjs` produces the static site in `dist/`: the `web/` files plus `sdk/src/`, with no build dependencies. `vercel.json` uses this build and adds security headers. Any static host works.

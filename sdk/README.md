# hybrid-pq-signer SDK

Small JavaScript SDK (ES modules, TypeScript declarations in `index.d.ts`) for wallets that want to **scan, upgrade and protect** existing OpenZeppelin `stellar-accounts` smart accounts. The web demo in `../web` runs on exactly this code.

> **Testnet only · unaudited · not published to npm.** Use it from this repository. The type declarations are hand-written and not yet compiler-checked.

```bash
cd sdk && npm ci --ignore-scripts
node examples/scan-upgrade-protect.mjs     # full flow on testnet, no keys needed (Friendbot)
node test/security-testnet.mjs             # adversarial configurations on testnet
```

## Interfaces

| Need | Function |
|---|---|
| Account inspection & compatibility | `inspectAccount(client, account, { token })` → rules, `scan` (`protected` / `review` / `unprotected`), `passkeyAloneCan`, `compatibility` (`tested` / `interface-match` / `unsupported`), Wasm hash |
| Upgrade transaction preparation | `planUpgrade(inspection, { passkey, mldsa, token, policy, params, tested, testRecipient })` → next steps `add` → `test` → `protect` → `tighten`, each `{ contractId, fn, args, ruleIds, signers }` |
| Spending policy installation | `usdPolicyParams({ oracle, token, asset, tokenDecimals, dailyLimitUsd, maxPriceAge })`, `allowanceRuleArgs({ token, everydaySigner, policy, params })` |
| Allowance inspection | `getAllowance(client, policy, account)` → `{ limitUsd, spentUsd, remainingUsd, spends }` (rolling 24 h) |
| Hybrid authorization preparation | `client.prepareAccountCall({ feePayer, account, contractId, fn, args, signers, ruleIds })` → signed, re-simulated, **unsubmitted** transaction; `client.invokeAsAccount(...)` submits and returns size and fee |
| Signers | `webauthnSigner({ publicKey, verifier, getAssertion })`, `mldsa44Signer(seedHex, verifier)` (Manatee-compatible) |

Minimal flow:

```js
import { createClient, inspectAccount, planUpgrade, usdPolicyParams, getAllowance, TESTNET_CONTRACTS as C } from './src/index.js';

const client = createClient({ readSource: feePayer.publicKey() });
const params = usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: 50 });
let tested = false;
for (;;) {
  const insp = await inspectAccount(client, account);
  const [step] = planUpgrade(insp, { passkey, mldsa, token: C.xlm, policy: C.usdTierPolicy, params, tested, testRecipient });
  if (!step) break;
  await client.invokeAsAccount({ feePayer, account, ...step, signers: step.signers.map((s) => (s === 'passkey' ? passkey : mldsa)) });
  if (step.step === 'test') tested = true; // also check that a corrupted signature is refused (corruptSigner)
}
console.log(await getAllowance(client, C.usdTierPolicy, account));
```

## Upgrade order

Follows Stellar's guide *Adding ML-DSA to an Existing Account*: **add first, test, then tighten**.

1. **add** — new non-expiring `Default` rule `[passkey, ML-DSA]`, authorized by the existing passkey rule. Nothing is removed.
2. **test** — a 1-stroop transfer through the new rule with both keys; the example also checks a corrupted ML-DSA signature and a different ML-DSA key are refused.
3. **protect** — passkey-only rule for one token with the USD tier policy, authorized by passkey + ML-DSA.
4. **tighten** — remove the old passkey-only admin rule(s), only when `tested` is true and the new rule is a non-expiring `Default` rule containing ML-DSA (the "last administrative rule" caveat).

Progress is derived from chain state, so re-running after an interruption resumes safely. `planUpgrade` throws (manual review) for admin rules it does not understand: threshold or other policies, delegated or unknown signers.

## Compatibility

| | Status |
|---|---|
| OpenZeppelin `stellar-accounts` 0.8.0 multisig account (Wasm `223a4d56…`) | tested on testnet |
| Other accounts answering `get_context_rules_count` / `get_context_rule` | `interface-match`: scanned, untested — review before upgrading |
| Other contracts, classic `G…` accounts | `unsupported` |
| Assets | XLM (Stellar Asset Contract) with Reflector `Other("XLM")` tested. Other SEP-41 tokens with a Reflector feed are supported by the policy code but untested. |
| Signers | OZ WebAuthn verifier (P-256 passkeys); ML-DSA-44 via the Manatee verifier. ML-DSA-65/87 verify on-chain but the SDK only signs ML-DSA-44. |
| Runtime | Node 20+, modern browsers (ES modules, import map). `@stellar/stellar-sdk` 16.4.1 (17.x changed the XDR API). |

## Security limitations

- The scanner is conservative but heuristic: it reads rules, not code. It does not audit verifier, policy or oracle contracts. `protected` means no rule lets a classical key act without ML-DSA beyond the USD allowance, given the known verifiers and this policy.
- Payments within the allowance are passkey-only: not post-quantum protected.
- The oracle is trusted. Stale, future and non-positive prices are refused on-chain.
- Key custody is the caller's job. After **tighten**, losing the ML-DSA key means no more admin changes.
- `prepareAccountCall` refuses to sign if simulation returns a different invocation or sub-invocations.

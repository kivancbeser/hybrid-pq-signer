# Testnet evidence

Everything below happened on the Stellar **testnet** with test XLM. Rows marked "signed simulation, not submitted" were rejected by the contracts while simulating the fully **signed** transaction, so they cost nothing and have no hash.

Error codes: 3002 OZ `UnvalidatedContext` (rule not satisfied) · 3007 OZ `DuplicateSigner` · 5102 policy `InvalidParams` · 5105 policy `NotAllowed` · 5110 policy `DailyLimitExceeded` · `Error(Auth, ExistingValue)` nonce already used.

Contracts (v1): ML-DSA verifier [`CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF`](https://stellar.expert/explorer/testnet/contract/CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF) · USD tier policy [`CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU`](https://stellar.expert/explorer/testnet/contract/CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU) · WebAuthn verifier [`CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6`](https://stellar.expert/explorer/testnet/contract/CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6) · Reflector [`CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63`](https://stellar.expert/explorer/testnet/contract/CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63).

## 1. Real device passkey (Touch ID)

Real device passkey (platform authenticator, Touch ID on macOS, desktop browser) via web/. Hashes read back from on-chain events; nothing here was produced by a software key.

**Dashboard: new account + policy** · account [`CD3IFJ2RCWFKLYSX7D7XZHXLGAMFWIJQBBPNK24FKL53SELRCLWADMFZ`](https://stellar.expert/explorer/testnet/contract/CD3IFJ2RCWFKLYSX7D7XZHXLGAMFWIJQBBPNK24FKL53SELRCLWADMFZ)

| Step | Authorization | Evidence |
|---|---|---|
| Account deployed: rule 0 Default = device passkey (WebAuthn verifier) + ML-DSA-44 | constructor (no signature) | [`e229590bdc…`](https://stellar.expert/explorer/testnet/tx/e229590bdc314e20cbaf412cb676d3af0d646e25f94383c14797904967976883) |
| Funded with 100 test XLM | fee payer | [`a7be57cadc…`](https://stellar.expert/explorer/testnet/tx/a7be57cadc2083a7f863db779cea24af81684ade4aa3f572feca29a24160dab4) |
| add_context_rule "everyday" (XLM transfers, passkey only) + USD tier policy $2 / 24h | Touch ID + ML-DSA (rule 0) | [`1551b202a9…`](https://stellar.expert/explorer/testnet/tx/1551b202a9e0246e07522e27b898682c4b8468e83fdc58445ed156292ebf9bbb) |

The policy row is an admin change the account accepts only with both signers: a real Touch ID assertion verified on-chain by the OpenZeppelin WebAuthn verifier, together with an ML-DSA-44 signature.

### 1.1 Production domain: full in-place upgrade with Touch ID (https://hybrid-pq-signer.vercel.app)

Real device passkey on the production domain https://hybrid-pq-signer.vercel.app (RP ID hybrid-pq-signer.vercel.app), macOS Touch ID in a Chromium-based desktop browser, 2026-12-18. The registration reported authenticatorAttachment "platform", AAGUID b5397666-4885-aa6b-cebf-e52262a439a2, and flags 0x45 (user present, user verified, attested credential data). The on-chain WebAuthn signer key of both accounts is that credential's public key 04ab27af…2bf6. The owner confirmed each Touch ID prompt in person. Every hash below was read back from Horizon as successful. No software authenticator was used in this run.

**Dashboard: new hybrid account** · account [`CBGO3LISUBOFKUS2VOHTVS7DCCEFZO6UOZ2UX7RBWYJVRXR6GBHCJO3J`](https://stellar.expert/explorer/testnet/contract/CBGO3LISUBOFKUS2VOHTVS7DCCEFZO6UOZ2UX7RBWYJVRXR6GBHCJO3J)

| Step | Authorization | Evidence |
|---|---|---|
| Passkey registered with Touch ID; account deployed with rule 0 Default = passkey + ML-DSA-44 | Touch ID (registration) · constructor | [`0f4451d2fe…`](https://stellar.expert/explorer/testnet/tx/0f4451d2feab0566c839e5bd402da59005a7989780e775d95641ad24f10416d2) |
| Funded with 100 test XLM | fee payer | [`c01c8b52d7…`](https://stellar.expert/explorer/testnet/tx/c01c8b52d7909175d6aa39b8170ac35ff85c19a2220375b374c9baafbbc00a62) |

**Scan & upgrade: existing passkey-only account upgraded in place (add → test → protect → tighten)** · account [`CDKZRRNAVLQPAQWT7HVRSJTQ75DH6MXLAONWU5B37MYPSEIW5CUDVZR5`](https://stellar.expert/explorer/testnet/contract/CDKZRRNAVLQPAQWT7HVRSJTQ75DH6MXLAONWU5B37MYPSEIW5CUDVZR5)

| Step | Authorization | Evidence |
|---|---|---|
| Passkey-only account deployed (rule 0 = passkey alone) | constructor | [`15f997d55d…`](https://stellar.expert/explorer/testnet/tx/15f997d55d997e449afe0aa6fc5224cf73820a01c3234fefad93c2c49465cb37) |
| Funded with 60 test XLM | fee payer | [`518e44b3c6…`](https://stellar.expert/explorer/testnet/tx/518e44b3c6d99b105feadb65fb23b0d60a7dab1137a3a5d93a1d407d874cf0ea) |
| Before the upgrade: the passkey alone moves 20 XLM | Touch ID only | [`85bbe83b3d…`](https://stellar.expert/explorer/testnet/tx/85bbe83b3db50c91a4ef7dd0e7e9fed456b86d9d68b2a53ef245f33e577f7be0) |
| First Add attempt: rejected in simulation with Error(Auth, InvalidInput). The Touch ID prompt was confirmed about 35 min after signing began, after the ~100-ledger signature validity had expired. Not submitted, no fee. | Touch ID (expired) | signed simulation, not submitted |
| Add: hybrid admin rule 1 (passkey + ML-DSA); old rule kept | Touch ID (existing passkey rule) | [`024bb88c8b…`](https://stellar.expert/explorer/testnet/tx/024bb88c8b82edcdbad32150883601ccd49047bc4ef6207f559c3879494044f3) |
| Test: corrupted ML-DSA signature refused | Touch ID + corrupted ML-DSA | signed simulation, not submitted |
| Test: real keys move 1 stroop through the new rule | Touch ID + ML-DSA | [`ce3171dace…`](https://stellar.expert/explorer/testnet/tx/ce3171dace482d9ec5125b841a396744172c7dfee15c97ce1d990e29f4ba6098) |
| Protect: add rule 2 "everyday" (passkey only, USD tier policy) | Touch ID + ML-DSA | [`bd8d19d93c…`](https://stellar.expert/explorer/testnet/tx/bd8d19d93c8e8db4072a93c9d1764df87fc9940ef678439ed5308da7af833c36) |
| Tighten: remove the old passkey-only admin rule 0 | Touch ID + ML-DSA | [`c28b917693…`](https://stellar.expert/explorer/testnet/tx/c28b917693d0dff12e0371343b54ac13fc9767e689b0efb7fa9065cad993f06d) |
| Guided demo 1: 5.2 XLM (≈ $0.60) within the allowance | Touch ID only (rule 2) | [`12a0f0f8b2…`](https://stellar.expert/explorer/testnet/tx/12a0f0f8b2e49c6626c4eb5b6213eca54af0c9b09ea7e315c83340615d01e12a) |
| Guided demo 2: 25.8 XLM (≈ $3.00) with the passkey alone; rejected with #5110 as expected | Touch ID only | signed simulation, not submitted |
| Guided demo 3: the same 25.8 XLM with passkey + ML-DSA | Touch ID + ML-DSA (rule 1) | [`2e5c4c2205…`](https://stellar.expert/explorer/testnet/tx/2e5c4c2205059a0b04e10c832297a0d6a04c17ccf45a5b3e69c4f34f23e9f676) |

Read on-chain after the run: rule 1 hybrid-admin (Default, passkey + ML-DSA) and rule 2 everyday (passkey + USD policy). Rule 0 is gone. Scanner: protected. Same address; balance 40 → 39.9999999 XLM before the payments.

| Upgrade steps | Before and after | Guided demo |
|---|---|---|
| ![](img/touchid-vercel-upgrade-steps.jpg) | ![](img/touchid-vercel-before-after.jpg) | ![](img/touchid-vercel-guided.jpg) |

## 2. Software passkey: recommended upgrade with the SDK (add → test → protect → tighten)

`sdk/examples/scan-upgrade-protect.mjs`, 2026-12-17. Signer: software P-256 passkey (in-memory). Account [`CCTPNMYXOTA75X3AGXNWZMJJYAVBQHZEIKK3ELZBFR7IRMXHS53USWQR`](https://stellar.expert/explorer/testnet/contract/CCTPNMYXOTA75X3AGXNWZMJJYAVBQHZEIKK3ELZBFR7IRMXHS53USWQR) starts passkey-only; the ML-DSA key is proven on-chain before the old passkey-only admin rule is removed. Sizes are signed envelopes; fees are what the network charged (the first write to new storage includes rent).

| Step | Expected | Result | Evidence | Size | Fee (XLM) |
|---|---|---|---|---|---|
| before: 20 XLM with the passkey alone | success | ✅ success | [`a0dd7c8ee2…`](https://stellar.expert/explorer/testnet/tx/a0dd7c8ee2c6bf669b230e84afdce5596eef07e19134cadde89320360ef4d747) | 1.7 kB | 0.1006 |
| add: Adds a rule; removes nothing. The old passkey-only rule keeps working. | success | ✅ success | [`5dde3a2ce0…`](https://stellar.expert/explorer/testnet/tx/5dde3a2ce0ea2b75d30e5a0f30762d151ee71f317be139209dcf0cb79ead1d5a) | 2.4 kB | 0.0619 |
| test: 1 stroop through the new rule with passkey + ML-DSA | success | ✅ success | [`42d902d5f6…`](https://stellar.expert/explorer/testnet/tx/42d902d5f6267a50ea15945765663f4cf3557d498616d06d274d1dab7b0cade8) | 5.6 kB | 0.0974 |
| test: same call with one flipped ML-DSA signature byte | rejected | ✅ rejected HostError: Error(Auth, InvalidAction) | signed simulation, not submitted |  |  |
| test: same call with a different ML-DSA key | #3002 | ✅ rejected #3002 | signed simulation, not submitted |  |  |
| protect: Passkey-only payments within the USD allowance. | success | ✅ success | [`9d7e9ea735…`](https://stellar.expert/explorer/testnet/tx/9d7e9ea73523d1d88ae362df6373a4735a520d213474aba23fcae89a7d4ccbd0) | 7.2 kB | 0.0747 |
| tighten: Removes passkey-only admin rule 0. Precondition checked: non-expiring Default rule 1 needs ML-DSA. | success | ✅ success | [`8828ab3adf…`](https://stellar.expert/explorer/testnet/tx/8828ab3adf34399b12f0e813e2de52498a2f6893c99679036ff59a4aee9c987f) | 5.3 kB | 0.0022 |
| small 5 XLM, passkey alone (everyday rule) | success | ✅ success | [`60b6884b0a…`](https://stellar.expert/explorer/testnet/tx/60b6884b0a64db0413f69389a60546cd88b80b7ad154d34af29904186afa6d4a) | 2.2 kB | 0.2208 |
| large 20 XLM, passkey alone (everyday rule) -> over allowance | #5110 | ✅ rejected #5110 | signed simulation, not submitted |  |  |
| large 20 XLM, passkey alone (hybrid rule) -> ML-DSA missing | #3002 | ✅ rejected #3002 | signed simulation, not submitted |  |  |
| large 20 XLM, passkey + ML-DSA | success | ✅ success | [`6b99c83c8d…`](https://stellar.expert/explorer/testnet/tx/6b99c83c8dd4aae2fbdf7b13120db236b4ac7f704f1287ae5df0b83b420f1ec6) | 5.6 kB | 0.0022 |
| re-add a passkey-only admin rule with the passkey alone -> refused | #3002 | ✅ rejected #3002 | signed simulation, not submitted |  |  |

| Scan | Scanner | Passkey alone: small / large / admin / code upgrade | Rules | Balance |
|---|---|---|---|---|
| before | ✅ unprotected (tested) | yes / yes / yes / yes | 0 | 100 XLM |
| after add (old passkey-only rule still active) | ✅ unprotected (tested) | yes / yes / yes / yes | 0, 1 | 80 XLM |
| upgraded | ✅ protected (tested) | yes / no / no / no | 1, 2 | 79.9999999 XLM |
| final | ✅ protected (tested) | yes / no / no / no | 1, 2 | 54.9999999 XLM |

## 3. Software passkey: adversarial configurations

`sdk/test/security-testnet.mjs`, 2026-12-17. Each account is a real OZ v0.8.0 account on testnet. The scanner runs **before** the attack; the attack is a real passkey-only transaction. The threshold policy is OpenZeppelin's v0.8.0 example, deployed as a test fixture at [`CD7GZSQVJ4LDDAFU2NFX6ROFW4MCQW35MSJ3PWVWWTJXWLNUUNWDEG7V`](https://stellar.expert/explorer/testnet/contract/CD7GZSQVJ4LDDAFU2NFX6ROFW4MCQW35MSJ3PWVWWTJXWLNUUNWDEG7V).

| Configuration | Passkey-alone attack | Scanner (before attack) | As expected |
|---|---|---|---|
| threshold policy 1-of-2 on a rule listing passkey + ML-DSA | succeeded (tx [`c4dc266035…`](https://stellar.expert/explorer/testnet/tx/c4dc2660353bc87a899a11a5a16e7489de78708bf4dc34a4d24fddd9fe1682bb)) | review — 1 rule(s) need manual review: 0. No active rule requires ML-DSA. | ✅ |
| leftover passkey-only Default rule next to the hybrid rule | succeeded (tx [`8cf65dd433…`](https://stellar.expert/explorer/testnet/tx/8cf65dd4330ce594fb3b8adbc8848b29f90679cc9d130e18a564339b822e89f5)) | unprotected — 1 rule(s) let a classical key act without ML-DSA and without a limit: 1. | ✅ |
| passkey-only rule scoped to the account itself (admin calls) | succeeded (tx [`090e3b6a02…`](https://stellar.expert/explorer/testnet/tx/090e3b6a024b07f6ed2a7829f73651f4dd71b3deee2338ab8b9d88f3475e191f)) | unprotected — 1 rule(s) let a classical key act without ML-DSA and without a limit: 1. | ✅ |
| control: hybrid admin rule + allowance rule only | refused #3002 | protected — no issues | ✅ |

**concurrent passkey-only payments, each 60% of the remaining allowance** (10.106833 XLM each, prepared against the same state, submitted together): success [`8b207ffa06…`](https://stellar.expert/explorer/testnet/tx/8b207ffa0630cf7361850b78e7a0f0f12e3edabf74769aff329f6b991761cacb) · failed on-chain [`9096d10d9e…`](https://stellar.expert/explorer/testnet/tx/9096d10d9e03807eaaba1738721b23aaae18768cd4f4681b79bb7ca814827a51) (transaction failed 9096d10d9e03807eaaba1). Afterwards $1.2 of $2 spent, 1 spend recorded — ✅ the allowance held.

### Nested calls (payments made inside another contract)

`sdk/test/nested-testnet.mjs`, 2026-12-17. A test-fixture contract (`contracts/test-forwarder`, deployed at [`CA6FMMVK7WB7J64XZVZFB6TAP4SSAGYAEK4HYPCQW7H444B63PXFQBWJ`](https://stellar.expert/explorer/testnet/contract/CA6FMMVK7WB7J64XZVZFB6TAP4SSAGYAEK4HYPCQW7H444B63PXFQBWJ)) moves the account's XLM from inside its own call. The SDK's signer refuses to sign such calls, so the test builds and signs the authorization entries itself, as a third-party dApp or an attacker could. Account [`CASXGHXJBUUICQ3EJ5MDCQWVJO52HYMK2HF2M7NZWDQIVU3XFLOJSO3E`](https://stellar.expert/explorer/testnet/contract/CASXGHXJBUUICQ3EJ5MDCQWVJO52HYMK2HF2M7NZWDQIVU3XFLOJSO3E): rule 0 passkey + ML-DSA, rule 1 passkey + $2 allowance.

| Case | Signers · rule ids | Result | Allowance used | As expected |
|---|---|---|---|---|
| nested transfer (auth rooted at transfer), passkey only, within allowance (4.2111804 XLM ≈ $0.5) | passkey (software) · [1] | success [`91f43a6bb8…`](https://stellar.expert/explorer/testnet/tx/91f43a6bb8ba9f51ba2c796218088c41cea1cf698645ab0a36ccf5c3bc2d0c44) | $0 → $0.5 | ✅ |
| nested transfer (auth rooted at transfer), passkey only, above remaining allowance (16.8447218 XLM ≈ $2) | passkey (software) · [1] | refused #5110 | $0.5 → $0.5 | ✅ |
| nested tree forward_authed -> transfer, passkey only, everyday rule for both contexts (0.842236 XLM ≈ $0.1) | passkey (software) · [1, 1] | refused #3002 | $0.5 → $0.5 | ✅ |
| nested tree forward_authed -> transfer, passkey only, admin rule for the outer call (0.842236 XLM ≈ $0.1) | passkey (software) · [0, 1] | refused #3002 | $0.5 → $0.5 | ✅ |
| nested tree forward_authed -> transfer, passkey + ML-DSA, admin rule (25.2670827 XLM ≈ $3) | passkey (software) + ml-dsa-44 · [0, 0] | success [`e9b4d606ba…`](https://stellar.expert/explorer/testnet/tx/e9b4d606ba614ab446cda35006059abd1397a968caed52c361ff4790d07bc394) | $0.5 → $0.5 | ✅ |

A transfer reached through another contract still arrives at the account as a `transfer` context, so the policy prices and counts it. If the account must also authorize the outer call, that context matches no passkey-only rule (#3002) unless ML-DSA signs too.

## 4. Software passkey: earlier direct upgrade, failure paths, lockout

`scripts/upgrade-existing-testnet.mjs`, 2026-12-17. **Earlier variant**: it adds the ML-DSA signer directly to the existing rule (`add_signer`), which makes ML-DSA mandatory before it has been tested. Stellar's guide recommends add → test → tighten instead (section 2), which the SDK and the web demo now use. This run remains evidence for interruption, failed second stage, wrong-key and key-rotation behaviour. Signer: software P-256 passkey (scripts/lib/hybrid.mjs softPasskey) — produces real WebAuthn assertions, but it is **not** a device. Account [`CAZQT2UAPK6R332OTJET437GJGJAOHKWJEOHVO2KJTXTIZIRD4KOB4GJ`](https://stellar.expert/explorer/testnet/contract/CAZQT2UAPK6R332OTJET437GJGJAOHKWJEOHVO2KJTXTIZIRD4KOB4GJ) starts passkey-only and is upgraded **without a new address or moving funds**; payments go to [`GAM4N7XJW4VEIUNQDYWJNWLZUQHIJZJDRT74U3UWWLD66C6CEGAM4MU7`](https://stellar.expert/explorer/testnet/account/GAM4N7XJW4VEIUNQDYWJNWLZUQHIJZJDRT74U3UWWLD66C6CEGAM4MU7).

| Phase | Step | Expected | Result | Evidence |
|---|---|---|---|---|
| before | large payment 20 XLM with the passkey alone (no protection yet) | success | ✅ success | [`7fb2e789a7…`](https://stellar.expert/explorer/testnet/tx/7fb2e789a7088b03e61f435f4628e31f9a7ffb6034380383984e0b268f121b3d) |
| stage 1 | add_signer(rule 0, ML-DSA-44) signed by the existing passkey | success | ✅ success | [`289d3375dd…`](https://stellar.expert/explorer/testnet/tx/289d3375dd5d84af7a5f6aca239d40b2ab1b3e23a955652a85265bd19531128c) |
| interrupted | retrying stage 1 after a lost confirmation (passkey + ML-DSA) -> DuplicateSigner, nothing added twice | Error(Contract, #3007) | ✅ rejected Error(Contract, #3007) | signed simulation, not submitted |
| interrupted | small payment 1 XLM with the passkey alone -> needs ML-DSA until stage 2 | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| interrupted | payment 1 XLM with passkey + ML-DSA still works (no lockout) | success | ✅ success | [`aaa82771bb…`](https://stellar.expert/explorer/testnet/tx/aaa82771bbdb38e79bb7c5f630ae7b455198b18cc02e0b6ad23e568763361a4f) |
| stage 2 failed | allowance rule with invalid policy params (max_price_age 0) -> policy refuses install | Error(Contract, #5102) | ✅ rejected Error(Contract, #5102) | signed simulation, not submitted |
| stage 2 failed | allowance rule signed by the passkey alone -> refused | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| stage 2 | add_context_rule "everyday" + USD policy with passkey + ML-DSA | success | ✅ success | [`5867054043…`](https://stellar.expert/explorer/testnet/tx/58670540435d9304516ec83be43d9ccc2c3f1b7a57810b9e71bb155f4385062f) |
| after | small payment 5 XLM with the passkey alone (everyday rule) | success | ✅ success | [`c19b28a257…`](https://stellar.expert/explorer/testnet/tx/c19b28a2570f3c3b3210bf02cee418b249f863ef2e4d3a04ac9debb7db0ad8c9) |
| after | large payment 20 XLM with the passkey alone on rule 0 -> needs ML-DSA | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| after | large payment 20 XLM with the passkey alone on the everyday rule -> over the USD allowance | Error(Contract, #5110) | ✅ rejected Error(Contract, #5110) | signed simulation, not submitted |
| after | large payment 20 XLM with passkey + ML-DSA | success | ✅ success | [`dcf4a26236…`](https://stellar.expert/explorer/testnet/tx/dcf4a26236ff3d1b49c5b00976ae4da6b80db6dc04d03a702b0f29744262978a) |
| after | remove the ML-DSA signer with the passkey alone -> refused | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| lockout | a different ML-DSA key cannot stand in for the registered one | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| rotation | add a new ML-DSA signer (passkey + current ML-DSA) | success | ✅ success | [`9166656ffe…`](https://stellar.expert/explorer/testnet/tx/9166656ffe66ee31962bf9a3cd80134ff1574b4734035f673265641d05aa1902) |
| rotation | remove the old ML-DSA signer (rule 0 now needs passkey + old + new) | success | ✅ success | [`dffa2a815b…`](https://stellar.expert/explorer/testnet/tx/dffa2a815b6636668f5a90d7c33061ca924d14268351d489ab36f6a080c81185) |
| rotation | old ML-DSA key no longer accepted | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| rotation | payment 2 XLM with passkey + rotated ML-DSA key | success | ✅ success | [`23f527d724…`](https://stellar.expert/explorer/testnet/tx/23f527d724f3726c9d524e250b4a3a1c402165c92be34e1abdf36c309969d7d7) |

On-chain scans of the same address after each phase (sdk/src/scanner.js); the balance always equals 100 XLM funded minus the payments that succeeded:

| Phase | Scanner | Passkey alone can: small / large payment / admin / code upgrade | Rules | Balance |
|---|---|---|---|---|
| before | ✅ unprotected | yes / yes / yes / yes | 1 | 100 XLM |
| interrupted after stage 1 | ✅ protected | no / no / no / no | 1 | 80 XLM |
| after failed stage 2 | ✅ protected | no / no / no / no | 1 | 79 XLM |
| upgraded | ✅ protected | yes / no / no / no | 2 | 79 XLM |
| after rotation | ✅ protected | yes / no / no / no | 2 | 52 XLM |

What this shows:
- **Interrupted upgrade** (stage 1 done, stage 2 not): safe but degraded — the passkey alone can do nothing, passkey + ML-DSA still works. Retrying stage 1 is refused (`DuplicateSigner`), so a lost confirmation cannot add the signer twice.
- **Failed stage 2** (invalid params, or passkey-only authorization): refused, rule count unchanged, retry succeeds.
- **Lockout**: after stage 1 every admin action needs the registered ML-DSA key; another key cannot stand in. If that key is lost, admin changes are impossible and only passkey payments within the allowance remain (none before stage 2). Keys can be **rotated** while still held (add new, remove old with passkey + old + new).

## 5. Software passkey: adaptive payments end to end

`scripts/e2e-testnet.mjs`, 2026-12-17. Smart account [`CC5NE3K6G6CZRGL4NBG6XVYTNQBNSQZBPF3UJK7UTPISZCJ6OEEZMFB4`](https://stellar.expert/explorer/testnet/contract/CC5NE3K6G6CZRGL4NBG6XVYTNQBNSQZBPF3UJK7UTPISZCJ6OEEZMFB4); recipient [`GDC7HIKHUT5U5X4UTEWM6HFKIMREXU77M2FHPMB5JLRXVADKLOERVYK3`](https://stellar.expert/explorer/testnet/account/GDC7HIKHUT5U5X4UTEWM6HFKIMREXU77M2FHPMB5JLRXVADKLOERVYK3). Passkey allowance $2 per rolling 24h.

| # | Scenario | Expected | Result | Evidence |
|---|---|---|---|---|
| 1 | auth digest: JS == account.auth_digest() | equal | ✅ equal | read-only call |
| 2 | admin add_context_rule with passkey only (rule 0) is rejected | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| 3 | admin add_context_rule "everyday" + USD policy with passkey + ML-DSA | success | ✅ success | [`8a99e0f40d…`](https://stellar.expert/explorer/testnet/tx/8a99e0f40d512cb5133cf79e5a3f6a3e3bda1903f0584c2316e1a5d3f4a5dbd6) |
| 4 | small payment 5 XLM, passkey only (everyday rule) | success | ✅ success | [`fbfd751094…`](https://stellar.expert/explorer/testnet/tx/fbfd7510945f21d599e2d81102a981b65cbc393d17fd355a0d7fe8b918710c39) |
| 5 | large payment 20 XLM, passkey only (everyday rule) -> daily USD limit | Error(Contract, #5110) | ✅ rejected Error(Contract, #5110) | signed simulation, not submitted |
| 6 | large payment 20 XLM, passkey only on hybrid rule 0 -> missing ML-DSA | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| 7 | large payment 20 XLM, ML-DSA only on hybrid rule 0 -> missing passkey | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| 8 | large payment 20 XLM, passkey + ML-DSA (hybrid rule 0) | success | ✅ success | [`741e0175ac…`](https://stellar.expert/explorer/testnet/tx/741e0175acfd43a8d53f64a4f0153f0d1a96ed8847b6bf7731396c000500c887) |
| 9 | split payment #1: 5 XLM passkey only | any | ✅ success | [`7e830811d8…`](https://stellar.expert/explorer/testnet/tx/7e830811d809f0728b9de4273a98bdf379ea5e33bfff2d62a9ec16a984d1c15c) |
| 10 | split payment #2: 5 XLM passkey only | any | ✅ success | [`7bd5064e17…`](https://stellar.expert/explorer/testnet/tx/7bd5064e17ce561dc6b593d3954a9e419685bc7c8fe3dd1fe27f1d1cd43c8a3c) |
| 11 | split payment #3: 5 XLM passkey only | any | ✅ rejected Error(Contract, #5110) | signed simulation, not submitted |
| 12 | splitting stops at the daily USD limit | stopped by #5110 | ✅ stopped after 2 more small payments | read-only call |
| 13 | approve() with passkey only (everyday rule) -> policy NotAllowed | Error(Contract, #5105) | ✅ rejected Error(Contract, #5105) | signed simulation, not submitted |
| 14 | remove_context_rule(1) with passkey only via everyday rule -> wrong context | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| 15 | upgrade() with passkey only on rule 0 -> rejected | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| 16 | execute(token.transfer) with passkey only via everyday rule -> wrong context | Error(Contract, #3002) | ✅ rejected Error(Contract, #3002) | signed simulation, not submitted |
| 17 | hybrid payment 1 XLM (to replay) | success | ✅ success | [`6cbc4b0cfb…`](https://stellar.expert/explorer/testnet/tx/6cbc4b0cfb53d26095d9b8eaa1ee03f1e56648010bc89d923bc2f305dba07ea1) |
| 18 | replay of the same signed auth entry -> nonce already used | Error(Auth, ExistingValue) | ✅ rejected Error(Auth, ExistingValue) | signed simulation, not submitted |

An identical run paying a fresh merchant wallet: `docs/e2e-testnet-2026-12-17-merchant.json`. ML-DSA cross-verification against Manatee's deployed verifier: `docs/cross-verify-testnet-2026-12-17.txt`.

## 7. Dual-limit policy v2 and multi-asset (v0.2.0 RC, 2026-12-18, software passkey)

Policy v2 [`CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32`](https://stellar.expert/explorer/testnet/contract/CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32) (Wasm `6a93bb99…`), deployed to a **new** address; v1 and every earlier contract unchanged. Deployment transactions and fees: `deployments/testnet-v2.json`. Fail-closed cases use the TEST-ONLY settable oracle [`CDR6YHSWFVDL53CD4I37XNEWPLC5ICOEV2Q5TK4DKR2ZJHOVWHND3L5F`](https://stellar.expert/explorer/testnet/contract/CDR6YHSWFVDL53CD4I37XNEWPLC5ICOEV2Q5TK4DKR2ZJHOVWHND3L5F), which the scanner never trusts. Reflector XLM price during the run: 0.1154 USD.

Accounts: A (Reflector) `CD6ZOXLHSFVVRHD2RXG5AFT2CCOKNTIHHGYOHAKTZGEMGWN5ISLRRLM7` · B (test oracle) `CB3I2C6WQITDNHRR7ZEEQMGAOJIECK46W5VJ6WHD3O7TBYKGSCQ7WSQ5` · C (v1 + v2) `CDBGUZWTS6ZPGADCNLMHMPD3HLNHH4N74ISH3JMPJSHI54ITP5DYS7DZ`. Extra error codes: 5104 `LimitMismatch` · 5107 `PriceUnavailable` · 5109 `StalePrice` · 5114 `UnitLimitExceeded` · 5115 `PriceOutOfBounds`.

| # | Check | Result | Evidence | Fee / envelope |
|---|---|---|---|---|
| 1 | A: install v2 rule (Reflector, 1 USD/24h, 20 XLM/24h, band 0.01–10 USD) | ✅ | [`0298addd58…`](https://stellar.expert/explorer/testnet/tx/0298addd582c9bd7d0360580d40bc408f6aa10bccc45e823d4df7a1fe90f9992) | 0.1089 XLM / 7808 B |
| 2 | A: 3.4 XLM (≈0.4 USD) with the passkey alone (within both limits) | ✅ | [`38d71f675b…`](https://stellar.expert/explorer/testnet/tx/38d71f675b0c462719c7ff32e531fd818b99441ecb7aac2185c336c2cce8e027) | 0.3521 XLM / 2360 B |
| 3 | A: second 3.4 XLM with the passkey alone (≈0.8 USD cumulative) | ✅ | [`412d23a38d…`](https://stellar.expert/explorer/testnet/tx/412d23a38da46a9db3af8a879812f0996700ba3ca449eff8bc921da6a5bf1489) | 0.0435 XLM / 2360 B |
| 4 | A: third 3.4 XLM with the passkey alone: split payments cannot pass the cumulative USD limit | ✅ | rejected #5110 (signed simulation, not submitted) |  |
| 5 | A: the same 3.4 XLM with passkey + ML-DSA (hybrid rule) | ✅ | [`7c35ccf097…`](https://stellar.expert/explorer/testnet/tx/7c35ccf0975268ce4edfa764964d4a7676cf611b6a86f42f945ec9ceeeade549) | 0.0022 XLM / 5748 B |
| 6 | A: hybrid payment did not consume the allowance | ✅ | spent 0.7847834 USD in 2 spends |  |
| 7 | B: install v2 rule (TEST oracle, 100 USD/24h, 5 XLM/24h) | ✅ | [`0d3df94624…`](https://stellar.expert/explorer/testnet/tx/0d3df94624b22aa8aa3c6635b285fe8da6c823a0329723bfd57e7c2b194bb99f) | 0.1089 XLM / 7892 B |
| 8 | B: 2 XLM with the passkey alone | ✅ | [`37a5b3b293…`](https://stellar.expert/explorer/testnet/tx/37a5b3b2938d4c6e6a09f89967ded00742acdeab62fbd18e3a4d1514a1280a74) | 0.3521 XLM / 2444 B |
| 9 | B: oracle reports a wrong LOW price (0.01 USD, inside the band): 4 XLM still refused by the unit cap | ✅ | rejected #5114 (signed simulation, not submitted) |  |
| 10 | B: the same 4 XLM with passkey + ML-DSA | ✅ | [`77dead710e…`](https://stellar.expert/explorer/testnet/tx/77dead710ef0339dfe515990c054ee0a04eaa76cc5b157569a2f31c01734aa1d) | 0.0022 XLM / 5748 B |
| 11 | B: price 20 USD is outside the 0.01–10 band: refused | ✅ | rejected #5115 (signed simulation, not submitted) |  |
| 12 | B: price 1000 s old (max 300): refused | ✅ | rejected #5109 (signed simulation, not submitted) |  |
| 13 | B: no price: refused | ✅ | rejected #5107 (signed simulation, not submitted) |  |
| 14 | B: fresh price again: 1 XLM with the passkey alone | ✅ | [`ee29b14ea6…`](https://stellar.expert/explorer/testnet/tx/ee29b14ea603113b53c9dd2cbe8f23a2d5fea71fd440251ba261d2ce777e59f3) | 0.0435 XLM / 2444 B |
| 15 | B: refused attempts consumed nothing (units spent = 2 + 1) | ✅ | units spent 3/5 |  |
| 16 | B: second v2 rule for XLM with a DIFFERENT unit limit is refused (limits must match) | ✅ | rejected #5104 (signed simulation, not submitted) |  |
| 17 | B: second v2 rule for XLM with the same limits (shares the budgets) | ✅ | [`7c6b7f5df7…`](https://stellar.expert/explorer/testnet/tx/7c6b7f5df7a066359ad680ecfe865856c7cba8ab3dad80677e7c9947ff930795) | 0.0796 XLM / 7892 B |
| 18 | B: 2.5 XLM through the SECOND rule: refused, the shared unit budget has 2 left | ✅ | rejected #5114 (signed simulation, not submitted) |  |
| 19 | B: two rules, one unit budget | ✅ | rules 2, limit 5 |  |
| 20 | B: concurrent payments (1.5 + 1.5 XLM, 2 left): exactly one lands, the other fails on-chain | ✅ | [{"outcome":"failed on-chain","hash":"3992282f6e50e8bada5c827878c11719d2f13ad322bcdada7ecee8265c4faa59","error |  |
| 21 | B: the failed concurrent transaction consumed no allowance (units spent = 3 + 1.5) | ✅ | units spent 4.5/5 |  |
| 22 | B: XLM rule cannot move USDC — NOT PROVEN in this run: without a USDC balance the token contract failed (#10) before authorization; re-run after USDC funding | ⏸ deferred |  |  |
| 23 | B: installing a rule for an asset the oracle does not price is refused | ✅ | rejected #5107 (signed simulation, not submitted) |  |
| 24 | B: scanner does not trust the settable test oracle (authorization review) | ✅ |  |  |
| 25 | C: install v1 USD rule (1 USD/24h) | ✅ | [`809e18e784…`](https://stellar.expert/explorer/testnet/tx/809e18e784129ab4de8c65fe7a9c415b12bc673c8bd32b3b6e7c175dd3262c32) | 0.0859 XLM / 7388 B |
| 26 | C: planner refuses to add v2 next to v1 (limits would add up) | ✅ | manual review needed: rule(s) 2 (policy v1) already grant a classical-only allowance; adding another would add |  |
| 27 | C: (manual, bypassing the planner) also install a v2 rule, 1 USD/24h | ✅ | [`9c20ced41b…`](https://stellar.expert/explorer/testnet/tx/9c20ced41bc0ce5cbae65d5b6536c3431bea21ff056974abbb2341a01bfada25) | 0.1065 XLM / 7808 B |
| 28 | C: 6.9 XLM (≈0.8 USD) via the v1 rule | ✅ | [`6026e5601f…`](https://stellar.expert/explorer/testnet/tx/6026e5601ff83428713ab12398a0d15fd32e4c520742c11f51064430df7a2019) | 0.2557 XLM / 2212 B |
| 29 | C: 6.9 XLM (≈0.8 USD) via the v2 rule: separate budgets, so the classical signer reaches ≈1.6 USD | ✅ | [`afd3caf6fb…`](https://stellar.expert/explorer/testnet/tx/afd3caf6fb882a5aa898c4c3b920eb443ca2daeb5f9e2e2015dba34ca9e37132) | 0.3523 XLM / 2360 B |
| 30 | C: scanner flags mixed v1 + v2 allowance rules (authorization review) | ✅ | Classical-only rules use 2 different allowance policies (v1 + v2): their budgets are separate, so the limits a |  |
| 31 | C: migration plan removes old allowance rules first | ✅ | migrate-remove 2, migrate-add |  |

Concurrency (two payments prepared against the same state, submitted together): failed on-chain [`3992282f6e…`](https://stellar.expert/explorer/testnet/tx/3992282f6e50e8bada5c827878c11719d2f13ad322bcdada7ecee8265c4faa59); success [`e0a1271d33…`](https://stellar.expert/explorer/testnet/tx/e0a1271d33a691bb63efafa55e808280753e33e0c227c8e980c1137a82737e93).

**Rolling-window expiry on testnet:** verified on 2026-12-19. Both spends of account A, recorded at 2026-12-18T13:12:00Z, no longer count: spent 0 USD, remaining 1 of 1 USD (read-only check). See 7.4 for a payment after 24 h.
**Archived storage:** not reproducible on testnet in a day (persistent TTLs are long); covered by the unit test `archival_does_not_reset_the_budgets` (CAP-0066 restores archived entries automatically, so the history is kept).

### 7.5 USDC with real testnet transfers (2026-12-19)

Circle's official testnet USDC, bought with test XLM on the testnet exchange. These runs complete the rows marked "deferred" in this section.
Keys were software keys, never Touch ID. This is testnet money without value, not a production USDC test.

| What was tested | Result | Report |
|---|---|---|
| Policy v2: shared USD budget across XLM and USDC, caps, overspend, 0.90 de-peg refused, hybrid payment | 19/19 | [usdc-dual-limit-testnet.json](v030/usdc-dual-limit-testnet.json) |
| Policy v2 suite, including "the XLM rule cannot move USDC" (#3002) | 31/31 | [v2-policy-testnet-2026-12-19.json](v030/v2-policy-testnet-2026-12-19.json) |
| Agent policy v7: an agent pays in USDC, is refused above its limits, for another payee and for another asset; the owner approves 1.5 USDC | as expected | [usdc-testnet.json](v030/usdc-testnet.json) |
| x402: an agent buys a report for 0.1 USDC ([`a6e696c2…`](https://stellar.expert/explorer/testnet/tx/a6e696c26ce5fed10c6de8920563c329fb47e4f0bfee123fc3d9c279b1ce35aa)) | paid and delivered | same report |
| Web app: USDC payment, refusal at the cap, hybrid payment, driven in Chrome with a virtual authenticator | 4/4 | [web-usdc-testnet.json](v030/web-usdc-testnet.json) |

### 7.1 XLM + USDC (`docs/multi-asset-testnet-2026-12-18.json`)

Reflector during the run: XLM 0.1153 USD, USDC 0.99972 USD. USDC holder `GBZNNFC4MDZWWCBGGAL4WM5H7UKLDBX5IZKQM5KLSUUEJA4Z64GPWBT2` balance 0 → USDC transfers **deferred**, never counted as passed.

| # | Check | Result | Evidence | Fee / envelope |
|---|---|---|---|---|
| 1 | Reflector testnet prices USDC (not assumed 1 USD) inside the 0.95–1.05 band | ✅ | 0.99972458983891 |  |
| 2 | Circle testnet USDC contract reports 7 decimals | ✅ |  |  |
| 3 | M: install v2 XLM rule (shared 2 USD/24h, 20 XLM/24h, band 0.01–10) | ✅ | [`219a821916…`](https://stellar.expert/explorer/testnet/tx/219a8219160c4892c48b573602d9e0eec322107763b081f91a5844cef50ff3a5) | 0.1092 XLM / 7816 B |
| 4 | M: install v2 USDC rule (shared 2 USD/24h, 5 USDC/24h, band 0.95–1.05) | ✅ | [`05dcf24fbf…`](https://stellar.expert/explorer/testnet/tx/05dcf24fbf53a6153aea7fee027579785dd00fc65120117bd1653f4d298b2104) | 0.0985 XLM / 7824 B |
| 5 | M: one shared USD budget for both rules, separate unit budgets | ✅ | usd rules 2, XLM 20, USDC 5 |  |
| 6 | M: 1 USDC is charged at the oracle price, rounded up (not a fixed 1 USD) | ✅ | 0.9997246 USD |  |
| 7 | M: scanner validates both rule configurations (USDC marked experimental) | ✅ | protected |  |
| 8 | DEFERRED (no testnet USDC): M: USDC + XLM spends share one USD budget | ⏸ deferred |  |  |
| 9 | DEFERRED (no testnet USDC): M: cross-asset overspend refused (#5110) | ⏸ deferred |  |  |
| 10 | DEFERRED (no testnet USDC): M: hybrid USDC payment | ⏸ deferred |  |  |
| 11 | DEFERRED (no testnet USDC): S: stablecoin de-peg 0.90 refused (#5115) | ⏸ deferred |  |  |
| 12 | DEFERRED (no testnet USDC): S: XLM unaffected by USDC de-peg | ⏸ deferred |  |  |

### 7.2 Security review follow-ups

`docs/approvals-testnet-2026-12-18.json` (13/13: pre-upgrade approval survives, detected, passkey-alone revoke refused via both rules, revoked with passkey + ML-DSA) · `docs/stages-testnet-2026-12-18.json` (12/12: rule added between stages refused, evidence for another account, rule or key refused on-chain) · `docs/interop-manatee-testnet-2026-12-18.json` (Manatee's verifier in the hybrid rule).

### 7.3 v2 in the web app (`docs/web-v2-lifecycle-2026-12-18.json`)

Local build of this branch, driven through the UI by Playwright with Chrome's **virtual authenticator** (software
passkey, not a device), Stellar testnet, 2026-12-18T14:51 UTC: **22/22 as expected** (second run, final build).
Accounts: A `CAGGML3PIOGGS43ACXGWCQWNDJT3QVBQKRO6LXM3X3V2UUDRY4YIUIPQ` (new, v2), B `CBYKRTUW6VSSVUDNBWV6KPXVHBS2ZW25KHHIUH5EJOH6WNZXFMISDQZJ` (v1, migration blocked), C `CBOPNTV6E6STU3AQAXVNQEZNC6SOPTZNODOF4SMMP5OJQE2QDWUZI5WD`
(v1 → v2), D `CBXDTBJ467OFK2LF6IB774FJOTVXZAWA6IM3JAN5QR3NKIPRVMSYA2HV` (passkey-only upgraded to v2). Transaction hashes for each account are in the report.

| Step | Result |
|---|---|
| A: new account, v2 enabled from the UI (XLM + USDC rules, shared 2 USD, caps 10 XLM / 1 USDC) | PASS |
| A: dashboard shows per-token caps and oracle health | PASS |
| A: 2 XLM with the passkey alone (preview said passkey only) | PASS |
| A: 9 XLM (≈1 USD, inside the USD allowance) previewed as ML-DSA because of the XLM cap | PASS |
| A: same 9 XLM forced with the passkey alone → refused #5114 in simulation (not submitted) | PASS |
| A: USDC payment disabled: account holds no testnet USDC (experimental, not claimed) | PASS |
| A: limit change refused while the window holds spends (budget-reset guard, no transaction) | PASS |
| A: guided scenario unit-cap | PASS |
| A: guided scenario admin | PASS |
| B: v1 still supported: new account with the USD-only policy | PASS |
| B: v1 payment with the passkey alone | PASS |
| B: migration v1 → v2 refused while v1 holds spends; no rule removed, still v1 | PASS |
| C: account starts on v1 | PASS |
| C: migration offered (window empty), never automatic | PASS |
| C: migrated v1 → v2 (remove v1 first, then add v2; spend events re-checked before the add) | PASS |
| C: payment under v2 after migration | PASS |
| D: upgrade step create | PASS |
| D: upgrade step add | PASS |
| D: upgrade step test | PASS |
| D: upgrade step protect | PASS |
| D: upgrade step tighten | PASS |
| D: upgraded account scans as rules protected with policy v2 (approvals not searched in a quick scan) | PASS |

### 7.4 Rolling window (verified 2026-12-19)

Fixture `CA2MND42MFFWXUHORTINAWN7E4O32NNFR5STJGNEKDV5M5IL2UY4YZVJ` (`docs/v2-rolling-window-2026-12-18.json`): v2 rule with a 5 XLM cap, 4.5 XLM spent by the
passkey alone (tx `c084da1754a94488c5004d7c2fd7f7d275a6b928dcb9988d88c34c0bb6209ff7`), 1 XLM more refused with #5114 inside the window.
Verification (a real passkey-only 4.5 XLM payment that only fits once the old spend left the window) is possible
after 2026-12-19T14:33:40.000Z (15:33 CET): `sh scripts/check-rolling-window.sh`. **Run at 2026-12-19 14:34 UTC: PASS.** The old spend no longer counts, 4.5 XLM passkey-only is accepted again ([transaction](https://stellar.expert/explorer/testnet/tx/9163e7ee4b0257da128550755745d81f256b8d3f679b5dfa3357d80eecff070f)), and 1 XLM more is refused (#5114). The clock was not advanced. First factor: a software key.

## 6. Local tests

- `cargo test` in `contracts/ml-dsa-verifier` (6), `contracts/usd-tier-policy` (18) and `contracts/dual-limit-policy` (24)
- `node scripts/test-planner.mjs` (29), `node scripts/test-discovery.mjs` (6, fake RPC: contiguous approval coverage, retries, cancellation)
- `node scripts/test-scanner.mjs` (37 scanner cases, including trust evidence and the authorization/approvals split; wrong upgrade order, add-test-tighten midway, leftover and self-scoped admin rules, threshold and other unknown policies, unknown verifiers, delegated signers, unreadable and expiring rules)
- `cd sdk && npm run typecheck`: `index.d.ts` and a TypeScript consumer compile with TypeScript 5.9.3 (`npm run consumer` runs it read-only against testnet)
- Policy unit tests cover allowance boundaries (exactly at the limit passes, one stroop more fails), rounding up, overflow, rolling-window expiry, splitting, missing/zero/negative/future/stale prices, non-transfer calls and the history cap.

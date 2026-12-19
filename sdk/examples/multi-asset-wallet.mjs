// Multi-asset wallet integration (testnet): upgrade an existing passkey-only OZ account to
// passkey + ML-DSA with the dual-limit v2 policy, add USDC to the same shared USD allowance, then pay.
//   node examples/multi-asset-wallet.mjs        (Friendbot only; no keys needed; software passkey, not a device)
// A real wallet replaces softwarePasskey() with its WebAuthn signer and keeps the ML-DSA seed in secure storage.
import { TESTNET_CONTRACTS as C, V2_ASSETS, inspectAccount, planUpgrade, assertPlanCurrent, testEvidence, verifyTestEvidence,
  dualLimitParams, allowanceRuleArgs, getAllowance, getUnitAllowance } from '../src/index.js';
import { Address, nativeToScVal } from '@stellar/stellar-sdk';
import { setup, softwarePasskey, randomMldsa, deployAccount } from '../test/lib/harness.mjs';

const { feePayer, client } = await setup();
const passkey = softwarePasskey(), mldsa = randomMldsa();
const { account } = await deployAccount(client, feePayer, [passkey], 50n); // stands in for the user's existing account
console.log('existing passkey-only account', account);
const signersFor = (names) => names.map((n) => (n === 'passkey' ? passkey : mldsa));
const send = (step) => client.invokeAsAccount({ feePayer, account, ...step, signers: signersFor(step.signers) });

// Shared limit: 25 USD per rolling 24 h across all assets. Per-token caps: 20 XLM, 20 USDC.
const params = (sym, units) => dualLimitParams({ oracle: C.reflector, token: V2_ASSETS[sym].token, asset: sym, dailyLimitUsd: 25, dailyLimitUnits: units, priceBandUsd: V2_ASSETS[sym].band });

// 1. Upgrade (add -> test -> protect -> tighten), re-planned from chain state after every step.
let evidence;
for (;;) {
  const insp = await inspectAccount(client, account, { mode: 'quick', token: C.xlm });
  const [step] = planUpgrade(insp, { passkey, mldsa, token: C.xlm, policy: C.dualLimitPolicy, params: params('XLM', 20), testEvidence: evidence, testRecipient: feePayer.publicKey() });
  if (!step) break;
  await assertPlanCurrent(client, account, step); // refuse if the rules changed since planning
  const r = await send(step);
  console.log(`${step.step.padEnd(8)} ${r.hash}  ${step.note}`);
  if (step.step === 'test') { evidence = testEvidence({ account, ruleId: step.ruleIds[0], signers: [passkey, mldsa], hash: r.hash }); await verifyTestEvidence(client, evidence); }
}

// 2. Add USDC under the same v2 policy: it joins the shared USD budget, with its own unit cap. Needs passkey + ML-DSA.
let insp = await inspectAccount(client, account, { mode: 'quick', token: C.xlm });
const hybrid = insp.rules.find((r) => r.name === 'hybrid-admin').id;
const usdc = await send({ contractId: account, fn: 'add_context_rule', ruleIds: [hybrid], signers: ['passkey', 'mldsa'],
  args: allowanceRuleArgs({ token: C.usdc, everydaySigner: passkey, policy: C.dualLimitPolicy, params: params('USDC', 20), name: 'everyday-usdc' }) });
console.log('add USDC', usdc.hash);

// 3. Quick scan (rules only) vs deep scan (also recent token approvals).
insp = await inspectAccount(client, account, { mode: 'deep', token: C.xlm });
console.log(`rules: ${insp.scan.authorization} · approvals: ${insp.scan.approvals.coverage} · overall: ${insp.scan.status}`);
for (const [id, c] of Object.entries(insp.trust.policyConfigs)) console.log(`  rule ${id} ${c.units?.symbol}: ${c.ok ? 'valid' : c.problems.join('; ')} · price ${c.price?.usd} USD (${c.price?.ageSeconds} s) · ${c.notes.join(' · ')}`);

// 4. Pay: small XLM with the passkey alone; above the cap the wallet must ask for ML-DSA too.
const everydayXlm = insp.rules.find((r) => r.name === 'everyday').id;
const pay = (xlm, ruleId, signers) => send({ contractId: C.xlm, fn: 'transfer', ruleIds: [ruleId], signers,
  args: [new Address(account).toScVal(), new Address(feePayer.publicKey()).toScVal(), nativeToScVal(BigInt(xlm * 1e7), { type: 'i128' })] });
console.log('5 XLM, passkey alone:', (await pay(5, everydayXlm, ['passkey'])).hash);
try { await pay(25, everydayXlm, ['passkey']); console.log('UNEXPECTED: 25 XLM passed'); process.exitCode = 1; }
catch (e) { const ok = e.codes?.includes(5114); console.log(`25 XLM, passkey alone: refused #${e.codes?.join(',#')} ${ok ? '(XLM unit cap: 5 + 25 > 20)' : 'UNEXPECTED reason'}`); if (!ok) process.exitCode = 1; }
console.log('25 XLM, passkey + ML-DSA (hybrid rule, outside the allowance):', (await pay(25, hybrid, ['passkey', 'mldsa'])).hash);
console.log('shared USD:', await getAllowance(client, C.dualLimitPolicy, account));
console.log('XLM units:', await getUnitAllowance(client, C.dualLimitPolicy, account, C.xlm));

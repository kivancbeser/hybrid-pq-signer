// Testnet: dual-limit policy v2 (shared rolling-24h USD allowance + per-token unit cap + price band).
// Two oracles are used on purpose:
//   - Reflector (real feed) for the normal flows;
//   - the TEST-ONLY settable oracle fixture (deployments/testnet-v2.json) to force wrong, stale,
//     missing and out-of-band prices. Accounts using it are never trusted by the scanner.
//   node test/v2-testnet.mjs      REPORT=path.json to save
import { readFileSync, writeFileSync } from 'node:fs';
import { xdr, Address, nativeToScVal, Keypair } from '@stellar/stellar-sdk';
import { TESTNET_CONTRACTS as C, signerScVal, u32, dualLimitParams, usdPolicyParams, allowanceRuleArgs, getAllowance, getUnitAllowance,
  inspectAccount, planUpgrade, planPolicyMigration, TxError } from '../src/index.js';
import { loadHolder, usdcBalance } from './usdc-holder.mjs';
import { setup, friendbot, softwarePasskey, randomMldsa, deployAccount, recorder, XLM } from './lib/harness.mjs';

const dep = JSON.parse(readFileSync(new URL('../../deployments/testnet-v2.json', import.meta.url)));
const V2 = dep.dualLimitPolicy.address, TORACLE = dep.testOracle.address;
const report = { date: new Date().toISOString(), network: 'testnet', policyV2: V2, testOracle: TORACLE, signer: 'software P-256 passkey (in-memory), not a device', steps: [], accounts: {} };
const run = recorder(report);
const check = (label, cond, detail = '') => { report.steps.push({ label, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`); };

const { feePayer, client } = await setup();
const feePayer2 = Keypair.random(); await friendbot(feePayer2.publicKey());
const sym = (s) => xdr.ScVal.scvSymbol(s);
const other = (a) => xdr.ScVal.scvVec([sym('Other'), sym(a)]);
const i128 = (v) => nativeToScVal(v, { type: 'i128' });
const xlm = (n) => BigInt(Math.round(n * 1e7));

// --- test oracle helpers (anyone can set prices: that is the point of the fixture)
const ORACLE_DEC = 14;
async function setPrice(asset, usd, ageSeconds = 0) {
  const now = Math.floor(Date.now() / 1000);
  const price = usd == null ? xdr.ScVal.scvVoid() : i128(BigInt(Math.round(usd * 1e7)) * 10n ** BigInt(ORACLE_DEC - 7));
  const ts = nativeToScVal(ageSeconds ? now - ageSeconds : 0, { type: 'u64' });
  return client.sendOp(feePayer, (await import('@stellar/stellar-sdk')).Operation.invokeContractFunction({ contract: TORACLE, function: 'set', args: [other(asset), price, ts] }));
}
/** Sends `amount` test USDC from the Keychain-held holder to `to`; false when no USDC is available. */
async function fundUsdc(to, amount) {
  const holder = loadHolder();
  if (!holder || Number(await usdcBalance(holder.publicKey()) ?? 0) < amount) return false;
  const { Operation } = await import('@stellar/stellar-sdk');
  await client.sendOp(holder, Operation.invokeContractFunction({ contract: C.usdc, function: 'transfer', args: [new Address(holder.publicKey()).toScVal(), new Address(to).toScVal(), i128(xlm(amount))] }));
  return true;
}
const reflectorXlm = async () => { const p = await client.view(C.reflector, 'lastprice', [other('XLM')]); return Number(p.price) / 1e14; };

// --- account: Default hybrid admin rule only, then allowance rules added with passkey + ML-DSA
async function hybridAccount(name, fund = 60n) {
  const passkey = softwarePasskey(), mldsa = randomMldsa();
  const { account } = await deployAccount(client, feePayer, [passkey], fund);
  const as = (o, fp = feePayer) => client.invokeAsAccount({ feePayer: fp, account, ...o });
  const add = await as({ contractId: account, fn: 'add_context_rule', signers: [passkey], ruleIds: [0],
    args: [xdr.ScVal.scvVec([sym('Default')]), xdr.ScVal.scvString('hybrid-admin'), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([signerScVal(passkey), signerScVal(mldsa)]), xdr.ScVal.scvMap([])] });
  await as({ contractId: account, fn: 'remove_context_rule', signers: [passkey, mldsa], ruleIds: [1], args: [u32(0)] });
  report.accounts[name] = account; console.log(`account ${name}: ${account} (hybrid admin rule 1, add tx ${add.hash})`);
  const A = { account, passkey, mldsa, as, hybrid: 1,
    addAllowance: async (label, policy, params, expect = 'success') => {
      const r = await run(label, () => as({ contractId: account, fn: 'add_context_rule', signers: [passkey, mldsa], ruleIds: [1], args: allowanceRuleArgs({ token: C.xlm, everydaySigner: passkey, policy, params }) }), expect);
      return r ? Number((await import('@stellar/stellar-sdk')).scValToNative(r.result).id) : null;
    },
    pay: (label, amount, ruleId, { hybrid = false, expect = 'success', token = C.xlm, fp } = {}) => run(label, () => as({ contractId: token, fn: 'transfer',
      signers: hybrid ? [passkey, mldsa] : [passkey], ruleIds: [hybrid ? 1 : ruleId],
      args: [new Address(account).toScVal(), new Address(token === C.usdc ? loadHolder().publicKey() : feePayer.publicKey()).toScVal(), i128(amount)] }, fp), expect),
  };
  return A;
}

// ================================================================ A: real Reflector feed
const px = await reflectorXlm();
report.reflectorXlmUsd = px; console.log('Reflector XLM/USD', px);
const A = await hybridAccount('A-reflector');
const rA = await A.addAllowance('A: install v2 rule (Reflector, 1 USD/24h, 20 XLM/24h, band 0.01–10 USD)', V2,
  dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: 1, dailyLimitUnits: 20, priceBandUsd: [0.01, 10], maxPriceAge: 900 }));
const chunk = Math.floor((0.4 / px) * 10) / 10; // ≈ 0.4 USD per payment
await A.pay(`A: ${chunk} XLM (≈0.4 USD) with the passkey alone (within both limits)`, xlm(chunk), rA);
await A.pay(`A: second ${chunk} XLM with the passkey alone (≈0.8 USD cumulative)`, xlm(chunk), rA);
await A.pay(`A: third ${chunk} XLM with the passkey alone: split payments cannot pass the cumulative USD limit`, xlm(chunk), rA, { expect: '#5110' });
await A.pay(`A: the same ${chunk} XLM with passkey + ML-DSA (hybrid rule)`, xlm(chunk), rA, { hybrid: true });
const aBud = await getAllowance(client, V2, A.account);
check('A: hybrid payment did not consume the allowance', Math.abs(aBud.spentUsd - 2 * chunk * px) < 0.05 && aBud.spends.length === 2, `spent ${aBud.spentUsd} USD in ${aBud.spends.length} spends`);
report.rollingWindow = { account: A.account, spends: aBud.spends, checkAfter: new Date((aBud.spends[0].timestamp + 86400) * 1000).toISOString() };

// ================================================================ B: settable TEST oracle (fail-closed cases)
await setPrice('XLM', px);
const B = await hybridAccount('B-test-oracle');
const pB = dualLimitParams({ oracle: TORACLE, token: C.xlm, asset: 'XLM', dailyLimitUsd: 100, dailyLimitUnits: 5, priceBandUsd: [0.01, 10], maxPriceAge: 300 });
const rB = await B.addAllowance('B: install v2 rule (TEST oracle, 100 USD/24h, 5 XLM/24h)', V2, pB);
await B.pay('B: 2 XLM with the passkey alone', xlm(2), rB);
await setPrice('XLM', 0.01);
await B.pay('B: oracle reports a wrong LOW price (0.01 USD, inside the band): 4 XLM still refused by the unit cap', xlm(4), rB, { expect: '#5114' });
await B.pay('B: the same 4 XLM with passkey + ML-DSA', xlm(4), rB, { hybrid: true });
await setPrice('XLM', 20);
await B.pay('B: price 20 USD is outside the 0.01–10 band: refused', xlm(0.5), rB, { expect: '#5115' });
await setPrice('XLM', px, 1000);
await B.pay('B: price 1000 s old (max 300): refused', xlm(0.5), rB, { expect: '#5109' });
await setPrice('XLM', null);
await B.pay('B: no price: refused', xlm(0.5), rB, { expect: '#5107' });
await setPrice('XLM', px);
await B.pay('B: fresh price again: 1 XLM with the passkey alone', xlm(1), rB);
const u1 = await getUnitAllowance(client, V2, B.account, C.xlm);
check('B: refused attempts consumed nothing (units spent = 2 + 1)', u1.spent === 3, `units spent ${u1.spent}/${u1.limit}`);

// multiple rules for the same asset share the budgets
await B.addAllowance('B: second v2 rule for XLM with a DIFFERENT unit limit is refused (limits must match)', V2,
  dualLimitParams({ oracle: TORACLE, token: C.xlm, asset: 'XLM', dailyLimitUsd: 100, dailyLimitUnits: 50, priceBandUsd: [0.01, 10], maxPriceAge: 300 }), '#5104');
const rB2 = await B.addAllowance('B: second v2 rule for XLM with the same limits (shares the budgets)', V2, pB);
await B.pay('B: 2.5 XLM through the SECOND rule: refused, the shared unit budget has 2 left', xlm(2.5), rB2, { expect: '#5114' });
const u2 = await getUnitAllowance(client, V2, B.account, C.xlm);
check('B: two rules, one unit budget', u2.rules === 2 && u2.limit === 5, `rules ${u2.rules}, limit ${u2.limit}`);

// concurrency: two payments prepared against the same state, each fitting alone, sent at once
const prep = (fp) => client.prepareAccountCall({ feePayer: fp, account: B.account, contractId: C.xlm, fn: 'transfer', signers: [B.passkey], ruleIds: [rB],
  args: [new Address(B.account).toScVal(), new Address(feePayer.publicKey()).toScVal(), i128(xlm(1.5))] });
const [p1, p2] = await Promise.all([prep(feePayer), prep(feePayer2)]);
const sent = await Promise.allSettled([client.submit(p1.tx, feePayer), client.submit(p2.tx, feePayer2)]);
const ok = sent.filter((x) => x.status === 'fulfilled'), bad = sent.filter((x) => x.status === 'rejected');
report.concurrency = sent.map((x) => x.status === 'fulfilled' ? { outcome: 'success', hash: x.value.hash, ledger: x.value.ledger, feeChargedStroops: x.value.feeChargedStroops } : { outcome: 'failed on-chain', hash: x.reason.hash, error: x.reason.message });
check('B: concurrent payments (1.5 + 1.5 XLM, 2 left): exactly one lands, the other fails on-chain', ok.length === 1 && bad.length === 1, JSON.stringify(report.concurrency));
const u3 = await getUnitAllowance(client, V2, B.account, C.xlm);
check('B: the failed concurrent transaction consumed no allowance (units spent = 3 + 1.5)', u3.spent === 4.5, `units spent ${u3.spent}/${u3.limit}`);

// unsupported token / unpriced asset
// Needs a real USDC balance: without one the token contract fails (#10/#13) BEFORE authorization, which proves nothing.
if (await fundUsdc(B.account, 1)) await B.pay('B: the XLM allowance rule cannot move USDC with the passkey alone (rule scope)', xlm(0.5), rB, { token: C.usdc, expect: '#3002' });
else report.steps.push({ label: 'B: XLM rule cannot move USDC — DEFERRED: no testnet USDC available (fund the holder from the Circle faucet)', pass: null, deferred: true });
await setPrice('NOPE', null);
await run('B: installing a rule for an asset the oracle does not price is refused', () => B.as({ contractId: B.account, fn: 'add_context_rule', signers: [B.passkey, B.mldsa], ruleIds: [1],
  args: allowanceRuleArgs({ token: C.xlm, everydaySigner: B.passkey, policy: V2, params: dualLimitParams({ oracle: TORACLE, token: C.xlm, asset: 'NOPE', dailyLimitUsd: 100, dailyLimitUnits: 5, priceBandUsd: [0.01, 10] }) }) }), '#5107');

const iB = await inspectAccount(client, B.account, { token: C.xlm, approvals: false });
check('B: scanner does not trust the settable test oracle (authorization review)', iB.scan.authorization === 'review' && iB.trust.policyConfigs[rB]?.problems.some((p) => /not a reviewed price feed/.test(p)));

// ================================================================ C: v1 + v2 side by side
const C1 = await hybridAccount('C-v1-plus-v2');
const r1 = await C1.addAllowance('C: install v1 USD rule (1 USD/24h)', C.usdTierPolicy, usdPolicyParams({ oracle: C.reflector, token: C.xlm, dailyLimitUsd: 1 }));
let iC = await inspectAccount(client, C1.account, { token: C.xlm, approvals: false });
try { planUpgrade(iC, { passkey: C1.passkey, mldsa: C1.mldsa, token: C.xlm, policy: V2, params: pB }); check('C: planner refuses to add v2 next to v1', false, 'no error'); }
catch (e) { check('C: planner refuses to add v2 next to v1 (limits would add up)', /already grant/.test(e.message), e.message.slice(0, 120)); }
const r2 = await C1.addAllowance('C: (manual, bypassing the planner) also install a v2 rule, 1 USD/24h', V2,
  dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: 1, dailyLimitUnits: 20, priceBandUsd: [0.01, 10] }));
const c = Math.floor((0.8 / px) * 10) / 10;
await C1.pay(`C: ${c} XLM (≈0.8 USD) via the v1 rule`, xlm(c), r1);
await C1.pay(`C: ${c} XLM (≈0.8 USD) via the v2 rule: separate budgets, so the classical signer reaches ≈1.6 USD`, xlm(c), r2);
iC = await inspectAccount(client, C1.account, { token: C.xlm, approvals: false });
check('C: scanner flags mixed v1 + v2 allowance rules (authorization review)', iC.scan.authorization === 'review' && iC.scan.issues.some((x) => /limits add up/.test(x)), iC.scan.issues.find((x) => /add up/.test(x)));
// Since the budget-reset guard (F14): with v1 spends in the window, migrating would erase them, so the plan is
// refused on live data. The removal order itself is covered by the unit tests and the web lifecycle (account C there).
let migErr = null; try { planPolicyMigration(iC, { passkey: C1.passkey, mldsa: C1.mldsa, token: C.xlm, toPolicy: V2, params: pB }); } catch (e) { migErr = e; }
check('C: migration refused while the v1 window holds spends (budget-reset guard on live budgets)', migErr?.code === 'BUDGET_RESET' && migErr.retryAfter > Date.now() / 1000, migErr ? migErr.message.slice(0, 160) : 'a plan was returned');

const failed = report.steps.filter((x) => x.pass === false).length, deferred = report.steps.filter((x) => x.deferred).length;
console.log(`\n${report.steps.length - failed - deferred}/${report.steps.length} as expected · ${deferred} deferred · ${failed} failed`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
process.exit(failed ? 1 : 0);

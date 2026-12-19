// Testnet: XLM + Circle testnet USDC under ONE shared USD allowance (dual-limit v2), each with its own unit cap.
// Parts that move USDC need a real testnet USDC balance (holder from test/usdc-holder.mjs: `buy`, or
// https://faucet.circle.com). Without it they are recorded as DEFERRED, never as passed.
//   node test/multi-asset-testnet.mjs      REPORT=path.json to save
import { readFileSync, writeFileSync } from 'node:fs';
import { xdr, Address, nativeToScVal, Operation, scValToNative } from '@stellar/stellar-sdk';
import { TESTNET_CONTRACTS as C, V2_ASSETS, signerScVal, u32, dualLimitParams, allowanceRuleArgs, getAllowance, getUnitAllowance, inspectAccount } from '../src/index.js';
import { loadHolder, usdcBalance } from './usdc-holder.mjs';
import { setup, softwarePasskey, randomMldsa, deployAccount, recorder } from './lib/harness.mjs';

const dep = JSON.parse(readFileSync(new URL('../../deployments/testnet-v2.json', import.meta.url)));
const V2 = dep.dualLimitPolicy.address, TORACLE = dep.testOracle.address;
const report = { date: new Date().toISOString(), network: 'testnet', policyV2: V2, usdc: C.usdc, signer: 'software P-256 passkey (in-memory), not a device', steps: [] };
const run = recorder(report);
const check = (label, cond, detail = '') => { report.steps.push({ label, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`); };
const defer = (label) => { report.steps.push({ label: `DEFERRED (no testnet USDC): ${label}`, pass: null, deferred: true }); console.log(`DEFER ${label}`); };
const units = (n) => BigInt(Math.round(n * 1e7));
const i128 = (v) => nativeToScVal(v, { type: 'i128' });
const other = (a) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(a)]);

const { feePayer, client } = await setup();
const price = async (oracle, a) => Number((await client.view(oracle, 'lastprice', [other(a)])).price) / 1e14;
const [pXlm, pUsdc] = await Promise.all([price(C.reflector, 'XLM'), price(C.reflector, 'USDC')]);
report.reflector = { XLM: pXlm, USDC: pUsdc }; console.log('Reflector XLM', pXlm, 'USDC', pUsdc);
check('Reflector testnet prices USDC (not assumed 1 USD) inside the 0.95–1.05 band', pUsdc >= 0.95 && pUsdc <= 1.05, String(pUsdc));
check('Circle testnet USDC contract reports 7 decimals', Number(await client.view(C.usdc, 'decimals')) === 7);

const holder = loadHolder();
const usdcAvail = holder ? Number(await usdcBalance(holder.publicKey()) ?? 0) : 0;
report.usdcHolder = holder?.publicKey() ?? null; report.usdcHolderBalance = usdcAvail;
async function fundUsdc(to, amount) {
  await client.sendOp(holder, Operation.invokeContractFunction({ contract: C.usdc, function: 'transfer', args: [new Address(holder.publicKey()).toScVal(), new Address(to).toScVal(), i128(units(amount))] }));
}

async function account(name, oracle, usd, xlmCap, usdcCap) {
  const passkey = softwarePasskey(), mldsa = randomMldsa();
  const { account } = await deployAccount(client, feePayer, [passkey], 40n);
  const as = (o) => client.invokeAsAccount({ feePayer, account, ...o });
  await as({ contractId: account, fn: 'add_context_rule', signers: [passkey], ruleIds: [0],
    args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('hybrid-admin'), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([signerScVal(passkey), signerScVal(mldsa)]), xdr.ScVal.scvMap([])] });
  await as({ contractId: account, fn: 'remove_context_rule', signers: [passkey, mldsa], ruleIds: [1], args: [u32(0)] });
  const rules = {};
  for (const [sym, cap] of [['XLM', xlmCap], ['USDC', usdcCap]]) {
    const a = V2_ASSETS[sym];
    const r = await run(`${name}: install v2 ${sym} rule (shared ${usd} USD/24h, ${cap} ${sym}/24h, band ${a.band.join('–')})`, () => as({ contractId: account, fn: 'add_context_rule', signers: [passkey, mldsa], ruleIds: [1],
      args: allowanceRuleArgs({ token: a.token, everydaySigner: passkey, policy: V2, name: `everyday-${sym.toLowerCase()}`,
        params: dualLimitParams({ oracle, token: a.token, asset: sym, dailyLimitUsd: usd, dailyLimitUnits: cap, priceBandUsd: a.band, maxPriceAge: oracle === TORACLE ? 300 : 900 }) }) }));
    rules[sym] = r ? Number(scValToNative(r.result).id) : null;
  }
  const pay = (label, sym, amount, { hybrid = false, expect = 'success', rule = rules[sym] } = {}) => run(label, () => as({ contractId: V2_ASSETS[sym].token, fn: 'transfer',
    signers: hybrid ? [passkey, mldsa] : [passkey], ruleIds: [hybrid ? 1 : rule], args: [new Address(account).toScVal(), new Address(sym === 'USDC' ? holder.publicKey() : feePayer.publicKey()).toScVal(), i128(units(amount))] }), expect); // the holder has a USDC trustline
  report[name] = { account, rules }; console.log(name, account, rules);
  return { account, rules, pay, as };
}

// ---- M: Reflector, shared 2 USD, 20 XLM, 5 USDC
const M = await account('M', C.reflector, 2, 20, 5);
const usdB = await getAllowance(client, V2, M.account);
const [ux, uu] = await Promise.all([getUnitAllowance(client, V2, M.account, C.xlm), getUnitAllowance(client, V2, M.account, C.usdc)]);
check('M: one shared USD budget for both rules, separate unit budgets', usdB.rules === 2 && ux.rules === 1 && uu.rules === 1 && ux.limit === 20 && uu.limit === 5, `usd rules ${usdB.rules}, XLM ${ux.limit}, USDC ${uu.limit}`);
const quote = async () => Number(await client.view(V2, 'quote_usd', [new Address(M.account).toScVal(), u32(M.rules.USDC), i128(units(1))])) / 1e7;
let qU, pNow; for (let i = 0; i < 4; i++) { pNow = await price(C.reflector, 'USDC'); qU = await quote(); if (pNow === await price(C.reflector, 'USDC')) break; } // same oracle round for both
check('M: 1 USDC is charged at the oracle price, rounded up (not a fixed 1 USD)', qU >= pNow - 1e-12 && qU - pNow <= 1.000001e-7, `${qU} USD at ${pNow}`);
const iM = await inspectAccount(client, M.account, { token: C.xlm, approvals: false });
check('M: scanner validates both rule configurations ', iM.scan.authorization === 'protected' && Object.values(iM.trust.policyConfigs).every((p) => p.ok), iM.scan.authorization);

const xlmFor = (usd) => Math.floor((usd / pXlm) * 10) / 10;
if (usdcAvail >= 5) {
  await fundUsdc(M.account, 4);
  await M.pay('M: 1.2 USDC with the passkey alone', 'USDC', 1.2);
  await M.pay(`M: ${xlmFor(0.6)} XLM (≈0.6 USD) with the passkey alone`, 'XLM', xlmFor(0.6));
  await M.pay('M: 0.5 USDC: shared USD budget is nearly used (≈1.8 + 0.5 > 2)', 'USDC', 0.5, { expect: '#5110' });
  await M.pay(`M: ${xlmFor(0.5)} XLM: the same shared budget refuses XLM too`, 'XLM', xlmFor(0.5), { expect: '#5110' });
  await M.pay('M: 0.5 USDC with passkey + ML-DSA', 'USDC', 0.5, { hybrid: true });
  const b = await getAllowance(client, V2, M.account);
  check('M: cross-asset spends recorded in one USD history', b.spends.length === 2, `spent ${b.spentUsd} USD`);
  await M.pay('M: the USDC rule cannot move XLM with the passkey alone (rule scope)', 'XLM', 0.1, { expect: 'rejected', rule: M.rules.USDC });
} else ['M: USDC + XLM spends share one USD budget', 'M: cross-asset overspend refused (#5110)', 'M: hybrid USDC payment'].forEach(defer);

// ---- S: TEST oracle, stablecoin de-peg
if (usdcAvail >= 1) {
  await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: TORACLE, function: 'set', args: [other('USDC'), i128(10n ** 14n), nativeToScVal(0, { type: 'u64' })] }));
  await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: TORACLE, function: 'set', args: [other('XLM'), i128(BigInt(Math.round(pXlm * 1e7)) * 10n ** 7n), nativeToScVal(0, { type: 'u64' })] }));
  const S = await account('S', TORACLE, 100, 20, 5);
  await fundUsdc(S.account, 1);
  await S.pay('S: USDC at 1.00: 0.3 USDC with the passkey alone', 'USDC', 0.3);
  await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: TORACLE, function: 'set', args: [other('USDC'), i128(90n * 10n ** 12n), nativeToScVal(0, { type: 'u64' })] }));
  await S.pay('S: USDC de-pegged to 0.90 (outside 0.95–1.05): passkey-only payment refused', 'USDC', 0.3, { expect: '#5115' });
  await S.pay('S: XLM is unaffected by the USDC de-peg', 'XLM', 1);
} else ['S: stablecoin de-peg 0.90 refused (#5115)', 'S: XLM unaffected by USDC de-peg'].forEach(defer);

const failed = report.steps.filter((x) => x.pass === false).length, deferred = report.steps.filter((x) => x.deferred).length;
console.log(`\n${report.steps.length - failed - deferred}/${report.steps.length} passed · ${deferred} deferred · ${failed} failed`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
process.exit(failed ? 1 : 0);

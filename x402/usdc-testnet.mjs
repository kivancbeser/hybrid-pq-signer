#!/usr/bin/env node
// Official testnet USDC, end to end: an agent pays with it inside its limits, is refused outside them, and buys a real
// service over x402. No faucet: a throwaway account buys the USDC on the testnet exchange with test XLM.
//   E2E_TESTNET_WRITE=1 node x402/usdc-testnet.mjs [--out evidence.json]
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { Asset, Horizon, Keypair, Operation, TransactionBuilder } from '@stellar/stellar-sdk';
import { AgentSession, payX402, SESSION_TESTNET, parseAmount } from '../sdk/src/index.js';
import { handle, OPS_PROVIDER } from './merchant.mjs';

if (process.env.E2E_TESTNET_WRITE !== '1') { console.error('This sends testnet transactions. Set E2E_TESTNET_WRITE=1.'); process.exit(2); }
const ISSUER = 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', USDC = new Asset('USDC', ISSUER), PASS = 'Test SDF Network ; September 2015', T = SESSION_TESTNET.tokens.USDC.token;
const steps = [], step = (what, d = {}) => { steps.push({ what, ...d }); console.log(`${what}${d.hash ? ` ${d.hash}` : ''}${d.name ? ` (${d.name})` : ''}`); };
assert.equal(USDC.contractId(PASS), T); step('asset check: the contract address is derived from Circle\'s testnet issuer', { issuer: ISSUER, contract: T });
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');

const s = new AgentSession({}); await s.create({ startXlm: 5 }); await s.enableEmergency();
const helper = Keypair.random(); assert.ok((await fetch(`https://friendbot.stellar.org?addr=${helper.publicKey()}`)).ok);
const trust = new TransactionBuilder(await horizon.loadAccount(helper.publicKey()), { fee: '100000', networkPassphrase: PASS })
  .addOperation(Operation.changeTrust({ asset: USDC }))
  .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '1000', destination: helper.publicKey(), destAsset: USDC, destAmount: '10', path: [] }))
  .setTimeout(60).build();
trust.sign(helper); step('bought 10 USDC on the testnet exchange with test XLM', { hash: (await horizon.submitTransaction(trust)).hash });
// The SDK's own client moves it into the smart account through the asset contract.
const funder = new AgentSession({ state: { feePayer: helper.secret() } });
const moved = await funder.fundToken({ symbol: 'USDC', to: s.account, amount: '10' });
step('moved 10 USDC into the smart account', { hash: moved.hash }); assert.equal(await s.balance('USDC'), '10');

const limits = { symbols: ['USDC'], maxPerTxUnits: 1, dailyUnits: 2, maxPerTxUsd: '1.05', dailyLimitUsd: '2', poolLimitUsd: '3', recipients: [OPS_PROVIDER], lifetimeSeconds: 3600 };
const a = await s.addAgent('Operations (USDC)', limits); step('agent created: at most 1 USDC per payment, 2 USDC a day, one payee', { hash: a.hash });
const pay = async (o) => s.agentPay(a.ruleId, { symbol: 'USDC', ...o }), usdc = async () => parseAmount(await s.balance('USDC'));
let before = await usdc();
const p1 = await pay({ to: OPS_PROVIDER, amount: '0.7500001' }); assert.equal(p1.outcome, 'confirmed', p1.message); step('agent paid 0.7500001 USDC', p1); assert.equal(before - await usdc(), 7_500_001n);
const st = await s.readAgent(a.ruleId), price = Number(st.prices[T].price); // the charge is rounded up, never down
assert.ok(Math.abs(Number(st.agent.spentUsd24h) - 0.7500001 * price) < 2e-5, `${st.agent.spentUsd24h} at ${price}`); step('the USD budget counted it at the oracle price', { spentUsd: st.agent.spentUsd24h, oraclePrice: price });
before = await usdc();
for (const [what, o, name] of [['above the limit per payment', { to: OPS_PROVIDER, amount: '1.0000001' }, 'PerTxUnitLimitExceeded'], ['to an address that is not allowed', { to: helper.publicKey(), amount: '0.1' }, 'RecipientNotAllowed'], ['in an asset that is not allowed (XLM)', { symbol: 'XLM', to: OPS_PROVIDER, amount: '0.1' }, 'TokenNotAllowed']]) { const r = await pay(o); assert.equal(r.name, name); step(`refused: ${what}`, { name: r.name, code: r.code }); }
assert.equal(await usdc(), before); step('refusals moved nothing');

const url = 'http://localhost/api/x402?item=network-health-usdc', fetchImpl = (u, o) => handle(new Request(u, o));
const x = await payX402(s, url, { by: a.ruleId, fetchImpl }); assert.equal(x.outcome, 'paid', JSON.stringify(x).slice(0, 400)); assert.equal(before - await usdc(), 1_000_000n);
step('agent bought a network health report over x402 for 0.1 USDC', { hash: x.hash, receipt: x.check.why, facilitator: x.data.payment.facilitator, delivered: { status: x.data.status, averageLedgerSeconds: x.data.averageLedgerSeconds } });
before = await usdc();
const q = s.requestApproval({ ruleId: a.ruleId, symbol: 'USDC', to: OPS_PROVIDER, amount: '1.5', reason: 'PerTxUnitLimitExceeded' }), o = await s.approve(q);
assert.equal(before - await usdc(), 15_000_000n); step('owner approved exactly 1.5 USDC (disposable software keys, not a passkey)', { hash: o.hash });
assert.equal((await s.readAgent(a.ruleId)).agent.spentUsd24h, (await s.readAgent(a.ruleId)).pool.spentUsd24h); step('the owner\'s payment did not use the agent budget', { agentSpentUsd: (await s.readAgent(a.ruleId)).agent.spentUsd24h });
const last = await pay({ to: OPS_PROVIDER, amount: '1' }); step(last.outcome === 'confirmed' ? 'agent paid 1 USDC more' : 'refused', last);
const over = await pay({ to: OPS_PROVIDER, amount: '0.2' }); assert.equal(over.name, 'AgentUnitLimitExceeded', JSON.stringify(over)); step('refused: above 2 USDC in 24 hours', { name: over.name, code: over.code });
const out = process.argv.includes('--out') ? process.argv[process.argv.indexOf('--out') + 1] : null;
if (out) writeFileSync(out, JSON.stringify({ date: new Date().toISOString(), network: 'Stellar testnet', asset: { code: 'USDC', issuer: ISSUER, contract: T }, account: s.account, limits, steps }, null, 2) + '\n');
console.log('PASS'); process.exit(0);

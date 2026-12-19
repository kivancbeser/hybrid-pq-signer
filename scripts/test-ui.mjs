// Offline tests of the pages' logic and evidence: policy preview, receipts, unknown outcomes, fee comparison, SDK examples.
// `node --test scripts/test-ui.mjs`; UI_TESTNET_READ=1 also runs the examples that read testnet. Nothing is ever sent.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import * as sdk from '../sdk/src/index.js';
import { SCENARIOS, evaluate, fresh, money, spend, validAmount } from '../web/policy-preview.js';
import { heading, receiptHtml, receiptText } from '../web/receipt.js';
import { activityReport, fundsMoved, kindOf, receiptOf } from '../web/activity.js';
import { canCheck, checkOutcome, hasLapsed, isOpen, purchase, settleUnknown, watchSubmissions } from '../web/reconcile.js';
import { change, estimate } from '../web/bench.js';
import { SNIPPETS } from '../web/snippets.js';

const root = fileURLToPath(new URL('..', import.meta.url)), H = 'a'.repeat(64), G = `G${'A'.repeat(55)}`;
const ask = (k) => evaluate({ ...fresh(), suspended: !!SCENARIOS[k].suspended }, SCENARIOS[k]);

test('the five preview scenarios get the contract simulation\'s answer', () => {
  assert.deepEqual(Object.keys(SCENARIOS).map((k) => [k, ask(k).decision, ask(k).error ?? null]), [['approved', 'allow', null], ['recipient', 'needs-human', 'RecipientNotAllowed'], ['budget', 'needs-human', 'AgentDailyLimitExceeded'], ['suspended', 'reject', 'Suspended'], ['owner', 'needs-human', 'PerTxUnitLimitExceeded']]);
});
test('an allowed preview payment lowers the agent and the shared budget, a second one is stopped', () => {
  const s = fresh(), r = evaluate(s, SCENARIOS.approved), after = spend(s, 'research', r.after);
  assert.notDeepEqual(after, s); assert.equal(evaluate(after, SCENARIOS.approved).decision, 'needs-human');
  assert.equal(evaluate(s, { agent: 'research', to: 'shop', asset: 'USDC', amount: '5' }).error ?? null, 'PoolLimitExceeded');
  assert.equal(evaluate(s, { agent: 'research', to: 'shop', asset: 'USDC', amount: '5.0000001' }).error, 'PerTxUnitLimitExceeded');
});
test('amount input', () => {
  for (const ok of ['1', '0.0000001', '3.5']) assert.ok(validAmount(ok), ok);
  for (const no of ['', '0', '-1', 'abc', '1e3', '0.00000001', '1.2.3']) assert.ok(!validAmount(no), no);
  assert.equal(money(1.5), '1.50');
});
test('a refusal is never shown as a payment', () => {
  const r = receiptOf({ outcome: 'refused', title: 't', agent: 'R', by: 'agent', amount: '9', symbol: 'XLM', to: G, at: 1, name: 'RecipientNotAllowed', code: 5211, ruleId: 2 }, []);
  const t = receiptText(r); assert.equal(heading(r), 'No payment was made'); assert.match(t, /Transaction: None/); assert.match(t, /Network fee: None/); assert.doesNotMatch(t, /stellar\.expert/); assert.match(t, /Agent budget: Unchanged/);
});
test('an owner payment does not claim to use the agent budget', () => {
  const r = receiptOf({ outcome: 'confirmed', title: 't', agent: 'R', by: 'owner', amount: '6', symbol: 'XLM', to: G, at: 1, hash: H, ruleId: 0 }, []);
  assert.match(r.budget, /^Not used/); assert.match(receiptText(r), /This session/); assert.match(receiptText(r), new RegExp(H));
});
test('a confirmation that did not arrive stays unknown, a real failure does not', () => {
  const lost = settleUnknown({ outcome: 'failed-on-chain', hash: H, message: `timeout waiting for ${H}` }); assert.equal(lost.outcome, 'unknown');
  const r = receiptOf({ ...lost, title: 't', by: 'agent', agent: 'R', amount: '1', at: 1 }, []); assert.match(receiptText(r), /outcome not known yet/); assert.equal(heading(r), 'Payment record'); assert.equal(r.budget, 'Not known yet');
  assert.equal(settleUnknown({ outcome: 'failed-on-chain', hash: H, message: 'tx failed' }).outcome, 'failed-on-chain');
  assert.equal(settleUnknown({ outcome: 'confirmed', hash: H }).outcome, 'confirmed');
});
test('a missing transaction counts as lapsed only when the ledger history proves it', () => {
  const at = 1_800_000_000_000, tx = (from, to, status = 'NOT_FOUND') => ({ status, oldestLedgerCloseTime: String(at / 1000 + from), latestLedgerCloseTime: String(at / 1000 + to) });
  assert.equal(hasLapsed(tx(-86_400, 400), at), true); assert.equal(hasLapsed(tx(-86_400, 60), at), false); // still valid
  assert.equal(hasLapsed(tx(10, 90_000), at), false); assert.equal(hasLapsed(tx(-86_400, 400), undefined), false); assert.equal(hasLapsed({ status: 'NOT_FOUND' }, at), false); assert.equal(hasLapsed(tx(-86_400, 400, 'SUCCESS'), at), false);
});
// ---- x402 reconciliation: the shop names a transaction, only the agreed transfer counts
const { Account, Address, Keypair, Operation, TransactionBuilder, nativeToScVal } = createRequire(new URL('../sdk/package.json', import.meta.url))('@stellar/stellar-sdk');
const XLM = sdk.SESSION_TESTNET.tokens.XLM.token, SHOP = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA', ACC = 'CDKZRRNAVLQPAQWT7HVRSJTQ75DH6MXLAONWU5B37MYPSEIW5CUDVZR5', B = 'b'.repeat(64), AT = Date.now();
const envelope = ({ from = ACC, to = SHOP, amount = 5000000n, token = XLM, fn = 'transfer' } = {}) => new TransactionBuilder(new Account(Keypair.random().publicKey(), '1'), { fee: '100', networkPassphrase: 'Test SDF Network ; September 2015' })
  .addOperation(Operation.invokeContractFunction({ contract: token, function: fn, args: [new Address(from).toScVal(), new Address(to).toScVal(), nativeToScVal(amount, { type: 'i128' })] })).setTimeout(60).build().toEnvelope();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const session = (tx, log = []) => ({ account: ACC, contracts: sdk.SESSION_TESTNET, state: { adminRuleId: 0 }, signedTransferXdr: async () => { log.push('signed'); return { xdr: 'AAAA' }; }, refusal: (e) => { throw e; }, client: { server: { getTransaction: async () => { log.push('read'); if (tx instanceof Error) throw tx; return tx; } } } });
const SUCCESS = (x) => ({ status: 'SUCCESS', ledger: 7, envelopeXdr: envelope(x) });
const shop = (second) => { let n = 0; return async () => (n++ === 0 ? new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': b64({ x402Version: 2, accepts: [{ scheme: 'exact', network: 'stellar:testnet', amount: '5000000', asset: XLM, payTo: SHOP, maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } }] }) } }) : second()); };
const says = (transaction, status = 200) => () => new Response('{"rows":[]}', { status, headers: { 'PAYMENT-RESPONSE': b64({ transaction }) } });
const buy = (s, f, o = {}) => purchase(s, 'http://localhost/x', { by: 2, fetchImpl: shop(f), ...o });

test('x402: exactly the agreed transfer is paid; any other successful transaction is not', async () => {
  assert.equal((await buy(session(SUCCESS()), says(H))).outcome, 'paid');
  for (const x of [{ amount: 1n }, { to: 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N' }, { from: sdk.SESSION_TESTNET.reflector }, { token: sdk.SESSION_TESTNET.tokens.USDC.token }, { fn: 'approve' }]) {
    const s = session(SUCCESS(x)), p = await buy(s, says(H)); assert.equal(p.outcome, 'unverified-receipt'); assert.deepEqual(p.x402, { asset: XLM, payTo: SHOP, amount: '5000000' });
    const again = await checkOutcome(s, { ...p, at: AT }); assert.equal(again.outcome, 'unverified-receipt', 'a SUCCESS status alone must not confirm it'); assert.ok(again.open);
  }
});
test('x402: a later check confirms only with the verified transfer, and never signs or sends', async () => {
  const log = [], d = { outcome: 'unverified-receipt', hash: H, at: AT, x402: { asset: XLM, payTo: SHOP, amount: '5000000' } };
  const r = await checkOutcome(session(SUCCESS(), log), d); assert.equal(r.outcome, 'confirmed'); assert.ok(!r.open); assert.deepEqual(log, ['read']);
  assert.equal((await checkOutcome(session({ status: 'FAILED' }), d)).outcome, 'unverified-receipt');
  assert.equal((await checkOutcome(session(SUCCESS()), d, { known: [H] })).outcome, 'unverified-receipt');
  for (const gap of [{ x402: undefined }, { hash: null }]) { const s = session(SUCCESS()); assert.equal((await checkOutcome(s, { ...d, ...gap })).outcome, 'unverified-receipt'); assert.equal(canCheck({ ...d, ...gap }), false); }
  await assert.rejects(checkOutcome(session(new Error('offline')), d));
});
test('x402: a receipt that repeats another payment\'s transaction is not a second payment', async () => assert.equal((await buy(session(SUCCESS()), says(H), { known: [H] })).outcome, 'unverified-receipt'));
test('x402: losing the connection after signing is an open payment, before signing it is not', async () => {
  const log = [], p = await buy(session(SUCCESS(), log), () => { throw new TypeError('Failed to fetch'); });
  assert.equal(p.outcome, 'unverified-receipt'); assert.equal(p.hash, null); assert.ok(isOpen(p)); assert.equal(log.filter((x) => x === 'signed').length, 1);
  const q = await buy(session(new TypeError('Failed to fetch')), says(H)); assert.equal(q.outcome, 'unverified-receipt'); assert.equal(q.hash, H);
  await assert.rejects(purchase(session(SUCCESS()), 'http://localhost/x', { by: 2, fetchImpl: async () => { throw new TypeError('Failed to fetch'); } }));
  const no = await buy(session(SUCCESS()), says(undefined, 402)); assert.equal(no.outcome, 'declined'); assert.ok(isOpen(no)); assert.equal(fundsMoved({ ...no, amount: '0.5' }).state, 'unknown');
});
test('own transactions: status of our own hash decides, missing evidence decides nothing', async () => {
  const d = { outcome: 'unknown', hash: H, at: AT }, to = async (t) => (await checkOutcome(session(t), d)).outcome;
  assert.equal(await to({ status: 'SUCCESS' }), 'confirmed'); assert.equal(await to({ status: 'FAILED' }), 'failed-on-chain'); assert.equal(await to({ status: 'NOT_FOUND' }), 'unknown');
});
test('a submission stays remembered until the ledger answers', async () => {
  let t = 'NOT_FOUND', fail = false; const seen = [], server = { sendTransaction: async () => { if (fail) throw new Error('network'); return { status: 'PENDING' }; }, getTransaction: async () => ({ status: t }) }, w = watchSubmissions(server, (h) => seen.push(h)), tx = { hash: () => Buffer.from(H, 'hex') };
  await server.sendTransaction(tx); assert.equal(w.hash, H); await server.getTransaction(H); assert.equal(w.hash, H); t = 'SUCCESS'; await server.getTransaction(B); assert.equal(w.hash, H); await server.getTransaction(H); assert.equal(w.hash, null);
  fail = true; await assert.rejects(server.sendTransaction(tx)); assert.equal(w.hash, H); assert.equal(seen.length, 2);
});
test('log, receipt and export tell the same story for an open payment, without private fields', () => {
  for (const outcome of ['unknown', 'unverified-receipt', 'declined']) {
    const d = { id: 'i', outcome, title: 't', agent: 'R', by: 'owner', amount: '6', symbol: 'XLM', to: G, at: 1, hash: outcome === 'declined' ? null : H, ruleId: 0, x402: { asset: XLM, payTo: SHOP, amount: '1' }, secret: 'CANARY', xdr: 'CANARY' };
    const t = receiptText(receiptOf(d, [])), x = activityReport({ account: ACC, log: [d], waiting: [{ agent: 'R', amount: '6', symbol: 'XLM', to: G, reason: 'r', sent: 'i' }] });
    assert.equal(kindOf(d), 'open'); assert.equal(fundsMoved(d).state, 'unknown'); assert.equal(heading(receiptOf(d, [])), 'Payment record'); assert.match(t, /Agent budget: Not known yet/); assert.doesNotMatch(t, /Money moved: (Yes|No\b)/);
    assert.equal(x.decisions[0].decision, outcome); assert.equal(x.payments.ownerCount, 0); assert.match(x.waitingForOwner[0].status, /not settled/); assert.doesNotMatch(t + JSON.stringify(x), /CANARY/);
    if (outcome === 'unverified-receipt') assert.match(t, /Transaction named by the shop/);
  }
});
test('receipts escape what they print', () => assert.doesNotMatch(receiptHtml({ title: '<img src=x>', origin: 'o', who: '"><script>', amount: '1', asset: 'XLM', status: 'refused' }), /<img|<script/));
test('confirmed evidence has a hash, a pending withdrawal has none', () => {
  const j = JSON.parse(readFileSync(`${root}web/verified.json`)); assert.ok(j.entries.length >= 8);
  for (const e of j.entries) e.status === 'confirmed' ? assert.match(e.hash, /^[0-9a-f]{64}$/) : assert.ok(!e.hash, e.id);
});
test('fee comparison equals the measured medians', () => {
  const S = JSON.parse(readFileSync(`${root}docs/v030/bench-v8-testnet.json`)).summary, c = (k) => change(S[k].v7.feeMedian, S[k].v8.feeMedian);
  assert.deepEqual(['later-payment', 'first-payment', 'install-first-agent'].map(c), [-97, -68.1, 59.8]);
  assert.equal(S['later-payment'].v7.n, 33); assert.ok(estimate(S, 'v8', 0) > estimate(S, 'v7', 0));
});
test('every SDK name in the examples exists', () => {
  for (const s of SNIPPETS) for (const n of s.code.match(/import \{([^}]+)\}/)[1].split(',')) assert.ok(n.trim() in sdk, `${s.id}: ${n.trim()}`);
});
const runSnippet = (s) => { const dir = mkdtempSync(`${root}scripts/.ui-`); try { writeFileSync(`${dir}/x.mjs`, s.code.replace("'hybrid-pq-signer-sdk'", `'${root}sdk/src/index.js'`)); return spawnSync('node', [`${dir}/x.mjs`], { encoding: 'utf8', timeout: 60_000 }); } finally { rmSync(dir, { recursive: true, force: true }); } };
for (const s of SNIPPETS.filter((x) => x.run)) test(`example runs as printed: ${s.id}`, { skip: s.run === 'testnet-read' && !process.env.UI_TESTNET_READ ? 'reads testnet, set UI_TESTNET_READ=1' : false }, () => {
  const r = runSnippet(s); assert.equal(r.status, 0, r.stderr); assert.ok(r.stdout.trim().length > 3); if (s.id === 'evaluate') assert.match(r.stdout, /needs-human PerTxUnitLimitExceeded/); else console.log(r.stdout.trim());
});

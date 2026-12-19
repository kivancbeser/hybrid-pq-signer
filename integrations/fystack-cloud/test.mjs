// Offline tests against a mock of the documented API. They do NOT show that the real sandbox behaves this way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildSettlement, findDeposit, ledgerPayment } from './settlement.mjs';
import { FystackSandbox, Reconciler, STELLAR_TESTNET, operationId, units, verifyWebhook } from './client.mjs';
const W = 'c2b71329-34c9-45aa-89d3-ddde8b15dec5', G = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA';
const mock = (data, status = 200) => { const calls = []; const f = async (url, o) => { calls.push({ url, ...o }); return new Response(JSON.stringify({ success: status < 400, code: 0, message: status < 400 ? 'success' : 'denied by policy', data }), { status }); }; return { calls, api: new FystackSandbox({ apiKey: 'k', apiSecret: 's3', fetchImpl: f, now: () => 1_700_000_000_000 }) }; };
test('requests carry the documented HMAC and only go to the sandbox', async () => {
  const { calls, api } = mock({ address: G }); assert.equal(await api.stellarAddress(W), G);
  const c = calls[0]; assert.ok(c.url.startsWith('https://api.enterprise-sandbox.fystack.io/api/v1/wallets/')); assert.match(c.url, new RegExp(STELLAR_TESTNET.assets.XLM));
  const hex = createHmac('sha256', 's3').update(`method=GET&path=/api/v1/wallets/${W}/deposit-address&timestamp=1700000000&body=`).digest('hex');
  assert.equal(c.headers['ACCESS-SIGN'], btoa(hex)); assert.ok(!JSON.stringify(calls).includes('s3"'));
});
test('a non-Stellar address is refused', async () => { await assert.rejects(mock({ address: '0xabc' }).api.stellarAddress(W), /Stellar address/); });
test('payout is an idempotent request; policy denial surfaces', async () => {
  const { calls, api } = mock({ status: 'PENDING_APPROVAL' }); const pay = { amount: '1.5', to: G, reference: 'sale:1' };
  assert.equal((await api.requestPayout(W, pay)).status, 'PENDING_APPROVAL'); await api.requestPayout(W, pay); await api.requestPayout(W, { ...pay, reference: 'sale:2' });
  const ids = calls.map((c) => c.headers['X-Idempotency-Key']); assert.equal(ids[0], ids[1]); assert.notEqual(ids[0], ids[2]); assert.match(ids[0], /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.throws(() => api.requestPayout(W, { amount: '1', to: G }), /reference/); assert.throws(() => api.requestPayout(W, { ...pay, amount: '0.0000000' })); assert.throws(() => operationId('x', 'sale:1'));
  assert.throws(() => api.requestPayout(W, { ...pay, amount: '-1' })); assert.throws(() => api.requestPayout('../x', pay));
  await assert.rejects(mock(null, 403).api.requestPayout(W, pay), (e) => e.status === 403);
});
const sorted = (v) => v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
const hook = () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519'); let n = 0;
  return { pk: publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('hex'), sg: (b) => sign(null, Buffer.from(JSON.stringify(sorted(b))), privateKey).toString('hex'),
    ev: (over = {}) => ({ event: 'deposit.confirmed', payload: { wallet_id: W, asset_id: STELLAR_TESTNET.assets.XLM, amount: '0.5', tx_hash: A, idempotency_key: `i${++n}`, ...over } }) };
};
const A = 'aa'.repeat(32), B = 'bb'.repeat(32), C = 'cc'.repeat(32);
test('amounts are exact integers, never floating point', () => {
  assert.equal(units('0.5'), units('0.5000000')); assert.equal(units('900719925474.0993001') - units('900719925474.0993000'), 1n); // equal as JavaScript numbers
  for (const bad of ['1e3', '-1', '', '0.12345678', 'NaN', ' 1']) assert.throws(() => units(bad));
});
test('webhooks: signature, duplicate, exact amount, wallet and malformed events', () => {
  const { pk, sg, ev } = hook(), r = new Reconciler({ publicKey: pk, walletId: W }), go = (e) => r.receive(e, sg(e));
  r.expect(A, { amount: '0.5000000' }); r.expect(B, { amount: '900719925474.0993001' });
  const e1 = ev(); assert.equal(r.receive({ ...e1, payload: { ...e1.payload, amount: '5' } }, sg(e1)), 'bad-signature'); assert.equal(r.status(A), 'expected');
  assert.equal(go(e1), 'reconciled'); assert.equal(go(e1), 'duplicate');
  assert.equal(go(ev({ tx_hash: B, amount: '900719925474.0993000' })), 'mismatch'); assert.equal(r.status(B), 'mismatch');
  assert.equal(go(ev({ wallet_id: 'other', amount: '1' })), 'reconciled'); // a settled sale cannot be undone by a later event
  assert.equal(go(ev({ amount: 'x' })), 'malformed'); assert.equal(go(ev({ tx_hash: 'zz' })), 'malformed'); assert.equal(verifyWebhook(e1, 'zz', pk), false);
});
test('an event that arrives before its sale is recorded is still reconciled', () => {
  const { pk, sg, ev } = hook(), r = new Reconciler({ publicKey: pk, walletId: W }), e = ev({ tx_hash: C });
  assert.equal(r.receive(e, sg(e)), 'unknown-deposit'); assert.equal(r.status(C), null); assert.equal(r.expect(C, { amount: '0.5' }), 'reconciled');
  assert.equal(r.expect(C, { amount: '0.5' }), 'reconciled'); assert.throws(() => r.expect(C, { amount: '0.6' }), /other terms/);
});
test('state survives a restart: duplicates and open sales are remembered', () => {
  const { pk, sg, ev } = hook(); let saved; const opts = { publicKey: pk, walletId: W, onChange: (s) => { saved = JSON.stringify(s); } };
  const r1 = new Reconciler(opts), e = ev(); r1.expect(A, { amount: '0.5' }); r1.expect(B, { amount: '1' }); r1.receive(e, sg(e));
  const r2 = new Reconciler({ ...opts, state: JSON.parse(saved) }); assert.equal(r2.receive(e, sg(e)), 'duplicate'); assert.equal(r2.status(A), 'reconciled');
  const e2 = ev({ tx_hash: B, amount: '1.0' }); assert.equal(r2.receive(e2, sg(e2)), 'reconciled');
});
const { Account, Networks, TransactionBuilder } = createRequire(new URL('../../sdk/package.json', import.meta.url))('@stellar/stellar-sdk');
const H = 'ab'.repeat(32), SHOP = 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N';
test('settlement: one classic payment to the treasury, memo is the sale hash', () => {
  const make = (o = {}) => buildSettlement(new Account(SHOP, '1'), { treasury: G, amount: '0.5', saleHash: H, ...o });
  const tx = TransactionBuilder.fromXDR(make().toXDR(), Networks.TESTNET), [op] = tx.operations;
  assert.equal(tx.operations.length, 1); assert.equal(op.type, 'payment'); assert.equal(op.destination, G); assert.equal(op.amount, '0.5000000'); assert.ok(op.asset.isNative());
  assert.equal(tx.memo.type, 'hash'); assert.equal(Buffer.from(tx.memo.value).toString('hex'), H);
  assert.throws(() => make({ treasury: W })); assert.throws(() => make({ amount: '0' })); assert.throws(() => make({ amount: '-1' })); assert.throws(() => make({ saleHash: 'x' }));
});
test('deposit match needs hash, wallet, asset, direction and amount', () => {
  const want = { hash: H, walletId: W, assetId: STELLAR_TESTNET.assets.XLM, amount: '0.5' }, t = { tx_hash: H, wallet_id: W, asset_id: want.assetId, amount: '0.5', direction: 'in' };
  assert.equal(findDeposit([t], want), t);
  for (const bad of [{ tx_hash: 'cd'.repeat(32) }, { wallet_id: 'x' }, { asset_id: 'x' }, { amount: '0.4' }, { direction: 'out' }]) assert.equal(findDeposit([{ ...t, ...bad }], want), null);
});
test('ledger check rejects a wrong amount, payer or failed payment', async () => {
  const op = { type: 'payment', transaction_successful: true, asset_type: 'native', from: G, to: SHOP, amount: '0.2500000' }, f = (o) => async () => new Response(JSON.stringify({ _embedded: { records: [{ ...op, ...o }] } }));
  const w = { from: G, to: SHOP, amount: '0.25' }; assert.equal(await ledgerPayment(H, w, f({})), true);
  for (const o of [{ amount: '0.2' }, { from: SHOP }, { transaction_successful: false }, { asset_type: 'credit_alphanum4' }]) assert.equal(await ledgerPayment(H, w, f(o)), false);
  assert.equal(await ledgerPayment(null, w, f({})), false);
});

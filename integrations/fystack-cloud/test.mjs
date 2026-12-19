// Offline tests against a mock of the documented API. They do NOT show that the real sandbox behaves this way.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, generateKeyPairSync, sign } from 'node:crypto';
import { createRequire } from 'node:module';
import { buildSettlement, findDeposit, ledgerPayment } from './settlement.mjs';
import { FystackSandbox, Reconciler, STELLAR_TESTNET, credentials, verifyWebhook } from './client.mjs';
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
  const { calls, api } = mock({ status: 'PENDING_APPROVAL' }); const id = '550e8400-e29b-41d4-a716-446655440000';
  assert.equal((await api.requestPayout(W, { amount: '1.5', to: G, id })).status, 'PENDING_APPROVAL'); assert.equal(calls[0].headers['X-Idempotency-Key'], id);
  assert.throws(() => api.requestPayout(W, { amount: '-1', to: G })); assert.throws(() => api.requestPayout('../x', { amount: '1', to: G }));
  await assert.rejects(mock(null, 403).api.requestPayout(W, { amount: '1', to: G }), (e) => e.status === 403);
});
test('webhooks: signature, duplicate, amount and unknown deposits', () => {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519'); const pk = publicKey.export({ format: 'der', type: 'spki' }).subarray(12).toString('hex');
  const ev = (over = {}) => ({ event: 'deposit.confirmed', payload: { wallet_id: W, asset_id: STELLAR_TESTNET.assets.XLM, amount: '0.5', tx_hash: 'aa', idempotency_key: 'i1', ...over } });
  const sorted = (v) => v && typeof v === 'object' ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, sorted(v[k])])) : v;
  const sg = (b) => sign(null, Buffer.from(JSON.stringify(sorted(b))), privateKey).toString('hex');
  const r = new Reconciler({ publicKey: pk, walletId: W }); r.expect('aa', { amount: '0.5000000' }); r.expect('bb', { amount: '0.5' });
  assert.equal(r.receive(ev({ amount: '5' }), sg(ev())), 'bad-signature'); assert.equal(r.status('aa').confirmed, false);
  assert.equal(r.receive(ev(), sg(ev())), 'reconciled'); assert.equal(r.receive(ev(), sg(ev())), 'duplicate');
  const low = ev({ tx_hash: 'bb', amount: '0.1', idempotency_key: 'i2' }); assert.equal(r.receive(low, sg(low)), 'mismatch'); assert.equal(r.status('bb').confirmed, false);
  const un = ev({ tx_hash: 'cc', idempotency_key: 'i3' }); assert.equal(r.receive(un, sg(un)), 'unknown-deposit'); assert.equal(verifyWebhook(ev(), 'zz', pk), false);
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

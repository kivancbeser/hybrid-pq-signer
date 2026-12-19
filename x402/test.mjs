// Offline tests of the x402 client and merchant edges. Payment verification itself is the official library's job and is
// exercised on testnet by e2e.mjs.   node --test x402/test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { handle, DATA_SHOP } from './merchant.mjs';
import { payX402, readPaymentRequired, SESSION_TESTNET } from '../sdk/src/index.js';

const URL0 = 'http://localhost/api/x402?item=sample';
const enc = (o) => Buffer.from(JSON.stringify(o)).toString('base64');
const dec = (s) => JSON.parse(Buffer.from(s, 'base64'));
const answer = (mut) => { const base = { x402Version: 2, accepts: [{ scheme: 'exact', network: 'stellar:testnet', amount: '5000000', asset: SESSION_TESTNET.tokens.XLM.token, payTo: DATA_SHOP, maxTimeoutSeconds: 60, extra: { areFeesSponsored: true } }] }; mut?.(base); return new Response('{}', { status: 402, headers: { 'PAYMENT-REQUIRED': enc(base) } }); };

test('merchant: no payment, garbage payment and altered terms never deliver data', async () => {
  const r = await handle(new Request(URL0)); assert.equal(r.status, 402); assert.equal((await r.json()).rows, undefined);
  const { accepts: [req] } = dec(r.headers.get('PAYMENT-REQUIRED'));
  const send = async (h, u = URL0) => { const x = await handle(new Request(u, { headers: { 'PAYMENT-SIGNATURE': h } })); return [x.status, await x.json()]; };
  assert.equal((await send('%%%'))[0], 400);
  for (const m of [{ amount: '1' }, { payTo: 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N' }, { network: 'stellar:pubnet' }, { asset: 'CB' }]) {
    const [s, b] = await send(enc({ x402Version: 2, accepted: { ...req, ...m }, payload: { transaction: 'AAAA' } })); assert.equal(s, 402); assert.equal(b.rows, undefined);
  }
  assert.equal((await send(enc({ x402Version: 2, accepted: req, payload: {} }), URL0.replace('sample', 'premium')))[0], 402);
  assert.equal((await handle(new Request(URL0, { method: 'POST' }))).status, 405);
  assert.equal((await handle(new Request(URL0.replace('sample', '__proto__')))).status, 404);
  assert.equal((await send('A'.repeat(60_001)))[0], 413);
});
test('client: refuses other networks, tokens, schemes and malformed terms', async () => {
  const ok = await readPaymentRequired(answer(), SESSION_TESTNET); assert.equal(ok.amount, '0.5');
  for (const m of [(b) => { b.accepts[0].network = 'stellar:pubnet'; }, (b) => { b.accepts[0].asset = DATA_SHOP; }, (b) => { b.accepts[0].scheme = 'upto'; }, (b) => { b.accepts[0].amount = '-5'; }, (b) => { b.accepts[0].amount = '1.5'; }, (b) => { b.accepts[0].payTo = 'M123'; }, (b) => { b.x402Version = 1; }, (b) => { b.accepts = []; }])
    await assert.rejects(readPaymentRequired(answer(m), SESSION_TESTNET));
});
test('client: an owner approval is bound to url, payee, amount and asset', async () => {
  const good = { x402: URL0, to: DATA_SHOP, units: '5000000', token: SESSION_TESTNET.tokens.XLM.token };
  let signed = 0;
  const session = { contracts: SESSION_TESTNET, state: {}, signedTransferXdr: async () => { signed++; throw new Error('stop here'); }, refusal: (e) => { throw e; } };
  for (const bad of [null, { ...good, to: 'G' }, { ...good, units: '4999999' }, { ...good, token: 'C' }, { ...good, x402: `${URL0}&x=1` }])
    await assert.rejects(payX402(session, URL0, { by: 'owner', approved: bad, fetchImpl: async () => answer() }), /differ from the payment you approved/);
  assert.equal(signed, 0);
  await assert.rejects(payX402(session, URL0, { by: 'owner', approved: good, fetchImpl: async () => answer() }), /stop here/); assert.equal(signed, 1);
});

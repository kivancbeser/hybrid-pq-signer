// Payments whose outcome is not established, in the real page with one disposable testnet treasury (test XLM only).
// The network and the shop are disturbed on purpose: a shop that names a foreign transaction, a lost answer, a late ledger, a reload.
// OPT-IN, sends testnet transactions:   E2E_TESTNET_WRITE=1 DEMO_URL=http://localhost:5190/ node sdk/test/web-open-payments.mjs
import { createRequire } from 'node:module';
if (process.env.E2E_TESTNET_WRITE !== '1') { console.log('refused: set E2E_TESTNET_WRITE=1 (sends testnet transactions)'); process.exit(1); }
const { chromium } = createRequire(process.env.PW_FROM ?? `${process.env.HOME}/hybrid-pq-signer-media/package.json`)('playwright');
const URL_ = process.env.DEMO_URL ?? 'http://localhost:5190/', SHOTS = process.env.SHOTS;
let pass = 0, fail = 0; const ok = (n, c, d = '') => { c ? pass++ : fail++; console.log(`${c ? 'ok  ' : 'FAIL'} ${n}${d ? `: ${String(d).replace(/\s+/g, ' ').slice(0, 260)}` : ''}`); };
const b = await chromium.launch({ headless: true }), p = await b.newPage({ viewport: { width: 1280, height: 900 } }), errs = []; p.on('pageerror', (e) => errs.push(String(e)));
let blind = false, sends = 0, shopMode = 'honest', foreign = null, paidCalls = 0;
const rpcBody = (id, result) => ({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ jsonrpc: '2.0', id, result }) });
await p.route(/soroban-testnet/, async (r) => { const q = r.request().postDataJSON?.() ?? {}; if (q.method === 'sendTransaction') sends++;
  if (blind && q.method === 'getTransaction') return r.fulfill(rpcBody(q.id, { status: 'NOT_FOUND', latestLedger: 1, latestLedgerCloseTime: '1', oldestLedger: 1, oldestLedgerCloseTime: '1' })); return r.continue(); });
await p.route(/\/api\/x402/, async (r) => { if (!r.request().headers()['payment-signature']) return r.continue(); paidCalls++;
  if (shopMode === 'liar') return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'PAYMENT-RESPONSE': Buffer.from(JSON.stringify({ success: true, transaction: foreign })).toString('base64') }, body: '{"title":"x","rows":[]}' });
  if (shopMode === 'drop') { await r.fetch(); return r.abort(); } return r.continue(); });
const first = () => p.locator('#pg-log > li').first(), top = () => first().innerText(), totals = () => p.locator('#pg-totals').innerText(), idle = () => p.waitForFunction(() => !document.querySelector('#tab-playground .busy'), null, { timeout: 150_000 });
const act = async (l) => { await l.click(); await p.waitForTimeout(400); await idle(); await p.waitForTimeout(600); }, shot = (n) => SHOTS && p.locator('#pg-sec-log').screenshot({ path: `${SHOTS}/${n}.png` });
const check = async (l) => { await l.click(); await p.waitForFunction(() => ![...document.querySelectorAll('[data-settle]')].some((x) => x.textContent === 'Checking…'), null, { timeout: 60_000 }); await p.waitForTimeout(800); };
await p.goto(`${URL_}#playground`); await act(p.locator('#pg-create')); await p.waitForSelector('[data-buy=sample]:not([disabled])', { timeout: 60_000 });
foreign = await p.evaluate(() => JSON.parse(sessionStorage.getItem('hpq-playground-v1')).state.agents[0].createdHash); ok('treasury ready; adding its first agent is a real successful transaction', /^[0-9a-f]{64}$/.test(foreign));

shopMode = 'liar'; await act(p.locator('[data-buy=sample]'));
ok('shop names a foreign successful transaction: not verified, no goods', /Payment not verified/.test(await top()) && /named by the shop/.test(await top()) && await p.locator('#pg-goods').innerText() === '', await top());
await check(first().locator('[data-settle]')); ok('checking again does not confirm it', /Still not verified: the ledger shows a different call/.test(await top()), await top()); await shot('liar');
ok('it is not counted as paid', /Paid by agents\s+0 \(0\)/.test(await totals()), await totals());
await first().locator('[data-receipt]').click(); const rc = await p.locator('#rc-body').innerText(); ok('its receipt says the same', /Payment record/.test(rc) && /Payment not verified/.test(rc) && /Transaction named by the shop/.test(rc) && !/Money moved\s+Yes/.test(rc), rc); await p.locator('#receipt [data-rc=close]').click();
let asked = ''; p.once('dialog', (d) => { asked = d.message(); d.dismiss(); }); const n0 = paidCalls; await p.locator('[data-buy=sample]').click(); await p.waitForTimeout(800); ok('buying the same again asks first', /could pay twice/.test(asked) && paidCalls === n0);

await act(p.locator('[data-buy=premium]')); await p.locator('#pg-x402 [data-ask]').click(); await act(p.locator('#pg-inbox [data-approve]').first());
const inbox = () => p.locator('#pg-inbox').innerText(); ok('owner approval with a foreign transaction: request stays, cannot be approved again', /Payment not verified/.test(await inbox()) && await p.locator('#pg-inbox [data-approve]').count() === 0, await inbox());
await check(p.locator('#pg-inbox [data-settle]').first()); ok('log and inbox agree after a check', /Still not verified/.test(await inbox()) && /Still not verified/.test(await top())); if (SHOTS) await p.locator('#pg-sec-inbox').screenshot({ path: `${SHOTS}/inbox-open.png` });
await p.locator('#pg-inbox [data-reject]').first().click();

shopMode = 'drop'; await act(p.locator('[data-buy=market-hour], [data-buy=spot], [data-buy]').first()); ok('answer lost after signing: open, no "try again"', /Payment not verified/.test(await top()) && /could pay twice/.test(await top()) && !/Try again/.test(await top()), await top());
ok('without a transaction name it offers the explorer', await first().getByText('Look at the treasury').isVisible());

shopMode = 'honest'; await p.locator('#pg-pay-agent').selectOption({ index: 1 }); await p.locator('#pg-pay-to').selectOption({ index: 1 }); await p.fill('#pg-pay-amt', '0.4'); blind = true; const s0 = sends; await p.locator('#pg-pay button').click(); await p.waitForFunction(() => /Submitted/.test(document.getElementById('pg-work').innerText), null, { timeout: 60_000 }); ok('in flight it says submitted, waiting', true, await p.locator('#pg-work').innerText());
await p.reload(); await p.waitForTimeout(1500); ok('reload in the middle: the payment is listed as open', /outcome not known yet/.test(await top()), await top());
await check(first().locator('[data-settle]')); ok('no evidence yet: stays unknown', /Not on the ledger yet/.test(await top()));
blind = false; await p.waitForTimeout(6000); await check(first().locator('[data-settle]')); ok('evidence arrives: confirmed, sent exactly once', /Confirmed on-chain/.test(await top()) && sends - s0 === 1, `${sends - s0} send; ${await top()}`);
await p.waitForSelector('[data-buy]:not([disabled])'); const t0 = await totals();
ok('only the proven payment counts', /Paid by agents\s+0\.4 XLM \(1\)/.test(t0), t0); ok('no page error', !errs.length, errs.join('|'));
await b.close(); console.log(`\n${pass}/${pass + fail} open-payment checks passed`); process.exit(fail ? 1 : 0);

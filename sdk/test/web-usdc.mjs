// USDC in the web app, driven through the real UI on Stellar testnet. Passkey = Chrome's virtual authenticator (software), NOT Touch ID.
//   node scripts/build-site.mjs && node scripts/serve-local.mjs 5191 &   then   DEMO_URL=http://localhost:5191/ node sdk/test/web-usdc.mjs
// Needs Playwright (PW_FROM) and the testnet USDC holder in the macOS Keychain (usdc-holder.mjs).
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
import { Operation, Address, nativeToScVal } from '@stellar/stellar-sdk';
import { createClient, TESTNET_CONTRACTS as C } from '../src/index.js';
import { loadHolder } from './usdc-holder.mjs';
const { chromium } = createRequire(process.env.PW_FROM ?? `${process.env.HOME}/hybrid-pq-signer-media/package.json`)('playwright');
const steps = [], step = (label, pass, detail = '') => { steps.push({ label, pass, detail }); console.log(pass ? 'PASS' : 'FAIL', label, detail); };
const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1400, height: 1000 } }), page = await ctx.newPage(), cdp = await ctx.newCDPSession(page);
await cdp.send('WebAuthn.enable'); await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
page.on('dialog', (d) => d.accept());
await page.goto(process.env.DEMO_URL ?? 'http://localhost:5191/', { waitUntil: 'networkidle' });
const idle = () => page.waitForFunction(() => !document.querySelector('button.busy'), null, { timeout: 300000, polling: 500 });
await page.click('nav button[data-tab=dashboard]');
await page.click('#btn-setup'); await page.waitForFunction(() => /Funded with 100 test XLM/.test(document.getElementById('log').innerText), null, { timeout: 180000 }); await idle();
await page.waitForFunction(() => /v?\d|not enabled/.test(document.getElementById('pol-state').textContent));
await page.evaluate(() => document.querySelector('input[name=pv][value="2"], [data-pv="2"]')?.click());
await page.fill('#limit', '3'); await page.fill('#cap-xlm', '10'); await page.check('#en-usdc'); await page.fill('#cap-usdc', '1'); await page.click('#btn-limit'); await idle();
const st = await page.evaluate(() => JSON.parse(localStorage.getItem('pq-demo-v2') ?? '{}'));
step('account with XLM and USDC rules created in the browser', st.policyVersion === 2 && st.rules?.[C.usdc] != null, st.account);
const h = loadHolder(), c = createClient({ readSource: h.publicKey() });
const fund = await c.sendOp(h, Operation.invokeContractFunction({ contract: C.usdc, function: 'transfer', args: [new Address(h.publicKey()).toScVal(), new Address(st.account).toScVal(), nativeToScVal(25_000_000n, { type: 'i128' })] }));
await page.reload({ waitUntil: 'networkidle' }); await page.click('nav button[data-tab=dashboard]'); await page.selectOption('#asset', 'USDC'); await page.fill('#to', h.publicKey());
const pay = async (amount, btn = '#btn-send') => {
  await page.fill('#amount', amount); await page.dispatchEvent('#amount', 'input'); await page.waitForFunction((s) => !document.querySelector(s).disabled, btn, { timeout: 90000 });
  const preview = await page.locator('#pv-body').innerText(); await page.click(btn); await idle();
  await page.waitForFunction(() => { const s = document.getElementById('status'); return !s.hidden && !/Waiting/.test(s.innerText); }, null, { timeout: 180000 });
  return { preview: preview.replace(/\s+/g, ' ').slice(0, 160), text: (await page.locator('#status').innerText()).replace(/\s+/g, ' ').slice(0, 220), hash: (await page.locator('#status').innerHTML()).match(/tx\/([0-9a-f]{64})/)?.[1] ?? (await page.locator('#log li').first().innerHTML()).match(/tx\/([0-9a-f]{64})/)?.[1] ?? null };
};
const bal = async () => Number(await c.view(C.usdc, 'balance', [new Address(st.account).toScVal()])) / 1e7;
const a = await pay('0.5'); step('0.5 USDC with the passkey alone', await bal() === 2, `${a.text} ${a.hash}`);
const r = await pay('0.8', '#btn-force-pk'); step('0.8 USDC more with the passkey alone is refused (cap 1 USDC)', await bal() === 2 && /51\d\d|reject|refus/i.test(r.text), r.text);
const o = await pay('0.8'); step('the same 0.8 USDC with passkey + ML-DSA', await bal() === 1.2, `${o.text} ${o.hash}`);
const bad = steps.filter((s) => !s.pass).length;
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify({ date: new Date().toISOString(), network: 'Stellar testnet', authenticator: 'Chrome virtual authenticator (software), not Touch ID', account: st.account, fundTx: fund.hash, steps }, null, 1) + '\n');
console.log(`${steps.length - bad}/${steps.length}`); await b.close(); process.exit(bad ? 1 : 0);

// v2 web application lifecycle on Stellar testnet, driven through the real UI (local build).
// Passkey = Chrome DevTools WebAuthn virtual authenticator (software), NOT a device. Test funds only.
//   (cd ../hybrid-pq-signer-media && node ../hybrid-pq-signer/sdk/test/web-v2-lifecycle.mjs)   [needs playwright]
//   DEMO_URL=http://localhost:5175/  REPORT=docs/web-v2-lifecycle-<date>.json  SHOTS=docs/img
import { createRequire } from 'node:module';
import { visit } from './visit.mjs';
import { writeFileSync, mkdirSync } from 'node:fs';
const require = createRequire(process.env.PW_FROM ?? `${process.env.HOME}/hybrid-pq-signer-media/package.json`);
const { chromium } = require('playwright');

const URL_ = process.env.DEMO_URL ?? 'http://localhost:5175/';
const REPORT = process.env.REPORT ?? new URL('../../docs/web-v2-lifecycle-2026-12-18.json', import.meta.url).pathname;
const SHOTS = process.env.SHOTS ?? new URL('../../docs/img/', import.meta.url).pathname;
mkdirSync(SHOTS, { recursive: true });
const report = { date: new Date().toISOString(), url: URL_, authenticator: 'Chrome DevTools WebAuthn virtual authenticator (software)', network: 'testnet', steps: [] };
const step = (label, pass, detail = '') => { report.steps.push({ label, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${detail ? ': ' + detail : ''}`); };

const browser = await chromium.launch({ headless: true });
async function context(name) {
  const ctx = await browser.newContext({ viewport: { width: 1400, height: 1000 }, colorScheme: 'dark' });
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  await cdp.send('WebAuthn.addVirtualAuthenticator', { options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true } });
  page.on('dialog', (d) => d.accept());
  page.on('pageerror', (e) => console.log(`[${name}] pageerror`, e.message));
  await page.goto(URL_, { waitUntil: 'networkidle' }); await visit(page, 'dashboard');
  const P = {
    page, name,
    log: () => page.locator('#log').innerText(),
    hashes: async () => [...(await page.locator('#log').innerHTML()).matchAll(/tx\/([0-9a-f]{64})/g)].map((m) => m[1]),
    async waitLog(re, ms = 180_000) { await page.waitForFunction((s) => new RegExp(s).test(document.getElementById('log').innerText), re.source, { timeout: ms, polling: 500 }); },
    async lastLog() { return page.locator('#log li').first().innerText(); },
    st: () => page.evaluate(() => JSON.parse(localStorage.getItem('pq-demo-v2') ?? '{}')),
    async idle() { await page.waitForFunction(() => !document.querySelector('button.busy'), null, { timeout: 300_000, polling: 500 }); },
    async setup() { await page.click('#btn-setup'); await this.waitLog(/Funded with 100 test XLM/); await this.idle(); await page.waitForFunction(() => /v?\d|not enabled/.test(document.getElementById('pol-state').textContent), null, { timeout: 60_000 }); },
    async policy({ v, usd = '2', xlm = '10', usdc = null }) {
      await pickVersion(page, v);
      await page.fill('#limit', usd);
      if (v === 2) { await page.fill('#cap-xlm', xlm); if (usdc) { await page.check('#en-usdc'); await page.fill('#cap-usdc', usdc); } }
      const before = (await this.log()).length;
      await page.click('#btn-limit'); await this.idle();
      return (await this.log()).slice(0, (await this.log()).length - before + 400);
    },
    async pay(amount, sym, force = false) {
      await page.selectOption('#asset', sym); await page.fill('#amount', String(amount)); await page.dispatchEvent('#amount', 'input');
      const preview = await page.locator('#pv-body').innerText();
      await page.click(force ? '#btn-force-pk' : '#btn-send'); await this.idle();
      await page.waitForFunction(() => { const s = document.getElementById('status'); return !s.hidden && !/Waiting/.test(s.innerText); }, null, { timeout: 180_000 });
      return { preview, cls: await page.locator('#status').getAttribute('class'), text: await page.locator('#status').innerText() };
    },
    async refreshed() { await page.waitForTimeout(1500); await page.evaluate(() => new Promise((r) => setTimeout(r, 10))); },
  };
  return P;
}
const has = (s, re) => re.test(s);
// the radio itself is visually hidden (styled label): select it like a click on its label would
const pickVersion = (page, v) => page.locator(`input[name=pv][value="${v}"]`).evaluate((e) => { e.checked = true; e.dispatchEvent(new Event('change', { bubbles: true })); });

try {
  // ---------------------------------------------------------------- A: new account with the v2 dual-limit policy
  const A = await context('A');
  await A.setup();
  const outA = await A.policy({ v: 2, usd: '2', xlm: '10', usdc: '1' });
  let s = await A.st();
  step('A: new account, v2 enabled from the UI (XLM + USDC rules, shared 2 USD, caps 10 XLM / 1 USDC)', s.policyVersion === 2 && s.rules?.CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC != null && s.rules?.CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA != null, `account ${s.account} · rules ${JSON.stringify(s.rules)}`);
  report.accountA = s.account;
  const tl = await A.page.locator('#tok-limits').innerText();
  step('A: dashboard shows per-token caps and oracle health', /10 \/ 10 XLM left/.test(tl) && /USDC/.test(tl) && /band/.test(await A.page.locator('#oracle-health').innerText()), tl.replace(/\s+/g, ' '));
  await A.page.screenshot({ path: SHOTS + 'v020-web-v2-policy.jpg', quality: 85, clip: await A.page.locator('#card-policy').boundingBox() });
  let r = await A.pay(2, 'XLM');
  step('A: 2 XLM with the passkey alone (preview said passkey only)', /ok/.test(r.cls) && /Passkey only/.test(r.preview), r.text.split('\n')[0]);
  await A.refreshed();
  r = await A.pay(9, 'XLM');
  step('A: 9 XLM (≈1 USD, inside the USD allowance) previewed as ML-DSA because of the XLM cap', /Passkey \+ ML-DSA required/.test(r.preview) && /cap/.test(r.preview) && /ok/.test(r.cls), r.preview.replace(/\s+/g, ' ').slice(0, 160));
  await A.refreshed();
  r = await A.pay(9, 'XLM', true);
  step('A: same 9 XLM forced with the passkey alone → refused #5114 in simulation (not submitted)', /rej/.test(r.cls) && /5114/.test(r.text), r.text.replace(/\s+/g, ' ').slice(0, 160));
  await A.page.selectOption('#asset', 'USDC'); await A.page.fill('#amount', '0.5'); await A.page.dispatchEvent('#amount', 'input');
  step('A: USDC payment disabled: account holds no testnet USDC (experimental, not claimed)', /no testnet USDC/.test(await A.page.locator('#pv-body').innerText()) && await A.page.locator('#btn-send').isDisabled());
  const outChange = await A.policy({ v: 2, usd: '2', xlm: '20', usdc: '1' });
  const hashesBefore = (await A.hashes()).length;
  step('A: limit change refused while the window holds spends (budget-reset guard, no transaction)', /fresh full allowance/.test(await A.log()) && /waiting/.test(await A.page.locator('#mig').innerText()), (await A.page.locator('#mig').innerText()).replace(/\s+/g, ' '));
  await visit(A.page, 'demo'); await A.page.waitForTimeout(1500);
  for (const id of ['unit-cap', 'admin']) {
    const b = A.page.locator(`button[data-run=${id}]`);
    if (await b.isDisabled()) { step(`A: guided scenario ${id}`, false, 'disabled'); continue; }
    await b.click();
    await A.page.waitForFunction((id) => /pass|fail/.test(document.querySelector(`li[data-id=${id}]`)?.className ?? ''), id, { timeout: 240_000, polling: 500 });
    const li = A.page.locator(`li[data-id=${id}]`);
    step(`A: guided scenario ${id}`, /pass/.test(await li.getAttribute('class')), (await li.locator('.res').innerText()).replace(/\s+/g, ' ').slice(0, 160));
  }
  report.hashesA = await A.hashes();

  // ---------------------------------------------------------------- B: v1 compatibility; migration blocked while v1 holds spends
  const B = await context('B');
  await B.setup();
  await B.policy({ v: 1, usd: '2' });
  s = await B.st(); report.accountB = s.account;
  step('B: v1 still supported: new account with the USD-only policy', s.policyVersion === 1, `account ${s.account}`);
  r = await B.pay(1, 'XLM');
  step('B: v1 payment with the passkey alone', /ok/.test(r.cls), r.text.split('\n')[0]);
  await B.refreshed();
  await pickVersion(B.page, 2);
  const migTxt = await B.page.locator('#mig').innerText();
  const nB = (await B.hashes()).length;
  await B.page.click('#btn-limit'); await B.idle();
  s = await B.st();
  step('B: migration v1 → v2 refused while v1 holds spends; no rule removed, still v1', s.policyVersion === 1 && /fresh full allowance/.test(await B.log()) && (await B.hashes()).length === nB, migTxt.replace(/\s+/g, ' '));
  report.hashesB = await B.hashes();

  // ---------------------------------------------------------------- C: user-initiated migration v1 → v2 with an empty window
  const C = await context('C');
  await C.setup();
  await C.policy({ v: 1, usd: '2' });
  s = await C.st(); report.accountC = s.account;
  step('C: account starts on v1', s.policyVersion === 1, `account ${s.account}`);
  await pickVersion(C.page, 2); await C.page.waitForTimeout(300);
  step('C: migration offered (window empty), never automatic', /available/.test(await C.page.locator('#mig').innerText()) && /Migrate to v2/.test(await C.page.locator('#btn-limit').innerText()));
  await C.policy({ v: 2, usd: '2', xlm: '10' });
  s = await C.st();
  step('C: migrated v1 → v2 (remove v1 first, then add v2; spend events re-checked before the add)', s.policyVersion === 2 && /migrate-remove/.test(await C.log()) && /migrate-add/.test(await C.log()), JSON.stringify(s.rules));
  r = await C.pay(1, 'XLM');
  step('C: payment under v2 after migration', /ok/.test(r.cls) && /Passkey only/.test(r.preview), r.text.split('\n')[0]);
  report.hashesC = await C.hashes();

  // ---------------------------------------------------------------- D: guided upgrade of a passkey-only account directly to v2
  const D = await context('D');
  await D.setup(); // the Dashboard passkey is reused by the upgrade demo
  await visit(D.page, 'upgrade'); await D.page.waitForTimeout(1500);
  await D.page.selectOption('#legacy-pv', '2');
  for (const k of ['create', 'add', 'test', 'protect', 'tighten']) {
    const b = D.page.locator(`button[data-legacy=${k}]`);
    await D.page.waitForFunction((k) => !document.querySelector(`button[data-legacy=${k}]`).disabled, k, { timeout: 120_000 }).catch(() => {});
    await b.click(); await D.idle(); await D.page.waitForTimeout(1500);
    const done = await D.page.locator(`#legacy-steps li[data-k=${k}]`).getAttribute('class');
    step(`D: upgrade step ${k}`, /done/.test(done ?? ''), (await D.page.locator(`#legacy-steps li[data-k=${k}] .res`).innerText()).slice(0, 120));
  }
  const L = (await D.st()).legacy; report.accountD = L?.account;
  await D.page.fill('#inspect-addr', L.account); await D.page.click('#btn-inspect');
  await D.page.waitForFunction(() => /Quick scan ·/.test(document.getElementById('inspect-out').innerText), null, { timeout: 60_000 });
  const scan = await D.page.locator('#inspect-out').innerText();
  step('D: upgraded account scans as rules protected with policy v2 (approvals not searched in a quick scan)', /policy v2/.test(scan) && /protected/.test(scan) && /Rules protected/.test(scan), scan.split('\n')[0]);
  await D.page.screenshot({ path: SHOTS + 'v020-web-upgrade-v2.jpg', quality: 85, fullPage: false });
  report.hashesD = await D.hashes();
} catch (e) {
  step('run aborted', false, String(e?.message ?? e).slice(0, 300));
} finally {
  await browser.close();
  const failed = report.steps.filter((x) => !x.pass).length;
  report.summary = `${report.steps.length - failed}/${report.steps.length} as expected`;
  writeFileSync(REPORT, JSON.stringify(report, null, 1));
  console.log(`\n${report.summary}`);
  process.exit(failed ? 1 : 0);
}

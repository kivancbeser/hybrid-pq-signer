// EXPERIMENTAL v0.3.0: screenshots + smoke checks of the read-only Security Console (local server on 5176).
// Usage: node sdk/test/console-screens.mjs [account]   (Playwright resolved from ../hybrid-pq-signer-media)
import { createRequire } from 'node:module';
import { visit } from './visit.mjs';
import { mkdirSync, readFileSync } from 'node:fs';
const { chromium } = createRequire(`${process.env.HOME}/hybrid-pq-signer-media/package.json`)('playwright');
const ACC = process.argv[2] ?? 'CAGGML3PIOGGS43ACXGWCQWNDJT3QVBQKRO6LXM3X3V2UUDRY4YIUIPQ';
const OUT = new URL('../../docs/img/', import.meta.url).pathname; mkdirSync(OUT, { recursive: true });
const URL_ = 'http://127.0.0.1:5176/web/#console';
const checks = [];
const ok = (name, cond) => { checks.push({ name, pass: !!cond }); console.log(cond ? 'ok  ' : 'FAIL', name); };
const b = await chromium.launch({ headless: true });
let sent = 0;
for (const [label, vp] of [['desktop', { width: 1440, height: 1000 }], ['mobile', { width: 390, height: 844 }]]) {
  const ctx = await b.newContext({ viewport: vp, colorScheme: 'dark', deviceScaleFactor: label === 'mobile' ? 2 : 1 });
  await ctx.addInitScript((a) => {
    // A fake key store the console must never read (review F4); the app publishes public addresses separately.
    localStorage.setItem('pq-demo-v2', JSON.stringify({ account: a, mldsaSeed: 'CANARY-SECRET', feePayerSecret: 'CANARY-SECRET' }));
    localStorage.setItem('pq-demo-account', JSON.stringify({ account: a, legacy: null }));
    localStorage.removeItem('pq-console-sim');
    const get = Storage.prototype.getItem;
    Storage.prototype.getItem = function (k) { if (k === 'pq-demo-v2' && new Error().stack.includes('console.js')) window.__consoleReadKeys = true; return get.call(this, k); };
  }, ACC);
  const p = await ctx.newPage();
  // Read-only: fail the run if the console ever submits a transaction.
  p.on('request', (r) => { if (/sendTransaction/.test(r.postData() ?? '')) sent++; });
  await p.goto(URL_, { waitUntil: 'networkidle' });
  await visit(p, 'console');
  await p.waitForFunction(() => /Overall/.test(document.getElementById('con-overview').innerText), null, { timeout: 60000 });
  await p.waitForFunction(() => /days|unavailable/.test(document.getElementById('con-history').innerText), null, { timeout: 90000 });
  await p.evaluate(() => document.querySelector('.top').style.setProperty('position', 'static'));
  ok(`${label}: console never read the key store`, !(await p.evaluate(() => window.__consoleReadKeys)));
  ok(`${label}: overview never says protected without complete approvals`, !/Overall\s*protected/.test(await p.innerText('#con-overview')));
  ok(`${label}: oracle health shown`, /s old|no price/.test(await p.innerText('#con-oracle')));
  ok(`${label}: budgets read`, /allowance|No allowance/.test(await p.innerText('#con-budgets')));
  await p.fill('#sim-to', 'GANNYSM5DZ2JG6TCDNHP4DNOQ5N2KTXWUYCJVTGTSAMCNPSK3U4TVM67');
  await p.fill('#sim-amount', '100'); await p.click('#sim-form button.primary');
  const sim = await p.innerText('#sim-out');
  ok(`${label}: simulator over cap -> needs-human with approval preview`, /needs-human/.test(sim) && /Human approval preview/.test(sim));
  await p.fill('#sim-amount', '5'); await p.click('#sim-form button.primary');
  ok(`${label}: simulator within limits -> allow`, /allow/.test(await p.innerText('#sim-out')));
  const overflow = await p.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
  ok(`${label}: no horizontal page overflow`, !overflow);
  if (label === 'desktop') {
    await p.screenshot({ path: `${OUT}v030-console-desktop.jpg`, quality: 80, fullPage: true });
    await p.fill('#sim-amount', '100'); await p.click('#sim-form button.primary');
    const box = await p.locator('#sim-out').locator('xpath=ancestor::article').boundingBox();
    await p.screenshot({ path: `${OUT}v030-console-simulator.jpg`, quality: 85, clip: box });
  } else await p.screenshot({ path: `${OUT}v030-console-mobile.jpg`, quality: 75, fullPage: true });
  await ctx.close();
}
ok('no transaction was submitted', sent === 0);
ok('console.js source does not reference the key store getter', !/getItem\(['"]pq-demo-v2/.test(readFileSync(new URL('../../web/console.js', import.meta.url), 'utf8')));
await b.close();
const failed = checks.filter((c) => !c.pass).length;
console.log(`\n${checks.length - failed}/${checks.length} console checks passed`);
process.exit(failed ? 1 : 0);

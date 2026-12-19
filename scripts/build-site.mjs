// Static site for Vercel (and any static host): copies only what the browser app loads.
// dist/            ← web/ (index.html, app.js, lib.js, style.css, stellar-shim.js, vendor/)
// dist/sdk/src/    ← sdk/src/ (imported by the app as ../sdk/src/index.js, which resolves to /sdk/src/ from the site root)
// No dependencies, no network.
import { cpSync, rmSync, mkdirSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs';
import { buildInfo } from './version.mjs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const out = root + 'dist/';
rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'sdk', { recursive: true });
cpSync(root + 'web', out, { recursive: true });
cpSync(root + 'sdk/src', out + 'sdk/src', { recursive: true });
copyFileSync(root + 'integrations/fystack-cloud/evidence.json', out + 'fystack-evidence.json');
copyFileSync(root + 'docs/v030/research-agent-script.json', out + 'recorded-run.json');
copyFileSync(root + 'docs/v030/agent-desk-model-run.json', out + 'agent-run.json');
copyFileSync(root + 'docs/v030/bench-v8-testnet.json', out + 'bench-v8.json');
copyFileSync(root + 'LICENSE', out + 'LICENSE.txt');
// The page states exactly which source it was built from (version.json + git commit).
const info = buildInfo(), esc = (t) => t.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
writeFileSync(out + 'build.json', JSON.stringify(info, null, 2) + '\n');
for (const f of ['index.html', 'watch.html']) {
  const html = readFileSync(out + f, 'utf8')
    .replace(/(<[^>]*data-build="label"[^>]*>)[^<]*/g, (_, t) => t + esc(info.label))
    .replace(/(<[^>]*data-build="short"[^>]*>)[^<]*/g, (_, t) => t + esc(`v${info.version}${info.modified ? ' + changes' : ''}`))
    .replace(/(<[^>]*data-build="release"[^>]*>)[^<]*/g, (_, t) => t + esc(info.lastRelease))
    .replace(/href="[^"]*"(?= data-build-href="source")/g, `href="${info.sourceUrl}"`)
    .replace(/href="[^"]*"(?= data-build-href="release")/g, `href="${info.releaseUrl}"`);
  // documentation links open the same revision, not another branch
  writeFileSync(out + f, info.commit ? html.replace(/(github\.com\/kivancbeser\/hybrid-pq-signer\/blob\/)(?:main|exp\/v0\.3\.0)\//g, `$1${info.commit}/`) : html);
}
console.log('built', out, '·', info.label);

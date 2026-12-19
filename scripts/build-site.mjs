// Static site for Vercel (and any static host): copies only what the browser app loads.
// dist/            ← web/ (index.html, app.js, lib.js, style.css, stellar-shim.js, vendor/)
// dist/sdk/src/    ← sdk/src/ (imported by the app as ../sdk/src/index.js, which resolves to /sdk/src/ from the site root)
// No dependencies, no network.
import { cpSync, rmSync, mkdirSync, copyFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const root = fileURLToPath(new URL('..', import.meta.url));
const out = root + 'dist/';
rmSync(out, { recursive: true, force: true });
mkdirSync(out + 'sdk', { recursive: true });
cpSync(root + 'web', out, { recursive: true });
cpSync(root + 'sdk/src', out + 'sdk/src', { recursive: true });
copyFileSync(root + 'integrations/fystack-cloud/evidence.json', out + 'fystack-evidence.json');
copyFileSync(root + 'LICENSE', out + 'LICENSE.txt');
console.log('built', out);

#!/usr/bin/env node
// One source of version information: version.json at the repository root.
//   node scripts/version.mjs                 checks that every package and document agrees (exit 1 if not)
//   node scripts/version.mjs --set <x.y.z>   writes a new version everywhere (does not commit, tag or publish)
// A version that ends in "-dev" is a development preview. Only a version without it may be tagged as a release.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const REPO = 'https://github.com/kivancbeser/hybrid-pq-signer';
const read = (f) => readFileSync(ROOT + f, 'utf8');
export const versionFile = () => JSON.parse(read('version.json'));
const git = (...a) => { const r = spawnSync('git', ['-C', ROOT, ...a], { encoding: 'utf8' }); return r.status === 0 ? r.stdout.trim() : null; };

/** What this tree is: version, channel, source commit and whether the tree has changes that the commit does not contain. */
export function buildInfo(env = process.env) {
  const { version, lastRelease } = versionFile();
  const commit = /^[0-9a-f]{40}$/.test(env.VERCEL_GIT_COMMIT_SHA ?? '') ? env.VERCEL_GIT_COMMIT_SHA : git('rev-parse', 'HEAD');
  const status = env.VERCEL_GIT_COMMIT_SHA ? '' : git('status', '--porcelain');
  const modified = status === null ? null : status !== '';
  const channel = version.endsWith('-dev') ? 'development preview' : 'release build';
  return { version, channel, lastRelease, commit, modified, label: `v${version} · ${channel}${commit ? ` · source ${commit.slice(0, 7)}` : ''}${modified ? ' + local changes' : ''}`,
    sourceUrl: commit ? `${REPO}/tree/${commit}` : REPO, releaseUrl: `${REPO}/releases/tag/${lastRelease}` };
}

const DOCS = ['README.md', 'docs/JUDGE_GUIDE.md', 'docs/v030/DEVELOPER_QUICKSTART.md', 'docs/v030/STATUS_v0.3.0.md'];
const PACKAGES = ['x402/package.json', 'integrations/fystack-mpc/package.json'];
/** Every place that states a version, with the value it should have. */
export function versionProblems() {
  const { version, lastRelease } = versionFile(), out = [];
  const want = (where, got, expected) => { if (got !== expected) out.push(`${where}: ${got ?? 'missing'}, expected ${expected}`); };
  for (const f of PACKAGES) {
    want(f, JSON.parse(read(f)).version, version);
    const l = JSON.parse(read(f.replace('package.json', 'package-lock.json'))); want(`${f} lockfile`, l.version, version); want(`${f} lockfile root`, l.packages[''].version, version);
  }
  want('sdk/mcp/server.mjs', read('sdk/mcp/server.mjs').match(/const VERSION = '([^']+)'/)?.[1], version);
  for (const f of DOCS.filter((x) => !x.includes('STATUS'))) if (existsSync(ROOT + f) && !read(f).includes(lastRelease)) out.push(`${f}: does not name the latest release ${lastRelease}`);
  for (const f of ['web/index.html', 'web/watch.html']) { const m = read(f).replace(/Recorded with <a[^>]*>[^<]*/g, '').match(/v?0\.3\.0-alpha\.\d+/); if (m) out.push(`${f}: hard-coded version ${m[0]} (use data-build)`); }
  return out;
}
function set(v) {
  if (!/^\d+\.\d+\.\d+(-[0-9a-z.-]+)?$/.test(v)) throw new Error('not a version');
  const put = (f, fn) => { const j = JSON.parse(read(f)); fn(j); writeFileSync(ROOT + f, JSON.stringify(j, null, 2) + '\n'); };
  const before = versionFile().lastRelease;
  put('version.json', (j) => { j.version = v; if (!v.endsWith('-dev')) j.lastRelease = `v${v}`; });
  for (const f of PACKAGES) { put(f, (j) => { j.version = v; }); put(f.replace('package.json', 'package-lock.json'), (j) => { j.version = v; j.packages[''].version = v; }); }
  // Documents name the published release. Lines marked as development notes go away when a release version is set.
  if (!v.endsWith('-dev') && before !== `v${v}`) for (const f of DOCS) writeFileSync(ROOT + f, read(f).split('\n').filter((l) => !l.endsWith('<!-- dev -->')).join('\n').replaceAll(before, `v${v}`));
  writeFileSync(ROOT + 'sdk/mcp/server.mjs', read('sdk/mcp/server.mjs').replace(/const VERSION = '[^']+'/, `const VERSION = '${v}'`));
}
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const i = process.argv.indexOf('--set'); if (i > 0) set(process.argv[i + 1]);
  const bad = versionProblems(); console.log(buildInfo().label); for (const b of bad) console.log('FAIL', b);
  console.log(bad.length ? `${bad.length} problem(s)` : 'versions agree'); process.exit(bad.length ? 1 : 0);
}

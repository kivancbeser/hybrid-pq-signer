#!/usr/bin/env node
// One-command local verification for reviewers. Read-only by default: no deployment, no transaction.
//
//   node scripts/verify.mjs                 # contract + SDK + type + dependency + evidence checks
//   node scripts/verify.mjs --frontend      # also the Security Console browser check (needs Playwright, see REVIEW.md)
//   node scripts/verify.mjs --testnet-read  # also read-only testnet checks of recorded evidence (RPC reads only)
//   E2E_TESTNET_WRITE=1 node scripts/verify.mjs --testnet-write   # opt-in: deploys a fresh testnet account and runs the agent E2E
//
// Writes verify-result.json (machine-readable) and prints a summary. Exit code 1 if any check failed.
// Skipped and pending checks are listed with their reason; they never count as passed.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, readdirSync } from 'node:fs';
import { createHash } from 'node:crypto';

const ROOT = new URL('..', import.meta.url).pathname;
const args = new Set(process.argv.slice(2));
const results = [];
const started = new Date().toISOString();
const git = spawnSync('git', ['-C', ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).stdout.trim() || null;
const dirty = spawnSync('git', ['-C', ROOT, 'status', '--porcelain'], { encoding: 'utf8' }).stdout.trim().split('\n').filter(Boolean).length;

function run(name, cmd, argv, { cwd = ROOT, parse, env } = {}) {
  const t = Date.now();
  const r = spawnSync(cmd, argv, { cwd, encoding: 'utf8', env: { ...process.env, ...env }, maxBuffer: 64 << 20 });
  const out = (r.stdout ?? '') + (r.stderr ?? '');
  const rec = { name, kind: 'test', command: `${cmd} ${argv.join(' ')}`, cwd: cwd.replace(ROOT, './'), status: r.status === 0 ? 'pass' : 'fail', seconds: Math.round((Date.now() - t) / 100) / 10 };
  if (parse) Object.assign(rec, parse(out));
  if (r.status !== 0) rec.tail = out.split('\n').slice(-12).join('\n');
  results.push(rec);
  console.log(`${rec.status === 'pass' ? 'PASS' : 'FAIL'}  ${name}${rec.passed != null ? ` (${rec.passed} passed${rec.failed ? `, ${rec.failed} failed` : ''})` : ''}`);
  return rec;
}
const skip = (name, reason, status = 'skipped') => { results.push({ name, status, reason }); console.log(`${status.toUpperCase().padEnd(4)}  ${name}: ${reason}`); };
const check = (name, ok, detail) => { results.push({ name, kind: 'check', status: ok ? 'pass' : 'fail', detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`); };
const sha = (f) => createHash('sha256').update(readFileSync(f)).digest('hex');

// ---- 1. contracts (cargo test, offline: uses the pinned Cargo.lock and the local registry cache)
const cargoParse = (out) => {
  const m = [...out.matchAll(/test result: \w+\. (\d+) passed; (\d+) failed/g)];
  return { passed: m.reduce((s, x) => s + Number(x[1]), 0), failed: m.reduce((s, x) => s + Number(x[2]), 0) };
};
for (const c of readdirSync(`${ROOT}contracts`).sort()) {
  if (!existsSync(`${ROOT}contracts/${c}/Cargo.toml`)) continue;
  run(`contract ${c}: cargo test`, 'cargo', ['test', '--offline', '--quiet'], { cwd: `${ROOT}contracts/${c}`, parse: cargoParse });
}

// ---- 2. SDK unit tests (no network)
const nodeParse = (out) => {
  const a = out.match(/(\d+) (?:\w+ )?tests? passed/) ?? out.match(/(\d+) passed, (\d+) failed/);
  return a ? { passed: Number(a[1]), failed: Number(a[2] ?? 0) } : {};
};
for (const s of ['test-security-regressions', 'test-scanner', 'test-planner', 'test-discovery', 'test-agent', 'test-approval-index', 'test-mcp'])
  if (existsSync(`${ROOT}scripts/${s}.mjs`)) run(`sdk ${s}`, 'node', [`scripts/${s}.mjs`], { parse: nodeParse });

const tapParse = (out) => ({ passed: Number(out.match(/pass (\d+)/)?.[1] ?? 0), failed: Number(out.match(/fail (\d+)/)?.[1] ?? 0) });
run('Fystack Cloud adapter (mock API)', 'node', ['--test', 'integrations/fystack-cloud/test.mjs'], { parse: tapParse });
if (existsSync(`${ROOT}x402/node_modules`)) run('x402 client and merchant (offline)', 'node', ['--test', 'x402/test.mjs'], { parse: tapParse });
else skip('x402 client and merchant (offline)', 'run `npm ci --prefix x402 --ignore-scripts` first');

// ---- 2a. every script parses (the opt-in testnet scripts are not run by default, so a syntax error there would stay hidden)
{
  const js = spawnSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).stdout.split('\n').filter((f) => /\.(mjs|js)$/.test(f) && !f.includes('/vendor/'));
  const bad = js.filter((f) => spawnSync('node', ['--check', `${ROOT}${f}`]).status !== 0);
  check('all scripts parse (node --check)', js.length > 0 && bad.length === 0, bad.join('; ') || `${js.length} files`);
}

// ---- 2b. secret scan of tracked + untracked (non-ignored) files: private keys, seeds, tokens. Pattern-based, not exhaustive.
{
  const files = spawnSync('git', ['-C', ROOT, 'ls-files', '-co', '--exclude-standard'], { encoding: 'utf8' }).stdout.split('\n').filter((f) => f && !/\.(png|jpg|gif|mp4|wasm|ico|woff2?)$/i.test(f) && !/package-lock\.json$|Cargo\.lock$/.test(f));
  const PAT = [['Stellar secret seed', /\bS[A-D][A-Z2-7]{54}\b/], ['PEM private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/], ['GitHub token', /\bgh[pousr]_[A-Za-z0-9]{36,}\b/], ['Anthropic/OpenAI-style key', /\bsk-(?:ant-)?[A-Za-z0-9_-]{32,}\b/], ['Vercel/npm token', /\b(?:npm_[A-Za-z0-9]{36}|vercel_[A-Za-z0-9]{24,})\b/], ['12/24-word mnemonic label', /\b(?:mnemonic|seed phrase)\s*[:=]\s*["'][a-z]+(?: [a-z]+){11,23}["']/i]];
  const hits = [];
  for (const f of files) { let t; try { t = readFileSync(`${ROOT}${f}`, 'utf8'); } catch { continue; }
    for (const [k, re] of PAT) if (re.test(t)) hits.push(`${f}: ${k}`); }
  check('secret scan (pattern-based, tracked + untracked files)', hits.length === 0, hits.length ? hits.slice(0, 10).join('; ') : `${files.length} files, no match`);
}
// ---- 2c. licenses of direct dependencies (from installed package.json files)
{
  const OK = /^(MIT|ISC|Apache-2\.0|BSD-2-Clause|BSD-3-Clause|0BSD|\(MIT OR Apache-2\.0\)|MIT OR Apache-2\.0|Apache-2\.0 OR MIT)$/;
  const bad = [];
  for (const dir of ['sdk', 'scripts']) {
    const pj = JSON.parse(readFileSync(`${ROOT}${dir}/package.json`, 'utf8'));
    for (const d of Object.keys({ ...pj.dependencies, ...pj.devDependencies })) {
      let lic = '?'; try { lic = JSON.parse(readFileSync(`${ROOT}${dir}/node_modules/${d}/package.json`, 'utf8')).license ?? '?'; } catch { /* not installed */ }
      if (!OK.test(String(lic))) bad.push(`${dir}:${d}=${lic}`);
    }
  }
  check('licenses: direct JS dependencies are permissive (MIT/ISC/Apache-2.0/BSD)', bad.length === 0, bad.join('; ') || 'all permissive; Rust crates listed in THIRD_PARTY_NOTICES.md');
}

// ---- 3. TypeScript declarations
run('sdk index.d.ts typecheck (pinned tsc)', 'node', ['test/typecheck.mjs'], { cwd: `${ROOT}sdk` });

// ---- 4. dependency integrity: lockfiles present, installed tree matches, exact pins
for (const dir of ['sdk', 'scripts']) {
  const pkg = JSON.parse(readFileSync(`${ROOT}${dir}/package.json`, 'utf8'));
  const ranges = Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).filter(([, v]) => !/^\d+\.\d+\.\d+$/.test(v));
  check(`${dir}: dependencies pinned to exact versions`, ranges.length === 0, ranges.map(([k, v]) => `${k}@${v}`).join(', ') || `${Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).length} exact`);
  check(`${dir}: package-lock.json present`, existsSync(`${ROOT}${dir}/package-lock.json`));
  const ls = spawnSync('npm', ['ls', '--all', '--json'], { cwd: `${ROOT}${dir}`, encoding: 'utf8' });
  check(`${dir}: npm ls (installed tree matches lockfile)`, ls.status === 0, ls.status === 0 ? '' : (JSON.parse(ls.stdout || '{}').problems ?? []).slice(0, 3).join('; '));
}
for (const c of readdirSync(`${ROOT}contracts`)) {
  const toml = `${ROOT}contracts/${c}/Cargo.toml`;
  if (!existsSync(toml)) continue;
  const t = readFileSync(toml, 'utf8');
  const sdkPinned = /soroban-sdk = (\{[^}]*version = )?"=\d/.test(t), lock = existsSync(`${ROOT}contracts/${c}/Cargo.lock`);
  check(`contract ${c}: soroban-sdk pinned (=x.y.z) and Cargo.lock present`, sdkPinned && lock);
}

// ---- 5. recorded evidence: release Wasm on disk matches the hashes recorded for the v0.3.0 testnet deployment
const depFile = `${ROOT}deployments/testnet-v030-exp.json`;
if (existsSync(depFile)) {
  const dep = JSON.parse(readFileSync(depFile, 'utf8'));
  for (const [k, crate] of [['agentBrake', 'agent-brake'], ['agentPolicy', 'agent-policy'], ['fnGuardPolicy', 'fn-guard-policy']]) {
    const f = `${ROOT}contracts/${crate}/target/wasm32v1-none/release/${crate.replaceAll('-', '_')}.wasm`;
    if (!dep[k]) { skip(`evidence: ${crate} deployment`, 'not deployed', 'pending'); continue; }
    if (!existsSync(f)) { skip(`evidence: ${crate} wasm hash`, 'release wasm not built (run: stellar contract build)'); continue; }
    check(`evidence: ${crate} release wasm == deployed wasm (${dep[k].address})`, sha(f) === dep[k].wasmSha256 && sha(f) === dep[k].wasmHash, `sha256 ${sha(f).slice(0, 16)}…`);
  }
  if (dep.lastE2E?.report && existsSync(`${ROOT}${dep.lastE2E.report}`)) {
    const rep = JSON.parse(readFileSync(`${ROOT}${dep.lastE2E.report}`, 'utf8'));
    const bad = rep.results.filter((r) => !r.pass);
    const hashes = rep.results.filter((r) => r.hash).length;
    check(`evidence: agent E2E report ${dep.lastE2E.report.split('/').pop()} — all scenarios as expected`, bad.length === 0, `${rep.results.length - bad.length}/${rep.results.length}, ${hashes} with tx hash`);
  }
} else skip('evidence: v0.3.0 testnet deployment', 'deployments/testnet-v030-exp.json not found', 'pending');

// ---- 6. optional checks
if (args.has('--frontend')) {
  const media = process.env.PLAYWRIGHT_DIR ?? `${process.env.HOME}/hybrid-pq-signer-media`;
  if (existsSync(`${media}/node_modules/playwright`)) run('frontend: Security Console (desktop + mobile, read-only)', 'node', ['sdk/test/console-screens.mjs'], { parse: (o) => { const m = o.match(/(\d+)\/(\d+) console checks passed/); return m ? { passed: Number(m[1]), failed: Number(m[2]) - Number(m[1]) } : {}; } });
  else skip('frontend: Security Console', `Playwright not found at ${media} (set PLAYWRIGHT_DIR)`);
} else skip('frontend: Security Console', 'opt-in: --frontend (needs Playwright and a local static server on :5176)');

if (args.has('--testnet-read')) {
  run('testnet (read-only): recorded agent E2E transactions exist and succeeded', 'node', ['scripts/check-evidence-testnet.mjs'], { parse: nodeParse });
} else skip('testnet read-only evidence check', 'opt-in: --testnet-read');

if (args.has('--testnet-write')) {
  if (process.env.E2E_TESTNET_WRITE !== '1') skip('testnet write: agent E2E', 'refused: also set E2E_TESTNET_WRITE=1');
  else run('testnet write: agent E2E (fresh disposable account)', 'node', ['e2e-agent-testnet.mjs'], { cwd: `${ROOT}scripts` });
} else skip('testnet write: agent E2E', 'opt-in: --testnet-write with E2E_TESTNET_WRITE=1 (sends testnet transactions)');

skip('v0.2.0 USDC tests (6)', 'pending: the test holder has 0 USDC (needs a human to fund it on testnet)', 'pending');
skip('v0.2.0 rolling 24 h window (real time)', 'pending: run sh scripts/check-rolling-window.sh after 2026-12-19 15:33 CET', 'pending');

// ---- report
const summary = { pass: results.filter((r) => r.status === 'pass').length, fail: results.filter((r) => r.status === 'fail').length, skipped: results.filter((r) => r.status === 'skipped').length, pending: results.filter((r) => r.status === 'pending').length };
const env = { node: process.version, platform: `${process.platform}-${process.arch}`, cargo: spawnSync('cargo', ['--version'], { encoding: 'utf8' }).stdout.trim(), stellarCli: spawnSync('stellar', ['--version'], { encoding: 'utf8' }).stdout.split('\n')[0] };
const report = { tool: 'hybrid-pq-signer verify', version: '0.3.0-exp', started, finished: new Date().toISOString(), source: { gitHead: git, uncommittedEntries: dirty }, environment: env, summary, results };
writeFileSync(`${ROOT}verify-result.json`, JSON.stringify(report, null, 2) + '\n');
console.log(`\n${summary.pass} pass · ${summary.fail} fail · ${summary.skipped} skipped · ${summary.pending} pending → verify-result.json`);
process.exit(summary.fail ? 1 : 0);

// Type-checks index.d.ts and examples/consumer.ts with the pinned TypeScript compiler.
// @stellar/stellar-sdk 16.4.1's own declarations have errors under full checking (missing js-xdr and
// json-schema types), so those are reported separately and do not fail the check; any error in
// this package's files does.
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['tsc', '-p', 'tsconfig.json', '--pretty', 'false'], { encoding: 'utf8' });
const lines = (r.stdout + r.stderr).split('\n').filter((l) => /error TS\d+/.test(l));
const upstream = lines.filter((l) => l.startsWith('node_modules/'));
const ours = lines.filter((l) => !l.startsWith('node_modules/'));
for (const l of ours) console.error(l);
console.log(`typecheck: ${ours.length} error(s) in this package · ${upstream.length} in upstream node_modules declarations (ignored)`);
process.exit(ours.length ? 1 : 0);

// Measures inspectAccount wall time. SDK_SRC=<path to sdk/src/index.js> to benchmark another version.
//   node test/bench-scan.mjs <account> [runs]
import { Keypair } from '@stellar/stellar-sdk';
const m = await import(process.env.SDK_SRC ?? '../src/index.js');
const [account, runs = 3] = process.argv.slice(2);
const kp = Keypair.random(); await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
const client = m.createClient({ readSource: kp.publicKey() });
const out = {};
for (const [mode, opts] of Object.entries({ quick: { approvals: false }, deep: { approvals: { timeBudgetMs: 60000 } } })) {
  const t = [];
  for (let i = 0; i < Number(runs); i++) { const s = performance.now(); const r = await m.inspectAccount(client, account, { token: m.TESTNET_CONTRACTS.xlm, ...opts }); t.push(Math.round(performance.now() - s)); out.last = r.scan.status; }
  out[mode] = { ms: t, median: t.sort((a, b) => a - b)[Math.floor(t.length / 2)] };
}
console.log(JSON.stringify(out));

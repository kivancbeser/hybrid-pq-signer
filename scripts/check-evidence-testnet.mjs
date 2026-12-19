// Read-only: re-checks every transaction hash recorded in the latest v0.3.0 agent E2E report (and the
// deployment record) against Stellar testnet RPC. "confirmed" must be SUCCESS, "failed-on-chain" must be
// FAILED, deployments must be SUCCESS. Also prints the fee and envelope size of each transaction.
// RPC keeps transactions for a limited window (about 7 days on SDF testnet): older hashes report NOT_FOUND,
// which is counted as "unverifiable", not as passed.
//   node scripts/check-evidence-testnet.mjs [report.json] [--json out.json]
import { readFileSync, writeFileSync } from 'node:fs';
import { rpc } from '@stellar/stellar-sdk';

const ROOT = new URL('..', import.meta.url).pathname;
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const dep = JSON.parse(readFileSync(`${ROOT}deployments/testnet-v030-exp.json`, 'utf8'));
const argv = process.argv.slice(2);
const outArg = argv[argv.indexOf('--json') + 1];
const reportPath = argv.find((a) => a.endsWith('.json') && !a.startsWith('--') && (argv.indexOf('--json') < 0 || a !== outArg)) ?? `${ROOT}${dep.lastE2E.report}`;
const outIdx = argv.indexOf('--json');
const rep = JSON.parse(readFileSync(reportPath, 'utf8'));

const items = [
  ...['agentBrake', 'agentPolicy', 'fnGuardPolicy'].flatMap((k) => [[`${k} upload`, dep[k]?.uploadTx, 'SUCCESS'], [`${k} deploy`, dep[k]?.deployTx, 'SUCCESS']]),
  ...rep.results.filter((r) => r.hash).map((r) => [r.name, r.hash, r.evidence === 'failed-on-chain' ? 'FAILED' : 'SUCCESS']),
].filter(([, h]) => h);

let pass = 0, fail = 0, unverifiable = 0;
const rows = [];
for (const [name, hash, want] of items) {
  let r;
  for (let k = 0; k < 3 && !r; k++) { try { r = await server.getTransaction(hash); } catch { await new Promise((s) => setTimeout(s, 1000)); } }
  const status = r?.status ?? 'RPC_ERROR';
  const row = { name, hash, expected: want, status };
  if (r && status !== 'NOT_FOUND') {
    row.ledger = r.ledger;
    row.envelopeBytes = r.envelopeXdr.toXDR().length;
    row.feeChargedStroops = Number(r.resultXdr.feeCharged().toString());
    try { // declared Soroban resources (from simulation; the network charges against these)
      const res = r.envelopeXdr.v1().tx().ext().sorobanData().resources();
      row.declared = { instructions: res.instructions(), diskReadBytes: res.diskReadBytes?.() ?? res.readBytes?.(), writeBytes: res.writeBytes() };
    } catch { /* classic op or unknown envelope shape */ }
  }
  if (status === 'NOT_FOUND') unverifiable++; else if (status === want) pass++; else fail++;
  rows.push(row);
  console.log(`${status === want ? 'ok  ' : status === 'NOT_FOUND' ? 'gone' : 'FAIL'} ${name.slice(0, 70).padEnd(70)} ${status}${row.feeChargedStroops != null ? ` fee ${row.feeChargedStroops} env ${row.envelopeBytes}B` : ''}`);
}
if (outIdx >= 0) writeFileSync(argv[outIdx + 1], JSON.stringify({ checked: new Date().toISOString(), report: reportPath.replace(ROOT, ''), rows }, null, 2) + '\n');
console.log(`\n${pass} passed, ${fail} failed, ${unverifiable} unverifiable (outside RPC retention)`);
process.exit(fail ? 1 : 0);

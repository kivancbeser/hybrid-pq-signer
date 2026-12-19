// Read-only testnet check of cursor paging against the REAL stellar-rpc (a fake RPC missed this on 2026-12-19).
// The account filter is replaced by "all transfers of the XLM contract", so real full pages (200 events) occur.
import { discoverApprovals } from '../src/account.js';
import { createClient } from '../src/index.js';
const SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const base = createClient(), real = base.server;
let pages = 0, full = 0; const errors = [];
const server = { getLatestLedger: () => real.getLatestLedger(), async getEvents(q) {
  try { const r = await real.getEvents({ ...q, filters: [{ type: 'contract', contractIds: [SAC], topics: [['*', '*', '*', '*']] }] }); pages++; if (r.events.length >= 200) full++; return r; }
  catch (e) { errors.push(String(e?.message ?? JSON.stringify(e))); throw e; } } };
const latest = (await real.getLatestLedger()).sequence, look = Number(process.argv[2] ?? 300);
const r = await discoverApprovals({ server, view: async () => 0n }, SAC, [SAC], { lookbackLedgers: look });
console.log({ pages, full, errors: errors.slice(0, 2), assessed: r.assessed, fromLedger: r.fromLedger, latest, distinct: r.spendersSeen });
const ok = full > 0 && !errors.length && r.assessed === 'partial' && r.fromLedger <= latest - look + 5;
console.log(ok ? 'PASS  full pages read by cursor on the real RPC' : 'FAIL');
process.exit(ok ? 0 : 1);

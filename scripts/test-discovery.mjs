// Unit tests for discoverApprovals coverage accounting with a fake RPC (no network).
//   node scripts/test-discovery.mjs
import assert from 'node:assert/strict';
import { xdr, Address, nativeToScVal } from '@stellar/stellar-sdk';
import { discoverApprovals, recentPolicySpends, assertNoRecentSpends, USD_POLICY } from '../sdk/src/index.js';

const ACCT = 'CAGWZZTGWXOUQWTHUZAX7DSCI7STNXNZCQSIMJZ43BXBT2HBALNCOY6I';
const TOKEN = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const SPENDER = 'GB5OZHRY5REAQGZE5GA72FGUTA6APKHDQ5GPNEHIPENZWTCCXFTYUYHK';
const LATEST = 200_000;
let n = 0; const t = async (name, fn) => { await fn(); n++; console.log('ok', name); };
const ev = () => ({ contractId: TOKEN, topic: [xdr.ScVal.scvSymbol('approve'), new Address(ACCT).toScVal(), new Address(SPENDER).toScVal(), xdr.ScVal.scvSymbol('native')] });
function fakeClient({ failWindowContaining, eventAt, allowance = 5n, flaky = 0 } = {}) {
  let calls = 0;
  return { calls: () => calls,
    server: { getLatestLedger: async () => ({ sequence: LATEST }),
      async getEvents({ startLedger, endLedger }) {
        calls++;
        if (flaky && calls <= flaky) throw new Error('request exceeded processing limit');
        if (failWindowContaining && startLedger <= failWindowContaining && failWindowContaining < endLedger) throw new Error('start is before oldest ledger (retention)');
        const events = eventAt && startLedger <= eventAt && eventAt < endLedger ? [ev()] : [];
        return { events, cursor: `${BigInt(endLedger - 1) << 32n}-4294967295` };
      } },
    view: async () => allowance };
}
await t('full coverage over the lookback, active approval found', async () => {
  const r = await discoverApprovals(fakeClient({ eventAt: LATEST - 50_000 }), ACCT, [TOKEN], { lookbackLedgers: 100_000 });
  assert.equal(r.assessed, 'partial'); assert.equal(r.toLedger - r.fromLedger, 100_000); assert.equal(r.active.length, 1); assert.equal(r.active[0].spender, SPENDER);
});
await t('a failed middle window stops coverage there: older completed windows are NOT counted', async () => {
  const r = await discoverApprovals(fakeClient({ failWindowContaining: LATEST - 35_000, eventAt: LATEST - 80_000 }), ACCT, [TOKEN], { lookbackLedgers: 100_000, concurrency: 3 });
  assert.equal(r.fromLedger, LATEST + 1 - 30_000); // windows [LATEST+1-10k·i, …): the 4th one failed
  // the event beyond the gap may have been seen by a parallel window, but coverage does not claim that range
  assert.match(r.reason, new RegExp(`from ledger ${r.fromLedger}`));
});
await t('newest window failing -> assessed none', async () => {
  const r = await discoverApprovals(fakeClient({ failWindowContaining: LATEST - 1 }), ACCT, [TOKEN], { lookbackLedgers: 100_000 });
  assert.equal(r.assessed, 'none'); assert.equal(r.active.length, 0);
});
await t('revoked approval (allowance 0) is not reported active', async () => {
  const r = await discoverApprovals(fakeClient({ eventAt: LATEST - 10, allowance: 0n }), ACCT, [TOKEN], { lookbackLedgers: 20_000 });
  assert.equal(r.active.length, 0); assert.equal(r.spendersSeen, 1);
});
await t('transient processing-limit errors are retried with backoff', async () => {
  const r = await discoverApprovals(fakeClient({ flaky: 2 }), ACCT, [TOKEN], { lookbackLedgers: 10_000, concurrency: 1 });
  assert.equal(r.toLedger - r.fromLedger, 10_000);
});
await t('cancellation -> assessed none, reason cancelled', async () => {
  const ac = new AbortController(); ac.abort();
  const r = await discoverApprovals(fakeClient(), ACCT, [TOKEN], { lookbackLedgers: 50_000, signal: ac.signal });
  assert.equal(r.assessed, 'none'); assert.equal(r.reason, 'cancelled');
});

// ---- recentPolicySpends / assertNoRecentSpends (review M1): the old policy's spend events after a removal
const NOW = 1_800_000_000;
// Review round 4: recentPolicySpends fails closed without getLedgers, so the fake reports a ledger older than 24 h.
const spendClient = (closedAt, { fail = false } = {}) => ({ server: { getLatestLedger: async () => ({ sequence: LATEST }),
  getLedgers: async () => ({ ledgers: [{ ledgerCloseTime: String(NOW - 200_000) }] }),
  async getEvents({ endLedger }) { if (fail) throw new Error('down'); return { events: closedAt.map((ts) => ({ ledgerClosedAt: new Date(ts * 1000).toISOString() })), cursor: `${BigInt(endLedger - 1) << 32n}-4294967295` }; } } });
await t('a spend inside the last 24 h blocks the add until it leaves the window', async () => {
  const r = await recentPolicySpends(spendClient([NOW - 3600]), USD_POLICY, ACCT, { now: NOW, ledgers: 5_000 });
  assert.equal(r.complete, true); assert.equal(r.count, 1);
  await assert.rejects(assertNoRecentSpends(spendClient([NOW - 3600]), USD_POLICY, ACCT, { now: NOW, ledgers: 5_000 }), (e) => e.code === 'BUDGET_RESET' && e.retryAfter === NOW - 3600 + 86_401);
});
await t('spends older than 24 h do not block', async () => {
  const r = await assertNoRecentSpends(spendClient([NOW - 90_000]), USD_POLICY, ACCT, { now: NOW, ledgers: 5_000 });
  assert.equal(r.count, 0);
});
await t('an RPC failure fails closed', async () => {
  await assert.rejects(assertNoRecentSpends(spendClient([], { fail: true }), USD_POLICY, ACCT, { now: NOW, ledgers: 5_000 }), /could not be read/);
});
await t('review L1: more than 5 tokens are all searched (chunked filters)', async () => {
  const seen = []; const c = fakeClient(); const g = c.server.getEvents; c.server.getEvents = async (q) => { seen.push(q.filters.flatMap((f) => f.contractIds)); return g(q); };
  const toks = Array.from({ length: 7 }, () => TOKEN);
  await discoverApprovals(c, ACCT, toks, { lookbackLedgers: 10_000 });
  assert.equal(seen[0].length, 7);
});
console.log(`\n${n} discovery tests passed`);

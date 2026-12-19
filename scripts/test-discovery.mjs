// Unit tests for discoverApprovals coverage accounting with a fake RPC (no network).
//   node scripts/test-discovery.mjs
import assert from 'node:assert/strict';
import { xdr, Address, nativeToScVal } from '@stellar/stellar-sdk';
import { discoverApprovals, recentPolicySpends, assertNoRecentSpends, USD_POLICY, DUAL_LIMIT_POLICY } from '../sdk/src/index.js';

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
/** Fake RPC: spends = [{ ts, token? }] or timestamps; applies the token topic filter; optional bounded scan per request. */
const spendClient = (spends, { fail = false, scan = Infinity, oldestCloseTime = NOW - 200_000 } = {}) => {
  const list = spends.map((x) => (typeof x === 'number' ? { ts: x } : x));
  const c = { seenFilters: [], server: { getLatestLedger: async () => ({ sequence: LATEST }),
    ...(oldestCloseTime ? { getLedgers: async () => ({ ledgers: [{ ledgerCloseTime: String(oldestCloseTime) }] }) } : {}),
    async getEvents({ startLedger, cursor, endLedger, filters }) {
      if (fail) throw new Error('down');
      if (cursor && (startLedger || endLedger)) throw new Error('ledger ranges and cursor cannot both be set'); // real RPC rule
      endLedger ??= LATEST + 1;
      c.seenFilters.push(filters[0].topics);
      const from = cursor ? Number(BigInt(cursor.split('-')[0]) >> 32n) + 1 : startLedger;
      const stop = Math.min(endLedger, from + scan);
      const want = filters[0].topics.length === 1 ? filters[0].topics[0][2] : null; // token-scoped filter
      const evs = from === (cursor ? -1 : startLedger) || !cursor ? list.filter((x) => !want || x.tokenXdr === want).map((x) => ({ ledgerClosedAt: new Date(x.ts * 1000).toISOString() })) : [];
      return { events: evs, cursor: `${BigInt(stop - 1) << 32n}-4294967295` };
    } } };
  return c;
};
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
await t('v0.3: token-scoped spend check: another token\'s spend does not block, the same token\'s does', async () => {
  const { Address } = await import('@stellar/stellar-sdk');
  const tx = (c) => new Address(c).toScVal().toXDR('base64');
  const OTHER = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
  const c1 = spendClient([{ ts: NOW - 3600, tokenXdr: tx(OTHER) }]);
  await assertNoRecentSpends(c1, DUAL_LIMIT_POLICY, ACCT, { now: NOW, ledgers: 5_000, token: TOKEN });
  assert.equal(c1.seenFilters[0].length, 1);
  const c2 = spendClient([{ ts: NOW - 3600, tokenXdr: tx(TOKEN) }]);
  await assert.rejects(assertNoRecentSpends(c2, DUAL_LIMIT_POLICY, ACCT, { now: NOW, ledgers: 5_000, token: TOKEN }), (e) => e.code === 'BUDGET_RESET');
  const c3 = spendClient([]);
  await assertNoRecentSpends(c3, USD_POLICY, ACCT, { now: NOW, ledgers: 5_000, token: TOKEN });
  assert.equal(c3.seenFilters[0].length, 2, 'v1 events have no token topic: the token filter is not applied');
});
await t('v0.3 B-F3: an RPC that scans fewer ledgers per request is paged by cursor, not taken as complete', async () => {
  const c = spendClient([], { scan: 50 });
  const r = await recentPolicySpends(c, USD_POLICY, ACCT, { now: NOW, ledgers: 300 });
  assert.equal(r.complete, true); assert.ok(c.seenFilters.length >= 6, `paged ${c.seenFilters.length} requests`);
});
await t('v0.3 B-F3: a search whose oldest ledger is younger than 24 h is incomplete (fail closed)', async () => {
  const r = await recentPolicySpends(spendClient([], { oldestCloseTime: NOW - 3600 }), USD_POLICY, ACCT, { now: NOW, ledgers: 5_000 });
  assert.equal(r.complete, false);
});
await t('review L1: more than 5 tokens are all searched (chunked filters)', async () => {
  const seen = []; const c = fakeClient(); const g = c.server.getEvents; c.server.getEvents = async (q) => { seen.push(q.filters.flatMap((f) => f.contractIds)); return g(q); };
  const toks = Array.from({ length: 7 }, () => TOKEN);
  await discoverApprovals(c, ACCT, toks, { lookbackLedgers: 10_000 });
  assert.equal(seen[0].length, 7);
});
console.log(`\n${n} discovery tests passed`);

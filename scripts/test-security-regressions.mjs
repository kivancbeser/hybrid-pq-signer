// Regression tests for the 2026-12-18 review findings B-F1 (XSS via on-chain rule data), B-F2 (rule truncation)
// and B-F3 (24 h spend search treated a short page as a fully searched window). No network.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { nativeToScVal, Keypair } from '@stellar/stellar-sdk';
import { inspectAccount, validRuleShape, recentPolicySpends, discoverApprovals } from '../sdk/src/account.js';
import { TxError } from '../sdk/src/core.js';

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } };
const ACC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const G = Keypair.random().publicKey();
const ok = (id) => ({ id, name: 'admin', context_type: ['Default'], signers: [['Delegated', G]], policies: [], valid_until: null });
const XSS = '<img src=x onerror=alert(1)>';

/** Fake client: `rules` is a map id -> native rule (what scValToNative would give); count fixed. */
const fakeClient = (count, rules) => ({
  async view(c, fn, args) {
    if (fn === 'get_context_rules_count') return count;
    if (fn === 'get_context_rule') { const id = args[0].u32(); if (id in rules) return rules[id]; throw new Error('missing'); }
    throw new Error('unexpected ' + fn);
  },
  server: { getLatestLedger: async () => ({ sequence: 1000, closeTime: 0 }), getLedgerEntries: async () => ({ entries: [] }), getContractData: async () => { throw new Error('none'); } },
});

await t('B-F1: a contract returning a string rule id (markup) is unsupported, never rendered', async () => {
  const i = await inspectAccount(fakeClient(1, { 0: { ...ok(0), id: XSS } }), ACC, { mode: 'quick' });
  assert.equal(i.supported, false);
  assert.ok(!JSON.stringify(i).includes('<img'));
});
await t('B-F1: string valid_until, odd context type, bad signer, non-strkey policy are all refused', async () => {
  for (const bad of [{ valid_until: XSS }, { context_type: ['Default', XSS] }, { context_type: ['CallContract', XSS] },
    { signers: [['External', XSS, new Uint8Array(1)]] }, { policies: [XSS] }, { name: 7 }, { id: -1 }, { id: 1.5 }]) {
    assert.equal(validRuleShape({ ...ok(0), ...bad }), false, JSON.stringify(Object.keys(bad)));
    const i = await inspectAccount(fakeClient(1, { 0: { ...ok(0), ...bad } }), ACC, { mode: 'quick' });
    assert.equal(i.supported, false);
  }
  assert.equal(validRuleShape(ok(0)), true);
});
await t('B-F1: a non-integer or absurd rule count is unsupported', async () => {
  for (const c of [XSS, -1, 1e9, 1.5]) assert.equal((await inspectAccount(fakeClient(c, {}), ACC, { mode: 'quick' })).supported, false);
});
await t('B-F1: every rule-id/valid_until interpolation in the web app is escaped (static check)', () => {
  const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  const raw = src.match(/\$\{(x|r\.rule|ru)\.(id|valid_until)\}|Rule \$\{id\}/g) ?? [];
  assert.deepEqual(raw, [], `unescaped sinks: ${raw.join(', ')}`);
});
await t('B-F2: more rules than the count (read race) marks the inspection inconsistent, no rule is dropped', async () => {
  const i = await inspectAccount(fakeClient(2, { 0: ok(0), 1: ok(1), 2: { ...ok(2), name: 'added during read' } }), ACC, { mode: 'quick' }).catch((e) => ({ error: e.message }));
  if (i.error) throw new Error('inspectAccount threw: ' + i.error);
  assert.equal(i.rules.length, 3);
  assert.equal(i.trust.consistent, false);
  assert.notEqual(i.scan.status, 'protected');
});

const LATEST = 50_000, NOW = 1_800_000_000;
/** Same rule as the real stellar-rpc (checked on testnet 2026-12-19): -32602 when both are set. */
function rpcRule(q) { if (q.cursor && (q.startLedger || q.endLedger)) throw new Error('ledger ranges and cursor cannot both be set'); }
const spendClient = ({ scan = Infinity, oldestCloseTime, events = [] } = {}) => {
  const c = { requests: 0, server: { getLatestLedger: async () => ({ sequence: LATEST }),
    ...(oldestCloseTime ? { getLedgers: async () => ({ ledgers: [{ ledgerCloseTime: String(oldestCloseTime) }] }) } : {}),
    async getEvents({ startLedger, cursor, endLedger }) {
      c.requests++; rpcRule({ startLedger, cursor, endLedger }); endLedger ??= LATEST + 1;
      const from = cursor ? Number(BigInt(cursor.split('-')[0]) >> 32n) + 1 : startLedger;
      const stop = Math.min(endLedger, from + scan);
      const evs = events.filter((e) => e.ledger >= from && e.ledger < stop).map((e) => ({ ledger: e.ledger, ledgerClosedAt: Number.isFinite(e.ts) ? new Date(e.ts * 1000).toISOString() : "not-a-date" }));
      return { events: evs, cursor: `${BigInt(stop - 1) << 32n}-4294967295` };
    } } };
  return c;
};
const POLICY = 'CBS5S3WDJLRUPPVJBGPRJEGOEI2TTJDKY5F7FZO7ULKTD5B3HPRGALTU';
await t('B-F3: an RPC that scans only 50 ledgers per request is paged until the window end (spend found)', async () => {
  const c = spendClient({ scan: 50, oldestCloseTime: NOW - 100_000, events: [{ ledger: LATEST - 20, ts: NOW - 60 }] });
  const r = await recentPolicySpends(c, POLICY, ACC, { now: NOW, ledgers: 300 });
  assert.equal(r.count, 1, 'the spend near the window end must be found');
  assert.ok(c.requests >= 6);
});
await t('B-F3: a search whose oldest ledger is younger than 24 h is incomplete (fail closed)', async () => {
  assert.equal((await recentPolicySpends(spendClient({ oldestCloseTime: NOW - 3600 }), POLICY, ACC, { now: NOW, ledgers: 300 })).complete, false);
});

await t('B2-L1: no getLedgers, or an unreadable close time, means incomplete (no ledger-count assumption)', async () => {
  assert.equal((await recentPolicySpends(spendClient({}), POLICY, ACC, { now: NOW, ledgers: 300 })).complete, false);
  const c = spendClient({ oldestCloseTime: NOW - 100_000 }); c.server.getLedgers = async () => ({ ledgers: [{ ledgerCloseTime: 'x' }] });
  assert.equal((await recentPolicySpends(c, POLICY, ACC, { now: NOW, ledgers: 300 })).complete, false);
  const c2 = spendClient({ oldestCloseTime: NOW - 100_000 }); c2.server.getLedgers = async () => { throw new Error('down'); };
  assert.equal((await recentPolicySpends(c2, POLICY, ACC, { now: NOW, ledgers: 300 })).complete, false);
});
await t('B2-L1: an event with an unreadable close time makes the search incomplete', async () => {
  const c = spendClient({ oldestCloseTime: NOW - 100_000, events: [{ ledger: LATEST - 20, ts: NaN }] });
  assert.equal((await recentPolicySpends(c, POLICY, ACC, { now: NOW, ledgers: 300 })).complete, false);
});
await t('round 4: 450 approvals in ONE ledger are paged by cursor (all seen, no busy loop, no skip)', async () => {
  const TOK = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', L = 1000, N = 450;
  const sp = Array.from({ length: N }, () => Keypair.random().publicKey());
  const ev = (i) => ({ ledger: L, contractId: TOK, topic: [nativeToScVal('approve', { type: 'symbol' }), nativeToScVal(ACC, { type: 'address' }), nativeToScVal(sp[i], { type: 'address' })] });
  let calls = 0;
  const client = { server: { getLatestLedger: async () => ({ sequence: L + 5 }), getLedgerEntries: async () => ({ entries: [] }),
    async getEvents(q) {
      rpcRule(q); const tip = L + 5;
      calls++; if (calls > 50) throw new Error('busy loop');
      const from = q.cursor ? Number(q.cursor.split('-')[1]) : 0; // event index inside ledger L
      if (!q.cursor && q.startLedger > L) return { events: [], cursor: `${BigInt(q.endLedger - 1) << 32n}-0` };
      const page = []; for (let i = from; i < Math.min(N, from + 200); i++) page.push(ev(i));
      const done = from + 200 >= N;
      return { events: page, cursor: done ? `${BigInt(tip) << 32n}-0` : `${BigInt(L) << 32n}-${from + 200}` };
    } } };
  client.view = async () => 0n;
  const r = await discoverApprovals(client, ACC, [TOK], { lookbackLedgers: 10, timeBudgetMs: 5_000 });
  assert.equal(r.spendersSeen, N, 'every spender is seen');
  assert.equal(r.assessed, 'partial'); assert.equal(r.fromLedger, L - 5, 'the whole window counts as searched');
  assert.equal(calls, 3);
});
await t('round 4: an RPC that returns the same cursor for a full page fails closed', async () => {
  const TOK = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
  const full = Array.from({ length: 200 }, () => ({ contractId: TOK, topic: [nativeToScVal('approve', { type: 'symbol' }), nativeToScVal(ACC, { type: 'address' }), nativeToScVal(G, { type: 'address' })] }));
  let calls = 0;
  const client = { server: { getLatestLedger: async () => ({ sequence: 1005 }), getLedgerEntries: async () => ({ entries: [] }),
    async getEvents() { calls++; return { events: full, cursor: `${1000n << 32n}-7` }; } } };
  const r = await discoverApprovals(client, ACC, [TOK], { lookbackLedgers: 10, timeBudgetMs: 3_000 }).catch((e) => ({ err: e.message }));
  assert.ok(calls <= 3, `made ${calls} calls`);
  assert.equal(r.assessed, 'none');
});
await t('cursor paging: 450 spends in one window are each counted once across the window border', async () => {
  // Events straddle the first 10,000-ledger window: cursor requests have no endLedger, so pages run past its end.
  const start = LATEST - 24_000, evs = Array.from({ length: 450 }, (_, i) => ({ ledger: start + 9_800 + i, ts: NOW - 3600 }));
  let calls = 0;
  const server = { getLatestLedger: async () => ({ sequence: LATEST }), getLedgers: async () => ({ ledgers: [{ ledgerCloseTime: String(NOW - 120_000) }] }),
    async getEvents(q) {
      rpcRule(q); if (++calls > 50) throw new Error('busy loop');
      const after = q.cursor ? BigInt(q.cursor.split('-')[0]) >> 32n : BigInt(q.startLedger) - 1n, end = q.endLedger ?? LATEST + 1;
      const page = evs.filter((e) => BigInt(e.ledger) > after && e.ledger < end).slice(0, 200);
      const c = page.length === 200 ? page[199].ledger : Math.min(end, Number(after) + 10_001) - 1;
      return { events: page.map((e) => ({ ledger: e.ledger, ledgerClosedAt: new Date(e.ts * 1000).toISOString() })), cursor: `${BigInt(c) << 32n}-1` };
    } };
  const r = await recentPolicySpends({ server }, POLICY, ACC, { now: NOW });
  assert.equal(r.complete, true); assert.equal(r.count, 450);
});
await t('an RPC outage or setup error is not reported as "not an OpenZeppelin account"', async () => {
  const boom = await inspectAccount({ server: {}, view: async () => { throw new Error('fetch failed'); } }, ACC, { mode: 'quick' });
  assert.equal(boom.supported, false); assert.match(boom.reason, /could not be read.*Nothing is known/);
  const not = await inspectAccount({ server: {}, view: async () => { throw new TxError('HostError: Error(WasmVm, MissingValue)'); } }, ACC, { mode: 'quick' });
  assert.match(not.reason, /Does not expose/);
});
await t('positive control: a complete search with no spends is complete', async () => {
  const r = await recentPolicySpends(spendClient({ oldestCloseTime: NOW - 100_000 }), POLICY, ACC, { now: NOW, ledgers: 300 });
  assert.equal(r.complete, true); assert.equal(r.count, 0);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

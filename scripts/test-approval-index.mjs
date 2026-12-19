// EXPERIMENTAL v0.3.0: forward approval index, with a fake RPC that behaves like stellar-rpc in the
// ways that matter here (bounded scan per request, page limit, cursor paging). No network.
import assert from 'node:assert/strict';
import { xdr, Keypair, StrKey, Address } from '@stellar/stellar-sdk';
import { newApprovalIndex, syncApprovalIndex, indexCoverage, approvalsFromIndex } from '../sdk/src/index.js';

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } };
const NET = 'Test SDF Network ; September 2015';
const C = (n) => StrKey.encodeContract(Buffer.alloc(32, n));
const ACC = C(1), TOKEN = C(2), JUNK = C(9);
const SPENDER = Keypair.random().publicKey(), SPENDER2 = Keypair.random().publicKey(), SPENDER3 = Keypair.random().publicKey();
const ev = (ledger, owner, spender, token = TOKEN) => ({ ledger, contractId: token, topic: [xdr.ScVal.scvSymbol('approve'), new Address(owner).toScVal(), new Address(spender).toScVal()] });
const toid = (ledger, idx) => (BigInt(ledger) << 32n) | BigInt(idx);
const cur = (ledger, idx) => `${toid(ledger, idx)}-0`;
const parse = (c) => { const v = BigInt(c.split('-')[0]); return [Number(v >> 32n), Number(v & 0xffffffffn)]; };

/** Fake stellar-rpc: scans at most `scan` ledgers per request, returns at most `limit` events, pages by cursor. */
function fakeClient({ latest, events = [], scan = 10_000, failFrom = null, allowance = {}, throwsFor = [], passphrase = NET }) {
  const sorted = events.map((e, i) => ({ ...e, i })).sort((a, b) => a.ledger - b.ledger || a.i - b.i);
  let calls = 0;
  return {
    passphrase, calls: () => calls,
    server: {
      getLatestLedger: async () => ({ sequence: latest }),
      getEvents: async ({ startLedger, cursor, endLedger, limit = 100 }) => {
        calls++;
        if (cursor && (startLedger || endLedger)) throw new Error('ledger ranges and cursor cannot both be set'); // real RPC rule
        const after = cursor ? parse(cursor) : [startLedger, -1];
        if (failFrom != null && after[0] >= failFrom) throw new Error('startLedger must be within the ledger range');
        const scanStart = cursor ? after[0] : startLedger;
        const scanEnd = Math.min(endLedger ?? latest + 1, scanStart + scan);
        const out = [];
        for (const e of sorted) {
          if (e.ledger < after[0] || (e.ledger === after[0] && e.i <= after[1])) continue;
          if (e.ledger >= scanEnd) break;
          out.push(e);
          if (out.length >= limit) return { events: out, cursor: cur(e.ledger, e.i) };
        }
        return { events: out, cursor: cur(scanEnd - 1, 0xffffffff) };
      },
    },
    view: async (token, _fn, [, sp]) => {
      if (throwsFor.includes(token)) throw new Error('junk contract panics');
      return BigInt(allowance[Address.fromScVal(sp).toString()] ?? 0);
    },
  };
}

await t('sync records approve events and advances', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  const r = await syncApprovalIndex(fakeClient({ latest: 200, events: [ev(150, ACC, SPENDER), ev(180, ACC, SPENDER2)] }), idx);
  assert.equal(r.events, 2); assert.equal(idx.syncedTo, 200); assert.equal(Object.keys(idx.approvals).length, 2); assert.equal(r.gap, null);
});
await t('review F1a: an index far behind still finds an approval beyond the first scan window', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 1_000 });
  const client = fakeClient({ latest: 26_000, events: [ev(16_000, ACC, SPENDER)] });
  const r = await syncApprovalIndex(client, idx);
  assert.equal(r.gap, null); assert.equal(idx.syncedTo, 26_000);
  assert.ok(idx.approvals[`${ACC}|${TOKEN}|${SPENDER}`], 'approval at ledger 16000 must be indexed');
  assert.ok(client.calls() >= 3);
});
await t('review F1b: a full page in the middle of a ledger does not skip the rest of that ledger', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  await syncApprovalIndex(fakeClient({ latest: 300, events: [ev(150, ACC, SPENDER), ev(150, ACC, SPENDER2), ev(150, ACC, SPENDER3)] }), idx, { pageLimit: 2 });
  assert.equal(Object.keys(idx.approvals).length, 3);
});
await t('tiny scan window and tiny pages: everything found, no gap', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 1 });
  const evs = Array.from({ length: 30 }, (_, k) => ev(10 + k * 37, ACC, Keypair.random().publicKey()));
  await syncApprovalIndex(fakeClient({ latest: 1_200, events: evs, scan: 50 }), idx, { pageLimit: 3, window: 400 });
  assert.equal(Object.keys(idx.approvals).length, 30); assert.equal(idx.gaps.length, 0);
});
await t('complete only for accounts created after the index start, no gap, in sync', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  await syncApprovalIndex(fakeClient({ latest: 200 }), idx);
  assert.equal(indexCoverage(idx, { accountCreatedLedger: 120, latestLedger: 210 }).coverage, 'complete');
  assert.equal(indexCoverage(idx, { accountCreatedLedger: 99, latestLedger: 210 }).coverage, 'partial');
  assert.equal(indexCoverage(idx, { accountCreatedLedger: undefined, latestLedger: 210 }).coverage, 'partial');
  assert.equal(indexCoverage(idx, { accountCreatedLedger: 120, latestLedger: 1000 }).coverage, 'partial');
});
await t('an RPC failure leaves a gap from the first unread ledger (fail closed)', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  const r = await syncApprovalIndex(fakeClient({ latest: 30_000, failFrom: 12_000 }), idx);
  assert.ok(r.gap); assert.equal(r.gap.from, 20_100); assert.equal(idx.syncedTo, 30_000); assert.equal(idx.gaps.length, 1);
  assert.equal(indexCoverage(idx, { accountCreatedLedger: 120, latestLedger: 30_000 }).coverage, 'partial');
});
await t('review F8: network mismatch is refused', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  await assert.rejects(syncApprovalIndex(fakeClient({ latest: 200, passphrase: 'Public Global Stellar Network ; September 2015' }), idx), /approval index is for/);
});
await t('live allowance re-check: only non-zero approvals are active', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  const client = fakeClient({ latest: 200, events: [ev(150, ACC, SPENDER), ev(160, ACC, SPENDER2), ev(170, C(8), SPENDER)], allowance: { [SPENDER]: 0, [SPENDER2]: 5 } });
  await syncApprovalIndex(client, idx);
  const a = await approvalsFromIndex(client, idx, ACC, { accountCreatedLedger: 110 });
  assert.equal(a.assessed, 'complete'); assert.equal(a.active.length, 1); assert.equal(a.active[0].spender, SPENDER2);
  assert.equal((await approvalsFromIndex(client, idx, ACC, { accountCreatedLedger: 50 })).assessed, 'partial');
});
await t('review F8: a junk contract whose allowance read fails downgrades to partial without breaking the check', async () => {
  const idx = newApprovalIndex({ network: NET, startLedger: 100 });
  const client = fakeClient({ latest: 200, events: [ev(150, ACC, SPENDER2), ev(160, ACC, SPENDER, JUNK)], allowance: { [SPENDER2]: 5 }, throwsFor: [JUNK] });
  await syncApprovalIndex(client, idx);
  const a = await approvalsFromIndex(client, idx, ACC, { accountCreatedLedger: 110 });
  assert.equal(a.assessed, 'partial'); assert.equal(a.unreadable, 1); assert.equal(a.active.length, 1);
});
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

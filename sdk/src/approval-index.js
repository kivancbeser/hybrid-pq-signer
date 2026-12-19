// EXPERIMENTAL (v0.3.0 research). A free, local, forward-only index of SEP-41 `approve` events.
//
// Why: RPC keeps about 7 days of events, so discoverApprovals can only say "partial". Full-history
// sources are either paid per query (Hubble on BigQuery) or mainnet-only object stores (the public
// Galexie data lake). A forward index started at ledger S and kept in sync without gaps sees every
// approval made after S. For an account created at or after S, that is the account's whole approval
// history, so coverage can honestly be "complete" (for tokens that emit standard SEP-41 approve
// events). For anything older, coverage stays "partial".
//
// Fail closed: a gap in syncing (RPC retention passed, errors, missed window) marks the index as
// broken from that point; it is never silently papered over.
import { xdr, scValToNative } from '@stellar/stellar-sdk';
import { addr } from './core.js';

/** A new, empty index starting at `startLedger`. `network` is the network passphrase (checked on every use). */
export function newApprovalIndex({ network, startLedger }) {
  if (!Number.isInteger(startLedger) || startLedger <= 0) throw new Error('startLedger required');
  if (!network) throw new Error('network passphrase required');
  return { version: 2, network, startLedger, syncedTo: startLedger - 1, gaps: [], approvals: {} };
}

const cursorLedger = (c) => { try { return Number(BigInt(String(c).split('-')[0]) >> 32n); } catch { return 0; } };
const checkNetwork = (client, index) => {
  if (client.passphrase && client.passphrase !== index.network) throw new Error(`approval index is for "${index.network}", client is on "${client.passphrase}"`);
};

/**
 * Fetches `approve` events (any contract) from the index's position up to the latest ledger and
 * records (owner, token, spender, ledger). The RPC scans a bounded number of ledgers per request and
 * pages by cursor, so the range is walked in windows; `syncedTo` advances only past a window whose
 * every page was read (a short page whose cursor reached the window's end). Any failure records a gap
 * from the first unread ledger (review F1). Returns { from, to, events, gap }.
 */
export async function syncApprovalIndex(client, index, { pageLimit = 200, window = 10_000, maxRequests = 2_000 } = {}) {
  checkNetwork(client, index);
  const latest = (await client.server.getLatestLedger()).sequence;
  const from = index.syncedTo + 1;
  if (from > latest) return { from, to: index.syncedTo, events: 0, gap: null };
  const approveTopic = xdr.ScVal.scvSymbol('approve').toXDR('base64');
  const filters = [{ type: 'contract', topics: [[approveTopic, '*', '*'], [approveTopic, '*', '*', '*']] }];
  let events = 0, requests = 0;
  const fail = (at, reason) => {
    const gap = { from: at, to: latest, reason };
    index.gaps.push(gap);
    index.syncedTo = latest; // everything from `at` is unknown and recorded as such; never "complete" over it
    return { from, to: latest, events, gap };
  };
  for (let ws = from; ws <= latest; ws += window) {
    const we = Math.min(ws + window, latest + 1); // window [ws, we)
    let req = { startLedger: ws, endLedger: we, filters, limit: pageLimit };
    let lastCursor = null;
    for (;;) {
      if (++requests > maxRequests) return fail(ws, 'request budget exhausted');
      let res;
      try { res = await client.server.getEvents(req); }
      catch (e) { return fail(ws, String(e?.message ?? e)); }
      for (const ev of res.events) {
        if (ev.ledger >= we) continue; // the next window reads it
        const t = ev.topic.map((x) => scValToNative(x));
        const owner = String(t[1]), spender = String(t[2]), token = String(ev.contractId);
        index.approvals[`${owner}|${token}|${spender}`] = { owner, token, spender, ledger: ev.ledger };
        events++;
      }
      const c = cursorLedger(res.cursor);
      const full = res.events.length >= pageLimit;
      if (c >= we || (!full && c >= we - 1)) break; // window completely read
      if (!res.cursor || res.cursor === lastCursor) return fail(ws, 'RPC cursor did not advance');
      lastCursor = res.cursor;
      req = { cursor: res.cursor, filters, limit: pageLimit }; // stellar-rpc refuses cursor + endLedger
    }
    index.syncedTo = we - 1;
  }
  return { from, to: index.syncedTo, events, gap: null };
}

/**
 * Coverage of `account` by the index. 'complete' only if the index started at or before the
 * account's creation ledger, has no gap after that ledger, and is synced to within `maxLag` ledgers.
 */
export function indexCoverage(index, { accountCreatedLedger, latestLedger, maxLag = 120 }) {
  if (!Number.isInteger(accountCreatedLedger)) return { coverage: 'partial', reason: 'account creation ledger unknown' };
  if (index.startLedger > accountCreatedLedger) return { coverage: 'partial', reason: `index starts at ledger ${index.startLedger}, after the account was created (${accountCreatedLedger})` };
  const gap = index.gaps.find((g) => g.to >= accountCreatedLedger);
  if (gap) return { coverage: 'partial', reason: `index has a gap from ledger ${gap.from} to ${gap.to} (${gap.reason})` };
  if (latestLedger - index.syncedTo > maxLag) return { coverage: 'partial', reason: `index is ${latestLedger - index.syncedTo} ledgers behind` };
  return { coverage: 'complete', reason: `every SEP-41 approve event since the account was created (ledger ${accountCreatedLedger}) is indexed up to ledger ${index.syncedTo}` };
}

/**
 * Approvals of `account` from the index, each re-checked with a live `allowance` read. Returns the
 * shape the scanner expects in trust.approvals ({ assessed, reason, active }).
 */
export async function approvalsFromIndex(client, index, account, { accountCreatedLedger }) {
  checkNetwork(client, index);
  const latest = (await client.server.getLatestLedger()).sequence;
  let cov = indexCoverage(index, { accountCreatedLedger, latestLedger: latest });
  const mine = Object.values(index.approvals).filter((a) => a.owner === account);
  // A junk contract can emit a fake approve event naming this account: a failing allowance read must
  // not break the check, but it downgrades coverage (review F8).
  const reads = await Promise.allSettled(mine.map(async (a) => ({ ...a, amount: BigInt(await client.view(a.token, 'allowance', [addr(account), addr(a.spender)])) })));
  const failed = reads.filter((r) => r.status === 'rejected').length;
  if (failed && cov.coverage === 'complete') cov = { coverage: 'partial', reason: `${failed} allowance read(s) failed` };
  const active = reads.filter((r) => r.status === 'fulfilled' && r.value.amount > 0n).map(({ value: x }) => ({ token: x.token, spender: x.spender, amount: x.amount.toString() }));
  return { assessed: cov.coverage, reason: `${cov.reason}. Scope: tokens that emit standard SEP-41 approve events.`, active, spendersSeen: mine.length, unreadable: failed, source: 'local-forward-index' };
}

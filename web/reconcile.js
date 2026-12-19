// What became of a payment whose outcome is not established yet. Read-only: nothing here signs or sends a payment again.
//
// Two open states that must stay apart:
//   unknown             this page submitted the transaction itself, so its hash is ours: the ledger status of that hash decides.
//   unverified-receipt  the SHOP settles an x402 payment and names a transaction. That name is a claim. A successful transaction
//                       proves nothing by itself: the SDK's verifyReceipt() must find exactly the agreed transfer in it.
// `declined` is open too: the shop said no, but only after it had received a signed payment.
import { payX402, verifyReceipt } from '../sdk/src/index.js';

const isHash = (h) => /^[0-9a-f]{64}$/.test(h ?? '');
export const OPEN = ['unknown', 'unverified-receipt', 'declined'];
export const isOpen = (d) => OPEN.includes(d?.outcome);
export const canCheck = (d) => isHash(d?.hash) && (d.outcome === 'unknown' || (d.outcome === 'unverified-receipt' && !!d.x402));
const REUSED = 'This transaction already belongs to another entry in this list.';
const NOT_SENT_AGAIN = 'Check it before you pay again, or you could pay twice.';

/** An SDK payment result whose confirmation did not arrive in time is not a failure: the transaction may still go through. */
export function settleUnknown(r) {
  if (r.outcome !== 'failed-on-chain' || !/^timeout waiting/.test(r.message ?? '')) return r;
  return { ...r, outcome: 'unknown', why: `It was sent, but Stellar has not confirmed it yet. ${NOT_SENT_AGAIN}` };
}
/** True only when the ledger proves it: the RPC still holds every ledger since the payment, and the transaction's 120 s have passed. */
export function hasLapsed(tx, loggedAt) {
  const from = Number(tx?.oldestLedgerCloseTime) * 1000, to = Number(tx?.latestLedgerCloseTime) * 1000;
  return tx?.status === 'NOT_FOUND' && loggedAt > 0 && from > 0 && from < loggedAt - 300_000 && to > loggedAt + 180_000;
}

/** Remembers the hash of a transaction this page hands to the network until the ledger answers, so a lost connection cannot turn "sent" into "not done". */
export function watchSubmissions(server, onSend = () => {}, w = { hash: null }) {
  const send = server.sendTransaction.bind(server), get = server.getTransaction.bind(server);
  server.sendTransaction = async (tx) => { w.hash = tx.hash().toString('hex'); onSend(w.hash); const r = await send(tx); if (r.status === 'ERROR') w.hash = null; return r; };
  server.getTransaction = async (h) => { const r = await get(h); if (h === w.hash && ['SUCCESS', 'FAILED'].includes(r.status)) w.hash = null; return r; };
  return w;
}

/**
 * One x402 purchase through the SDK. Adds two things the page needs: the agreed terms (public: token, payee, amount) for a later
 * check, and an honest result when the connection fails after the shop already has the signed payment.
 * `known` = hashes that already belong to other payments. Throws only when nothing was handed over.
 */
export async function purchase(session, url, { onStep = () => {}, known = [], ...o }) {
  let offer = null, signed = false, named = null, p;
  const step = (k, t, f) => { if (k === '402') offer = f; else if (k === 'signed') signed = true; else if (k === 'settled') named = t; onStep(k, t, f); };
  try { p = await payX402(session, url, { ...o, onStep: step }); } catch (e) {
    if (!signed) throw e;
    p = { outcome: 'unverified-receipt', hash: named, offer, data: null, ruleId: o.by === 'owner' ? session.state.adminRuleId : o.by, check: { ok: false, why: 'the connection failed after the shop received the signed payment' } };
  }
  if (p.outcome === 'paid' && known.includes(p.hash)) p = { ...p, outcome: 'unverified-receipt', check: { ok: false, why: REUSED } };
  if (!isOpen(p)) return p;
  const { asset, payTo, amount } = p.offer.requirement, why = p.outcome === 'declined' ? `The shop declined${p.message ? ` ("${String(p.message).slice(0, 120)}")` : ''}, but it had already received a signed payment. ${NOT_SENT_AGAIN}`
    : `The payment is not verified: ${p.check.why}. ${NOT_SENT_AGAIN}`;
  return { ...p, hash: isHash(p.hash) ? p.hash : null, x402: { asset, payTo, amount: String(amount) }, why };
}

/**
 * Looks at the ledger once more for one open entry. Returns { outcome, why }; the outcome stays as it was unless the evidence is there.
 * Throws when the ledger cannot be read (the entry stays open).
 */
export async function checkOutcome(session, d, { known = [] } = {}) {
  const same = (why) => ({ outcome: d.outcome, why, open: true });
  if (!canCheck(d)) return same('There is no transaction to check. Look at the treasury\'s payments in the explorer.');
  if (d.outcome === 'unverified-receipt') {
    if (known.includes(d.hash)) return same(`${REUSED} This payment stays unverified.`);
    const c = await verifyReceipt(session, d.hash, d.x402);
    return c.ok ? { outcome: 'confirmed', why: 'Checked again: the ledger shows exactly this transfer. Delivery of the data was not confirmed here.' } : same(`Still not verified: ${c.why}. ${NOT_SENT_AGAIN}`);
  }
  const t = await session.client.server.getTransaction(d.hash);
  if (t.status === 'SUCCESS') return { outcome: 'confirmed', why: 'Confirmed later, when the outcome was checked again.' };
  if (t.status === 'FAILED') return { outcome: 'failed-on-chain', why: 'The network refused it. No payment was made.' };
  if (hasLapsed(t, d.at)) return { outcome: 'lapsed', why: 'Stellar has no record of it and its time limit has passed, so it can no longer go through.' };
  return same(`Not on the ledger yet. ${NOT_SENT_AGAIN}`);
}

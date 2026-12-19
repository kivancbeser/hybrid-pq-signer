// Payment receipts: one format for recorded evidence and for payments of this browser session.
// A receipt copies named public fields only, so signatures, keys and session secrets can never reach it.
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const isHash = (h) => /^[0-9a-f]{64}$/.test(h ?? '');
export const txUrl = (h) => `https://stellar.expert/explorer/testnet/tx/${h}`;
export const REPO = 'https://github.com/kivancbeser/hybrid-pq-signer/blob/exp/v0.3.0/';
export const STATUS = { confirmed: ['ok', 'Confirmed'], paid: ['ok', 'Paid and delivered'], refused: ['no', 'Refused'], rejected: ['off', 'Declined by the owner'], declined: ['wait', 'Declined by the shop'], pending: ['wait', 'Waiting for approval'],
  'failed-on-chain': ['no', 'Failed on the network'], unknown: ['wait', 'Sent, outcome not known yet'], lapsed: ['off', 'Expired without confirmation'], 'unverified-receipt': ['wait', 'Payment not verified'], error: ['wait', 'Not completed'] };
const MARK = { ok: '<path d="M3.5 8.5l3 3 6-7"/>', no: '<path d="M4 4l8 8M12 4l-8 8"/>', wait: '<circle cx="8" cy="8" r="5.5"/><path d="M8 5v3.2l2 1.3"/>', off: '<path d="M4 8h8"/>' };
export const mark = (k) => `<svg class="mk" viewBox="0 0 16 16" aria-hidden="true">${MARK[k]}</svg>`;
export const statusHtml = (s) => { const [k, t] = STATUS[s] ?? ['off', s]; return `<span class="st-${k} stat">${mark(k)}${esc(t)}</span>`; };
export const xlm = (stroops) => `${(stroops / 1e7).toFixed(7).replace(/0+$/, '').replace(/\.$/, '')} XLM`;
export const utc = (t) => `${new Date(t).toISOString().slice(0, 16).replace('T', ' ')} UTC`;
const MOVED = { confirmed: 'Yes', paid: 'Yes', refused: 'No. Nothing was submitted.', rejected: 'No. Nothing was signed.', pending: 'No. Nothing was sent yet.', 'failed-on-chain': 'No. The transaction failed; its network fee was paid.' };
/** [label, text, kind] rows of a receipt. */
export function rows(r) {
  const paid = ['confirmed', 'paid'].includes(r.status) && isHash(r.hash);
  return [['Amount', `${r.amount} ${r.asset}`], ['Money moved', r.moved ?? (r.status in MOVED && (paid || !['confirmed', 'paid'].includes(r.status)) ? MOVED[r.status] : 'Not confirmed here. Open the transaction.')], ['Requested by', r.who], [paid ? 'Paid to' : 'Recipient', r.toName], r.to && ['Address', r.to, 'code'], r.authorization && [paid ? 'Authorized by' : r.status === 'refused' ? 'Signed by' : 'Authorization', r.authorization],
    r.decision && ['Policy decision', r.decision], r.error && ['Contract answer', r.error, 'code'], r.budget && ['Agent budget', r.budget],
    ['Network fee', r.status === 'refused' || r.status === 'rejected' || r.status === 'pending' ? 'None' : r.feeStroops > 0 ? xlm(r.feeStroops) : 'Not recorded here'], r.time && ['Time', utc(r.time)], ['Network', 'Stellar testnet'], isHash(r.hash) ? [r.claimed ? 'Transaction named by the shop' : 'Transaction', r.hash, 'tx'] : ['Transaction', 'None'], r.note && ['Note', r.note]].filter(Boolean);
}
export const heading = (r) => (['confirmed', 'paid'].includes(r.status) && isHash(r.hash) ? 'Payment receipt' : r.status === 'refused' || r.status === 'rejected' ? 'No payment was made' : r.status === 'pending' ? 'Payment request' : 'Payment record');
export const receiptText = (r) => [`Hybrid PQ Signer: ${heading(r)}`, r.title, `Source: ${r.origin}`, `Status: ${(STATUS[r.status] ?? [, r.status])[1]}`, ...rows(r).map(([k, v, t]) => `${k}: ${t === 'tx' ? txUrl(v) : v}`), 'Testnet only. Test funds have no value. Unaudited preview.'].join('\n') + '\n';
export function receiptHtml(r) {
  return `<p class="rc-origin ${r.recorded ? 'rec' : 'live'}">${esc(r.origin)}</p><h2 id="rc-h">${heading(r)}</h2><p class="rc-title">${esc(r.title)}</p>
    <p class="rc-amt"><b>${esc(r.amount)}</b> ${esc(r.asset)} ${statusHtml(r.status)}</p>
    <dl>${rows(r).slice(1).map(([k, v, t]) => `<div><dt>${k}</dt><dd>${t === 'tx' ? `<a href="${txUrl(v)}" target="_blank" rel="noopener">${v.slice(0, 10)}…${v.slice(-6)} View on Stellar ↗</a>` : t === 'code' ? `<code>${esc(v)}</code>` : esc(v)}</dd></div>`).join('')}</dl>
    ${r.source ? `<p class="fine"><a href="${REPO}${esc(r.source)}" target="_blank" rel="noopener">Source record ↗</a></p>` : ''}`;
}
let current = null;
export function openReceipt(r, lookupFee) {
  const d = document.getElementById('receipt'), draw = () => { document.getElementById('rc-body').innerHTML = receiptHtml(r); };
  current = r; draw(); d.showModal(); d.scrollTop = 0;
  if (lookupFee && ['confirmed', 'paid', 'failed-on-chain'].includes(r.status) && isHash(r.hash) && !(r.feeStroops > 0)) lookupFee(r.hash).then((f) => { if (f > 0 && current === r) { r.feeStroops = f; draw(); } }).catch(() => {});
}
if (typeof document !== 'undefined') {
  const d = document.getElementById('receipt'), say = (t) => { document.getElementById('rc-say').textContent = t; };
  d?.addEventListener('click', async (e) => {
    if (e.target === d || e.target.closest('[data-rc=close]')) { say(''); return d.close(); }
    if (e.target.closest('[data-rc=copy]')) { try { await navigator.clipboard.writeText(receiptText(current)); say('Copied'); } catch { say('Copying is blocked here. Use Download.'); } }
    if (e.target.closest('[data-rc=save]')) { const u = URL.createObjectURL(new Blob([receiptText(current)], { type: 'text/plain' })), a = document.createElement('a'); a.href = u; a.download = 'payment-record.txt'; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); say('Saved'); }
  });
}

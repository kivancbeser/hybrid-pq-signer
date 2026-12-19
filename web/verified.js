// "Verified on Stellar": recorded transactions, never shown as a live feed. Data: verified.json (scripts/build-verified.mjs).
import { esc, isHash, openReceipt, statusHtml, txUrl, utc } from './receipt.js';
let cache = null;
/** Recorded evidence as receipt objects. */
export function evidence() {
  cache ??= fetch('verified.json').then((r) => { if (!r.ok) throw new Error('missing'); return r.json(); }).then((j) => j.entries.map((e) => ({ ...e, recorded: true, origin: `Recorded evidence, ${e.time ? e.time.slice(0, 10) : '2026-12-19'}. Not a payment of this session.` })));
  cache.catch(() => { cache = null; }); return cache;
}
export const ledgerHtml = (list) => list.map((e) => `<li><button class="lg-row" data-evidence="${esc(e.id)}" aria-haspopup="dialog"><span class="lg-t"><b>${esc(e.title)}</b><small>${e.time ? esc(utc(e.time)) : 'Requested 2026-12-19'} · ${esc(e.who)}</small></span><span class="lg-a"><b>${esc(e.amount)}</b> ${esc(e.asset)}</span>${statusHtml(e.status)}</button>${isHash(e.hash) ? `<a class="lg-x" href="${txUrl(e.hash)}" target="_blank" rel="noopener" aria-label="View on Stellar: ${esc(e.title)}">View on Stellar ↗</a>` : '<span class="lg-x none">No transaction</span>'}</li>`).join('');
async function show() {
  const el = document.getElementById('ledger'); if (!el) return;
  try { el.innerHTML = ledgerHtml(await evidence()); } catch { el.innerHTML = '<li class="fine">The recorded list could not be loaded. <button class="secondary xs" data-evidence-retry>Try again</button> <a href="https://github.com/kivancbeser/hybrid-pq-signer/blob/exp/v0.3.0/docs/JUDGE_GUIDE.md" target="_blank" rel="noopener">Open the same evidence on GitHub ↗</a></li>'; }
}
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-evidence],[data-evidence-retry]'); if (!b) return;
  if (b.dataset.evidence) { const r = (await evidence()).find((x) => x.id === b.dataset.evidence); if (r) openReceipt(r); } else show();
});
show();

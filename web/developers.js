// Developers page: audience tabs, copy buttons and one example that runs on local data. No code typed by a visitor is ever executed.
import { SNIPPETS } from './snippets.js';
import { simulateAgentPayment } from '../sdk/src/agent.js';
import { esc } from './receipt.js';
const $ = (id) => document.getElementById(id), tabs = [...document.querySelectorAll('[data-aud]')];
const demo = (amount, to) => { const now = Math.floor(Date.now() / 1000), usdc = { symbol: 'USDC', decimals: 7, maxPerTxUnits: '5', dailyUnits: '50', priceBandUsd: ['0.95', '1.05'] };
  const r = simulateAgentPayment({ now, suspended: false, agent: { revoked: false, expiresAt: now + 3600, maxPerTxUsd: '5', dailyLimitUsd: '8', spentUsd24h: '3', recipients: ['data-shop'], tokens: { usdc } }, pool: { limitUsd: '10', spentUsd24h: '5.5' }, prices: { usdc: { price: '1', timestamp: now } } }, { token: 'usdc', to, amount });
  return `decision  ${r.decision}\nerror     ${r.error ?? 'none'}${r.code ? ` (#${r.code})` : ''}\nchecks    ${r.checks.filter((c) => c.ok).length} of ${r.checks.length} passed`; };
const show = (aud) => {
  for (const t of tabs) { const on = t.dataset.aud === aud; t.setAttribute('aria-selected', String(on)); t.tabIndex = on ? 0 : -1; if (on) $('dev-examples').setAttribute('aria-labelledby', t.id); }
  $('dev-examples').innerHTML = SNIPPETS.filter((s) => s.for === aud).map((s) => `<article class="snip"><header><h3>${esc(s.title)}</h3><button class="ghost xs" data-copy="${s.id}">Copy</button></header><p>${esc(s.text)}</p><pre tabindex="0" aria-label="Code: ${esc(s.title)}"><code>${esc(s.code)}</code></pre>${s.demo ? '<div class="trial"><label>Amount, USDC<input id="dev-amt" type="number" min="0.1" step="0.1" value="7.5"></label><label>Recipient<select id="dev-to"><option>data-shop</option><option>someone-else</option></select></label><pre id="dev-out" role="status" aria-live="polite"></pre></div>' : ''}</article>`).join('');
  if ($('dev-amt')) { const f = () => { try { $('dev-out').textContent = demo($('dev-amt').value || '0', $('dev-to').value); } catch (e) { $('dev-out').textContent = String(e.message ?? e); } }; $('dev-amt').oninput = f; $('dev-to').onchange = f; f(); }
};
tabs.forEach((t, i) => { t.addEventListener('click', () => show(t.dataset.aud)); t.addEventListener('keydown', (e) => { const d = { ArrowRight: 1, ArrowLeft: -1 }[e.key]; if (!d) return; const n = tabs[(i + d + tabs.length) % tabs.length]; n.focus(); n.click(); }); });
document.addEventListener('click', async (e) => {
  const b = e.target.closest?.('[data-copy],[data-copy-el]'); if (!b) return;
  const text = b.dataset.copy ? SNIPPETS.find((s) => s.id === b.dataset.copy).code : $(b.dataset.copyEl).textContent.trim();
  let ok = true; try { await navigator.clipboard.writeText(text); } catch { ok = false; }
  b.textContent = ok ? 'Copied' : 'Select and copy'; setTimeout(() => { b.textContent = 'Copy'; }, 1600);
});
show('agents');

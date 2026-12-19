// Fystack status card. Facts come from the recorded sandbox run (integrations/fystack-cloud/evidence.json, copied at build);
// "Check on Stellar" re-reads the recorded transactions from testnet. This site never talks to Fystack and holds no Fystack key.
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const isHash = (h) => /^[0-9a-f]{64}$/.test(h ?? '');
const link = (h) => isHash(h) ? `<a href="https://stellar.expert/explorer/testnet/tx/${h}" target="_blank" rel="noopener">${h.slice(0, 8)}… ↗</a>` : '';
let hashes = [];
async function show() {
  const r = await fetch('fystack-evidence.json'); if (!r.ok) throw new Error('no evidence file');
  const e = await r.json(), p = e.payout, done = p.status === 'SUCCESS' && p.onLedger === true && isHash(p.hash);
  const rows = [
    ['Agent buys data over x402', 'on', 'Confirmed', `${e.agentPurchase.amount} to the shop's own account, inside the agent's on-chain limits`, e.agentPurchase.hash],
    ['Shop forwards the sale to its Fystack MPC wallet', 'on', 'Confirmed', 'A normal Stellar payment. Its memo is the hash of the sale', e.forwarded.hash],
    ['Fystack Cloud lists the deposit', e.fystackDeposit?.status === 'confirmed' ? 'on' : 'warn', e.fystackDeposit?.status === 'confirmed' ? 'Confirmed' : 'Not confirmed', 'Read back through the Cloud API and matched by transaction hash', null],
    ['Withdrawal requested through the Cloud API', 'on', 'Created', `${esc(p.amount)}. The API key has the Proposer role: it requests payouts, a person approves them`, null],
    ['Withdrawal completed', done ? 'on' : 'warn', done ? 'Confirmed' : 'Pending', done ? 'Approved by a person and confirmed on Stellar' : 'Not approved or sent when this was recorded, so no completed withdrawal is claimed', done ? p.hash : null]];
  hashes = rows.map((x) => x[4]).filter(isHash);
  $('fy-steps').innerHTML = rows.map(([t, c, l, d, h]) => `<li><b>${t}</b> <span class="pill ${c}">${l}</span><div class="fine">${d}${h ? ` · ${link(h)}` : ''}</div></li>`).join('');
  $('fy-when').textContent = `Recorded ${e.date.slice(0, 10)}`;
  $('fy-check').hidden = false;
}
async function check(b) {
  b.disabled = true; $('fy-live').textContent = 'Reading Stellar testnet…';
  try {
    const got = await Promise.all(hashes.map(async (hash) => (await (await fetch('https://soroban-testnet.stellar.org', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'getTransaction', params: { hash } }) })).json()).result?.status));
    const ok = got.filter((s) => s === 'SUCCESS').length, old = got.filter((s) => s === 'NOT_FOUND').length;
    $('fy-live').textContent = `${ok} of ${hashes.length} transactions read from Stellar just now as successful.${old ? ` ${old} are older than this server's history; use the explorer links.` : ''}`;
  } catch { $('fy-live').textContent = 'Stellar testnet could not be reached. The explorer links still work.'; }
  b.disabled = false;
}
$('fy-check').addEventListener('click', (ev) => check(ev.currentTarget));
show().catch(() => { $('fy-steps').innerHTML = '<li>The recorded run could not be loaded. See the guide below.</li>'; });

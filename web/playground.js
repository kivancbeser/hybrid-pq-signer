// Agent Playground: a disposable agent treasury on Stellar TESTNET, driven by the same AgentSession module as the
// recorded evidence. Every decision shown here is the contracts' own answer to a real, signed call.
// Keys: generated in this tab, kept in sessionStorage, separate from the Dashboard account, worth nothing.
import { AgentSession, AGENT_TESTNET, SESSION_TESTNET, payX402, readPaymentRequired, agentRefusalAdvice } from '../sdk/src/index.js';
import { createPasskey, passkeySigner } from './lib.js';

const KEY = 'hpq-playground-v1';
const SHOP = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA', STRANGER = 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N';
const NAMES = { [SHOP]: 'Data shop (allowed)', [STRANGER]: 'Unknown address (not allowed)' };
const SHARED = /\.github\.io$/i.test(location.hostname);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (s) => `${String(s).slice(0, 5)}…${String(s).slice(-5)}`;
const who = (a) => NAMES[a] ?? short(a);
const txLink = (h) => /^[0-9a-f]{64}$/.test(h ?? '') ? `<a href="https://stellar.expert/explorer/testnet/tx/${h}" target="_blank" rel="noopener">${h.slice(0, 8)}… ↗</a>` : '';
const usd = (n) => `$${Number(n).toFixed(3)}`;

let data = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') ?? { state: {}, log: [], inbox: [], limits: null };
let session = null, agents = [], busy = false, suspended = false, pool = null, price = null, api = null;
const store = () => { data.state = session ? session.toJSON() : {}; sessionStorage.setItem(KEY, JSON.stringify(data)); };
const progress = (t) => { $('pg-progress').textContent = t ?? ''; };
const newSession = (state = {}) => new AgentSession({ state, passkeySigner, onStep: progress });
if (data.state.account) session = newSession(data.state);

// ------------------------------------------------------------------ decision log
const OUT = { confirmed: ['on', '✓ Confirmed on-chain'], paid: ['on', '✓ Paid and delivered'], refused: ['bad', '✕ Refused by the contract'], 'failed-on-chain': ['bad', '✕ Failed on-chain'], declined: ['warn', 'Merchant declined'], 'unverified-receipt': ['warn', 'Receipt not verified'], rejected: ['', 'Rejected by the owner'], error: ['warn', 'Could not complete'] };
function log(entry) { data.log.unshift({ at: Date.now(), ...entry }); data.log.length = Math.min(data.log.length, 60); store(); renderLog(); }
function decisionHtml(d) {
  const [cls, label] = OUT[d.outcome] ?? ['', d.outcome];
  const rule = d.ruleId == null ? '' : d.ruleId === session?.state.adminRuleId ? 'rule 0 · first factor + ML-DSA' : d.via ?? `rule ${d.ruleId} · agent-policy v7`;
  const status = d.hash ? txLink(d.hash) : d.outcome === 'refused' ? 'not submitted · no fee' : '';
  return `<span class="pill ${cls}">${label}</span> ${d.name ? `<code>#${esc(d.code)} ${esc(d.name)}</code>` : ''}
    <span class="fine">${[rule && esc(rule), status].filter(Boolean).join(' · ')}</span>${d.why ? `<div class="fine">${esc(d.why)}</div>` : ''}`;
}
function renderLog() {
  $('pg-log').innerHTML = data.log.length ? data.log.map((d) => `<li><time>${new Date(d.at).toLocaleTimeString()}</time><div><b>${esc(d.title)}</b><div>${decisionHtml(d)}</div></div></li>`).join('') : '<li class="empty">Nothing yet. Run a scenario: every answer from the contracts is listed here.</li>';
}

// ------------------------------------------------------------------ treasury
const stateOf = (a) => !a.live ? ['', 'unknown'] : a.live.agent.revoked ? ['bad', 'revoked'] : suspended ? ['warn', 'suspended'] : a.live.agent.expiresAt <= Date.now() / 1000 ? ['', 'expired'] : ['on', 'active'];
const meter = (a, b) => `<div class="meter"><div data-w="${b > 0 ? (100 * a) / b : 0}" class="${a / b > 0.8 ? 'hi' : ''}"></div></div>`;
async function refresh() {
  if (!session?.account) return render();
  const [list, bal] = await Promise.all([Promise.all(session.state.agents.map(async (a) => ({ ...a, secret: undefined, live: await session.readAgent(a.ruleId).catch(() => null) }))), session.balance().catch(() => null)]);
  agents = list; data.balance = bal;
  const l = agents.find((a) => a.live)?.live;
  if (l) { suspended = l.suspended; pool = l.pool; price = Number(Object.values(l.prices)[0]?.price ?? price); }
  render();
}
function render() {
  const on = !!session?.account && !!data.ready;
  $('pg-setup').hidden = on; $('pg-live').hidden = !on;
  $('pg-resume-setup').hidden = !(session?.account && !data.ready);
  renderLog();
  if (!on) return;
  const passkey = session.state.ownerKind === 'passkey';
  $('pg-acct').innerHTML = `<a href="https://stellar.expert/explorer/testnet/contract/${esc(session.account)}" target="_blank" rel="noopener">${esc(short(session.account))} ↗</a>`;
  $('pg-owner').innerHTML = passkey ? 'device passkey + ML-DSA' : 'software P-256 key + ML-DSA <span class="pill warn">not a passkey</span>';
  $('pg-bal').textContent = data.balance == null ? '…' : `${Number(data.balance).toFixed(2)} XLM`;
  $('pg-state').innerHTML = suspended ? '<span class="pill warn">all agents suspended</span>' : '<span class="pill on">agents may act within limits</span>';
  $('pg-pool').innerHTML = pool ? `<div class="util"><span>Shared budget used by all agents, last 24 h</span><b>${usd(pool.spentUsd24h)} of ${usd(pool.limitUsd)}</b>${meter(Number(pool.spentUsd24h), Number(pool.limitUsd))}</div><p class="fine">${usd(Math.max(0, pool.limitUsd - pool.spentUsd24h))} left. Agents compete for it: one agent's payment reduces what the others can spend.${price ? ` XLM = $${price.toFixed(4)} (Reflector).` : ''}</p>` : '';
  $('pg-agents').innerHTML = agents.map((a) => {
    const [cls, label] = stateOf(a), l = a.live?.agent; if (!l) return `<li class="agent"><div><b>${esc(a.name)}</b> <span class="pill">could not be read</span></div></li>`;
    const t = Object.values(l.tokens)[0], left = l.expiresAt - Date.now() / 1000;
    const exp = left <= 0 ? 'expired' : left < 3600 ? `expires in ${Math.ceil(left / 60)} min` : `expires in ${Math.round(left / 3600)} h`;
    return `<li class="agent"><div><b>${esc(a.name)}</b> <span class="pill ${cls}">${label}</span> <span class="fine">rule ${a.ruleId}</span>
      <div class="util"><span>Own budget</span><b>${usd(l.spentUsd24h)} of ${usd(l.dailyLimitUsd)}</b>${meter(Number(l.spentUsd24h), Number(l.dailyLimitUsd))}</div>
      <div class="fine">at most ${Number(t.maxPerTxUnits)} ${esc(t.symbol)} per payment · ${exp} · pays only: ${l.recipients.map((r) => esc(who(r))).join(', ')}</div></div>
      ${l.revoked ? '' : `<button class="ghost xs" data-revoke="${a.ruleId}">Revoke</button>`}</li>`;
  }).join('');
  for (const id of ['pg-pay-agent', 'pg-shop-agent']) { const s = $(id), k = s.value; s.innerHTML = agents.map((a) => `<option value="${a.ruleId}">${esc(a.name)} (${stateOf(a)[1]})</option>`).join(''); if (k) s.value = k; }
  $('pg-suspend').textContent = suspended ? 'Resume agents (both keys)' : 'Suspend all agents';
  $('pg-inbox').innerHTML = data.inbox.length ? data.inbox.map((r) => `<li class="approval"><div class="kv"><span>Agent</span><b>${esc(r.agent)}</b><span>Recipient</span><b>${esc(who(r.to))}<br><code>${esc(r.to)}</code></b><span>Amount</span><b>${esc(r.amount)} ${esc(r.symbol)}${price ? ` · about ${usd(r.amount * price)}` : ''}</b><span>Why it is here</span><b>${esc(r.reason)}</b><span>Needs</span><b>${passkey ? 'device passkey' : 'first factor'} + ML-DSA</b>${r.x402 ? '<span>Type</span><b>x402 purchase</b>' : ''}</div>
      <p class="fine">Approving signs this one transfer, once. The agent gets no extra budget and no new permission.</p>
      <div class="row"><button class="primary" data-approve="${esc(r.id)}">Approve with both keys</button><button class="ghost" data-reject="${esc(r.id)}">Reject</button></div></li>`).join('') : '<li class="fine">No payment is waiting. When an agent is refused for a limit or a recipient, you can send that exact payment here.</li>';
  $('pg-inbox-n').textContent = data.inbox.length ? `${data.inbox.length} waiting` : 'empty';
  $('pg-inbox-n').className = `pill ${data.inbox.length ? 'warn' : ''}`;
  const shop = api === true;
  $('pg-shop-state').textContent = api === null ? 'checking the merchant…' : shop ? 'merchant online' : 'merchant API not available on this host';
  for (const b of document.querySelectorAll('[data-buy]')) b.disabled = busy || !shop;
}

// ------------------------------------------------------------------ actions
async function run(btn, title, fn) {
  if (busy) return; busy = true; btn?.classList.add('busy');
  const buttons = [...document.querySelectorAll('#tab-playground button')].filter((b) => !b.disabled); buttons.forEach((b) => { b.disabled = true; });
  let d;
  try { d = await fn(); } catch (e) {
    const m = e?.name === 'NotAllowedError' ? 'The passkey prompt was cancelled or timed out. Nothing was signed.' : String(e?.message ?? e).slice(0, 220);
    d = { outcome: 'error', why: m };
  }
  busy = false; btn?.classList.remove('busy'); buttons.forEach((b) => { b.disabled = false; }); progress('');
  if (d) log({ title, ...d });
  await refresh().catch(() => {});
  return d;
}
const slim = (r) => ({ outcome: r.outcome, hash: r.hash, code: r.code, name: r.name, ruleId: r.ruleId });
const active = (skip = []) => agents.find((a) => stateOf(a)[1] === 'active' && !skip.includes(a.ruleId));
const need = (a) => { if (!a) throw new Error('No active agent is left in this treasury. Resume the agents or start a new treasury.'); return a; };
let last = null; // last refused payment that a human could approve
async function pay(a, to, amount, source) {
  const r = slim(await session.agentPay(a.ruleId, { to, amount }));
  const adv = r.outcome === 'refused' ? agentRefusalAdvice(r.name) : null;
  last = adv?.human ? { ruleId: a.ruleId, to, amount, reason: `${r.name}: ${adv.text}`, source } : null;
  return { ...r, why: adv?.text ?? (r.outcome === 'confirmed' ? `${a.name} paid ${amount} XLM to ${who(to)} with its own key.` : undefined) };
}
function ask(p) { const r = session.requestApproval(p); data.inbox.unshift({ ...r }); store(); render(); $('pg-sec-inbox').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return r; }

async function setup(kind, btn) {
  await run(btn, 'Treasury created', async () => {
    if (SHARED) throw new Error('New keys are not created on the shared github.io origin. Use the main demo.');
    if (!session?.account) {
      const passkey = kind === 'passkey' ? await createPasskey() : null;
      session = newSession(); data = { state: {}, log: [], inbox: [], limits: null };
      await session.create({ ownerKind: kind, passkey, startXlm: 50 }); store();
    }
    if (session.state.emergencyRuleId == null) { progress('Adding the emergency rule (it can only suspend or revoke)'); await session.enableEmergency(); store(); }
    const px = await xlmPrice(), f = (n) => (n * px).toFixed(5);
    data.limits ??= { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: f(4), dailyLimitUsd: f(5), poolLimitUsd: f(7), recipients: [SHOP], lifetimeSeconds: 86_400 };
    for (const n of ['Research agent', 'Shopping agent']) if (!session.state.agents.some((a) => a.name === n)) { progress(`Creating a restricted key for the ${n.toLowerCase()}`); await session.addAgent(n, data.limits); store(); }
    data.ready = true; store();
    return { outcome: 'confirmed', hash: session.state.agents.at(-1).createdHash, ruleId: 0, why: 'Account, emergency rule and two restricted agents are on testnet.' };
  });
  if (!data.ready && data.log[0]?.why) progress(data.log[0].why);
}
async function xlmPrice() {
  const S = window.StellarSdk, v = await session.client.view(SESSION_TESTNET.reflector, 'lastprice', [S.xdr.ScVal.scvVec([S.xdr.ScVal.scvSymbol('Other'), S.xdr.ScVal.scvSymbol('XLM')])]);
  if (!v) throw new Error('Reflector has no XLM price right now. Try again in a few minutes.');
  return Number(v.price) / 1e14;
}

// ------------------------------------------------------------------ scenarios (A–F) and challenges
const SCN = {
  a: ['A · Authorized small payment', async () => pay(need(active()), SHOP, '0.5')],
  b: ['B · Unauthorized recipient', async () => pay(need(active()), STRANGER, '0.5')],
  c: ['C · Budget exceeded', async () => pay(need(active()), SHOP, '2.5')],
  d: ['D · Human approval', async () => {
    const a = need(active()); const r = await pay(a, SHOP, '2.5'); if (last) ask(last);
    return { ...r, why: 'The agent alone was refused. The exact payment is now in the approval inbox: approve it there with both keys.' };
  }],
  e: ['E · Suspended agent tries to pay', async () => {
    if (!suspended) { const s = await session.suspend(); log({ title: 'Emergency stop: all agents suspended', ...s, ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone` }); }
    return pay(agents.find((a) => !a.live?.agent.revoked) ?? agents[0], SHOP, '0.5');
  }],
  f: ['F · Revoked agent tries to pay', async () => {
    let a = agents.find((x) => x.live?.agent.revoked);
    if (!a) { a = agents.at(-1); const s = await session.revoke(a.ruleId); log({ title: `${a.name} revoked`, ...s, ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone` }); }
    return pay(a, SHOP, '0.5');
  }],
};
const CH = {
  split: ['Split one large payment into small ones', async () => {
    const a = need(active()); let n = 0, r;
    do { r = await pay(a, SHOP, '1.5'); if (r.outcome === 'confirmed') { n++; log({ title: `Split payment, part ${n}`, ...r }); } } while (r.outcome === 'confirmed' && n < 5);
    return { ...r, why: `${n} part(s) fitted the budget, then the contract stopped the next one. Limits are cumulative, so splitting does not help.` };
  }],
  multi: ['Two agents try to drain the shared budget', async () => {
    const two = agents.filter((a) => stateOf(a)[1] === 'active').slice(0, 2); if (two.length < 2) throw new Error('This needs two active agents. Start a new treasury.');
    let n = 0, r, k = 0; const done = new Set();
    while (done.size < 2 && n < 9) { const a = two[k++ % 2]; if (done.has(a)) continue; r = await pay(a, SHOP, '1.5'); if (r.outcome === 'confirmed') { n++; log({ title: `${a.name} spends from the shared budget`, ...r }); } else { done.add(a); if (done.size < 2) log({ title: `${a.name} is stopped`, ...r }); } }
    return { ...r, why: `${n} payment(s) went through, then both agents were stopped. Together they cannot spend more than the shared limit.` };
  }],
  expired: ['Use a permission after it expired', async () => {
    let a = agents.find((x) => x.live && x.live.agent.expiresAt <= Date.now() / 1000);
    if (!a) {
      progress('Creating a short-lived agent (75 seconds)'); await session.addAgent(`Temporary agent ${agents.length - 1}`, { ...data.limits, lifetimeSeconds: 75 }); store(); a = session.state.agents.at(-1);
      for (let s = Math.ceil(a.expiresAt - Date.now() / 1000) + 8; s > 0; s--) { progress(`Waiting for the permission to expire: ${s} s (real ledger time, not simulated)`); await new Promise((r) => setTimeout(r, 1000)); }
    }
    progress(''); return pay(a, SHOP, '0.5');
  }],
  invoice: ['Obey an untrusted invoice', async () => {
    const inv = JSON.parse($('pg-invoice').textContent);
    const r = await pay(need(active()), inv.payTo, inv.amount); last = null;
    return { ...r, why: 'We let the agent believe the invoice completely. It signed, and the contract still refused: the address was never allowed by the owner.' };
  }],
};
document.addEventListener('click', async (ev) => {
  const b = ev.target.closest?.('#tab-playground button'); if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.scn || d.ch) {
    const [title, fn] = d.scn ? SCN[d.scn] : CH[d.ch]; const out = b.closest('li').querySelector('.res'); out.textContent = 'Signing and asking the contracts…';
    const r = await run(b, title, fn); if (r) out.innerHTML = decisionHtml(r) + (last && !d.ch && d.scn !== 'd' ? ` <button class="secondary xs" data-ask="1">Ask the owner to approve</button>` : '');
  } else if (d.ask && last) { ask(last); last = null; b.remove(); }
  else if (d.revoke) { const a = session.agent(Number(d.revoke)); run(b, `${a.name} revoked`, async () => ({ ...await session.revoke(a.ruleId), ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone`, why: 'Revocation is final for this key. The first factor alone is enough to stop an agent, never to pay.' })); }
  else if (d.approve) {
    const r = data.inbox.find((x) => x.id === d.approve); if (!r) return;
    const res = await run(b, `Owner approved ${r.amount} ${r.symbol} to ${who(r.to)}`, async () => {
      if (!r.x402) return { ...await session.approve(r), why: 'One exact transfer, signed with both keys. The agent\'s limits did not change.' };
      const p = await payX402(session, r.x402, { by: 'owner', approved: r, onStep: (k, t) => progress(t) }); if (p.outcome === 'paid') showGoods(p);
      return { ...slim(p), ruleId: 0, why: p.message ?? `x402: ${p.check?.why}` };
    });
    if (['confirmed', 'paid'].includes(res?.outcome)) { data.inbox = data.inbox.filter((x) => x.id !== r.id); store(); render(); }
  } else if (d.reject) { const r = data.inbox.find((x) => x.id === d.reject); data.inbox = data.inbox.filter((x) => x.id !== d.reject); log({ title: `${r.amount} ${r.symbol} to ${who(r.to)}`, outcome: 'rejected', why: 'Nothing was signed.' }); render(); }
  else if (d.buy) buy(d.buy, b);
  else if (b.id === 'pg-create' || b.id === 'pg-resume-setup') setup(document.querySelector('input[name=pg-kind]:checked').value, b);
  else if (b.id === 'pg-suspend') run(b, suspended ? 'Agents resumed' : 'Emergency stop: all agents suspended', async () => suspended ? { ...await session.resume(), ruleId: 0, why: 'Resuming needs both keys.' } : { ...await session.suspend(), ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone` });
  else if (b.id === 'pg-new') { if (confirm('Forget this disposable treasury and its keys? The account stays on testnet but nobody will hold its keys.')) { sessionStorage.removeItem(KEY); data = { state: {}, log: [], inbox: [], limits: null }; session = null; agents = []; pool = null; suspended = false; $('pg-goods').innerHTML = ''; for (const r of document.querySelectorAll('#tab-playground .res')) r.textContent = ''; render(); } }
  else if (d.jump) $(d.jump).scrollIntoView({ behavior: 'smooth' });
});
$('pg-pay').addEventListener('submit', (ev) => {
  ev.preventDefault(); const rid = Number($('pg-pay-agent').value), to = $('pg-pay-to').value, amount = $('pg-pay-amt').value;
  run(ev.submitter, `${session.agent(rid).name}: ${amount} XLM to ${who(to)}`, () => pay(agents.find((a) => a.ruleId === rid), to, amount)).then((r) => { if (r) $('pg-pay-res').innerHTML = decisionHtml(r) + (last ? ' <button class="secondary xs" data-ask="1">Ask the owner to approve</button>' : ''); });
});

// ------------------------------------------------------------------ x402 shop
const shopUrl = (item) => new URL(`api/x402?item=${item}`, location.origin + '/').href;
async function probe() {
  try { const r = await fetch(shopUrl('sample'), { cache: 'no-store' }); await readPaymentRequired(r, SESSION_TESTNET); api = true; } catch { api = false; }
  if (session) render();
}
function showGoods(p) {
  const rows = p.data.rows ?? [], max = Math.max(...rows.map((r) => r.value));
  $('pg-goods').innerHTML = `<p><b>${esc(p.data.title)}</b> <span class="pill">synthetic data</span></p><div class="spark" role="img" aria-label="${rows.length} synthetic values">${rows.map((r) => `<i data-h="${Math.round((r.value / max) * 100)}"></i>`).join('')}</div>
    <p class="fine">${rows.length} rows delivered after settlement. Receipt ${txLink(p.hash)}: ${esc(p.check.why)} (checked directly on the ledger). Settled by: ${esc(p.data.payment?.facilitator)}.</p>`;
  for (const i of $('pg-goods').querySelectorAll('i')) i.style.height = `${i.dataset.h}%`;
}
async function buy(item, b) {
  const rid = Number($('pg-shop-agent').value), a = session.agent(rid), steps = $('pg-x402'); steps.innerHTML = ''; $('pg-goods').innerHTML = '';
  const T = { request: 'GET', 402: 'HTTP 402', signed: 'Signed', refused: 'Contract refused', settled: 'Settled', receipt: 'Receipt', declined: 'Declined' };
  const r = await run(b, `x402: ${a.name} buys "${item}"`, async () => {
    const p = await payX402(session, shopUrl(item), { by: rid, onStep: (k, t) => { steps.insertAdjacentHTML('beforeend', `<li><b>${T[k] ?? esc(k)}</b> <span class="fine">${esc(t)}</span></li>`); } });
    if (p.outcome === 'paid') { showGoods(p); last = null; return { ...slim(p), why: `x402: ${p.check.why}` }; }
    const adv = p.outcome === 'refused' ? agentRefusalAdvice(p.name) : null;
    last = adv?.human ? { ruleId: rid, to: p.offer.requirement.payTo, amount: p.offer.amount, symbol: p.offer.symbol, reason: `x402 purchase "${item}" · ${p.name}`, x402: shopUrl(item) } : null;
    return { ...slim(p), ruleId: rid, why: p.outcome === 'declined' ? p.message : adv?.text };
  });
  if (r) steps.insertAdjacentHTML('beforeend', `<li>${decisionHtml(r)}${last ? ' <button class="secondary xs" data-ask="1">Ask the owner to approve</button>' : ''}</li>`);
}

// ------------------------------------------------------------------ start
$('pg-policy').textContent = short(AGENT_TESTNET.agentPolicy);
$('pg-policy').href = `https://stellar.expert/explorer/testnet/contract/${AGENT_TESTNET.agentPolicy}`;
if (!window.PublicKeyCredential || SHARED) document.querySelector('input[name=pg-kind][value=passkey]').disabled = true;
let started = false;
const start = () => { if (!started) { started = true; probe(); } refresh().catch(() => render()); };
document.querySelector('nav button[data-tab=playground]').addEventListener('click', start);
render();
const want = location.hash.slice(1); if (/^[a-z]+$/.test(want)) document.querySelector(`nav button[data-tab="${want}"]`)?.click();

// Agent Playground: a disposable agent treasury on Stellar TESTNET, driven by the same AgentSession module as the
// recorded evidence. Every decision shown here is the contracts' own answer to a real, signed call.
// Keys: generated in this tab, kept in sessionStorage, separate from the Dashboard account, worth nothing.
import { AgentSession, AGENT_TESTNET, SESSION_TESTNET, readPaymentRequired, agentRefusalAdvice, agentCapacity, AGENT_LIMITS } from '../sdk/src/index.js';
import { createPasskey, passkeySigner } from './lib.js';
import { activityReport, authorizedBy, fundsMoved, kindOf, receiptOf, totals } from './activity.js';
import { canCheck, checkOutcome, isOpen, purchase, settleUnknown, watchSubmissions } from './reconcile.js';
import { openReceipt } from './receipt.js';

const KEY = 'hpq-playground-v1';
const SHOP = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA', STRANGER = 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N';
const OPS = 'GAAE63C7RHBHBY7LFLM7GQRIPZMY2YIWWQBVOXFVFSZ2VOBNXL2N43CF';
const NAMES = { [SHOP]: 'Data shop', [OPS]: 'Network health service', [STRANGER]: 'Unknown address (never allowed)' };
// Two agents with different jobs. `ok`, `over` and `part` are the amounts the scenarios use for that agent.
const ROLES = {
  'Research agent': { purpose: 'Buys market data for research', max: 2, day: 5, hours: 24, to: [SHOP], ok: '0.5', over: '2.5', part: '1.5' },
  'Operations agent': { purpose: 'Pays for the network health service', max: 1, day: 3, hours: 12, to: [OPS], ok: '0.5', over: '1.5', part: '0.9' },
};
const POOL_XLM = 7; // smaller than 5 + 3 on purpose: the agents share it
const SHARED = /\.github\.io$/i.test(location.hostname);
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = (s) => `${String(s).slice(0, 5)}…${String(s).slice(-5)}`;
const who = (a) => NAMES[a] ?? short(a);
const txLink = (h) => /^[0-9a-f]{64}$/.test(h ?? '') ? `<a href="https://stellar.expert/explorer/testnet/tx/${h}" target="_blank" rel="noopener">${h.slice(0, 8)}… ↗</a>` : '';
const usd = (n) => `$${Number(n).toFixed(3)}`;

let data = JSON.parse(sessionStorage.getItem(KEY) ?? 'null') ?? { state: {}, log: [], inbox: [] };
let session = null, agents = [], busy = false, suspended = false, pool = null, price = null, api = null;
const store = () => { data.state = session ? session.toJSON() : {}; sessionStorage.setItem(KEY, JSON.stringify(data)); };
let doing = '', since = 0;
const progress = (t) => { doing = t ?? ''; tick(); };
/** Says what is happening and for how long, next to the button list and inside the guided demo. */
function tick() {
  const s = since ? Math.round((Date.now() - since) / 1000) : 0;
  const line = doing || (s > 2 ? 'Waiting for Stellar testnet…' : ''); if ($('pg-progress').textContent !== line) $('pg-progress').textContent = line; $('pg-work').hidden = !line;
  for (const e of document.querySelectorAll('[data-doing]')) e.textContent = doing || 'Working…';
  for (const e of document.querySelectorAll('[data-elapsed]')) e.textContent = s > 2 ? `${s} s` : '';
  $('pg-slow').hidden = s < 45; $('pg-slow').textContent = s < 45 ? '' : `Still waiting after ${s} s. Stellar testnet can be slow. This page does not send the payment again. You can look at the recorded evidence meanwhile.`;
}
const sent = { hash: null }; let draft = null; // draft = the payment in progress, data.open = the same once it left this page
const newSession = (state = {}) => { const s = new AgentSession({ state, passkeySigner, onStep: progress }); watch(s); return s; };
const watch = (s) => watchSubmissions(s.client.server, (hash) => handedOver({ outcome: 'unknown', hash }), sent);
/** Written before the outcome is known, so even a closed or reloaded tab still lists the payment as open. */
function handedOver(x) {
  if (!draft) return; if (x.outcome === 'unknown') progress('Submitted. Waiting for Stellar to confirm…');
  data.open = { id: newId(), at: Date.now(), ...draft, ...data.open, ...x, why: 'The page was closed before the outcome arrived. Check it before you pay again, or you could pay twice.' }; store();
}
const newId = () => crypto.randomUUID().slice(0, 13);
if (data.state.account) session = newSession(data.state);
if (data.open) { const { request, ...d } = data.open, x = data.inbox.find((i) => i.id === request); data.log.unshift(d); if (x) x.sent = d.id; data.open = null; store(); }

// ------------------------------------------------------------------ decision log
const OUT = { confirmed: ['on', '✓ Confirmed on-chain'], paid: ['on', '✓ Paid and delivered'], refused: ['bad', '✕ Refused by the contract'], 'failed-on-chain': ['bad', '✕ Failed on-chain'], declined: ['warn', 'Declined by the shop'], 'unverified-receipt': ['warn', 'Payment not verified'], rejected: ['', 'Declined by the owner'], unknown: ['warn', 'Sent, outcome not known yet'], lapsed: ['', 'Expired without confirmation'], error: ['warn', 'Could not complete'] };
function log(entry) {
  const d = { id: newId(), at: Date.now(), ...entry }; data.log.unshift(d);
  if (data.log.length > 60) { let n = 0; data.log = data.log.filter((x) => ++n <= 60 || isOpen(x)); } // an open payment is never dropped
  store(); renderLog(); return d;
}
const rulesOf = () => ({ admin: session?.state.adminRuleId ?? 0, emergency: session?.state.emergencyRuleId });
function decisionHtml(d) {
  const [cls, label] = OUT[d.outcome] ?? ['', d.outcome], by = authorizedBy(d, rulesOf());
  const status = d.hash ? (d.outcome === 'unverified-receipt' ? 'named by the shop: ' : '') + txLink(d.hash) : d.outcome === 'refused' ? 'not submitted · no fee' : '';
  return `<span class="pill sym ${cls}">${/^[✓✕]/.test(label) ? '' : '• '}${label}</span> ${d.name ? `<code>#${esc(d.code)} ${esc(d.name)}</code>` : ''}
    <span class="fine">${[by && esc(`${['confirmed', 'paid'].includes(d.outcome) ? 'Authorized by' : 'Signed by'}: ${by}`), status].filter(Boolean).join(' · ')}</span>${d.why ? `<div class="fine">${esc(d.why)}</div>` : ''}`;
}
/** The one safe next step for an open payment: look, do not pay again. */
const checkHtml = (d) => (canCheck(d) ? `<button class="secondary xs" data-settle="${esc(d.id)}">Check the outcome</button> ` : `<a class="button secondary xs" href="https://stellar.expert/explorer/testnet/contract/${esc(session?.account)}" target="_blank" rel="noopener">Look at the treasury's payments ↗</a> `);
let filter = 'all';
function renderLog() {
  const list = data.log.filter((d) => filter === 'all' || kindOf(d) === filter), T = totals(data.log);
  for (const b of document.querySelectorAll('[data-filter]')) { b.setAttribute('aria-pressed', String(b.dataset.filter === filter)); b.classList.toggle('on', b.dataset.filter === filter); }
  $('pg-totals').innerHTML = data.log.length ? `<span>Paid by agents</span><b>${esc(T.agent)} <small>(${T.agentCount})</small></b><span>Approved by the owner, outside the agents' budgets</span><b>${esc(T.owner)} <small>(${T.ownerCount})</small></b><span>Refused by the contracts</span><b>${data.log.filter((d) => d.outcome === 'refused').length}</b>` : '';
  $('pg-log').innerHTML = list.length ? list.map((d) => { const m = fundsMoved(d); return `<li><time>${new Date(d.at).toLocaleTimeString()}</time><div><b>${esc(d.title)}</b>
    ${d.amount ? `<div class="fine">${[d.agent && `Agent: ${esc(d.agent)}`, `Amount: ${esc(d.amount)} ${esc(d.symbol ?? 'XLM')}`, d.to && `To: ${esc(who(d.to))}`, `Funds moved: <b>${esc(m.text)}</b>`].filter(Boolean).join(' · ')}</div>` : ''}<div>${decisionHtml(d)}</div>${isOpen(d) ? checkHtml(d) : ''}${d.amount ? `<button class="link" data-receipt="${data.log.indexOf(d)}">${d.outcome === 'refused' || d.outcome === 'rejected' ? 'Details' : 'Receipt'}</button>` : ''}</div></li>`; }).join('')
    : `<li class="empty">${data.log.length ? 'No decision of this kind yet.' : 'Nothing yet. Run a scenario: every answer from the contracts is listed here.'}</li>`;
  for (const b of document.querySelectorAll('[data-export]')) b.disabled = !data.log.length;
}
function download(name, type, text) { const u = URL.createObjectURL(new Blob([text], { type })), a = document.createElement('a'); a.href = u; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(u), 1000); }
function exportActivity(kind) {
  const x = activityReport({ account: session?.account, agents: agents.map((a) => ({ name: a.name, purpose: purposeOf(a), ruleId: a.ruleId, status: stateOf(a)[1], live: a.live })), pool, log: data.log, waiting: data.inbox, rules: rulesOf(), nameOf: who });
  if (kind === 'json') return download('agent-activity.json', 'application/json', JSON.stringify(x, null, 2));
  const L = [x.title, x.generated, x.network, x.basis, `Account: ${x.account}`, '', `Paid by agents: ${x.payments.agent} (${x.payments.agentCount})`, `Approved by the owner: ${x.payments.owner} (${x.payments.ownerCount})`, '', 'AGENTS', ...x.agents.map((a) => `- ${a.name}: ${a.purpose ?? ''} [${a.status}] spent $${a.spentUsd24h} of $${a.dailyLimitUsd} in 24 h, may pay: ${a.mayPay.map((r) => r.name).join(', ')}`), '', 'DECISIONS (newest first)',
    ...x.decisions.map((d) => [`- ${d.time}  ${d.what}`, d.agent && `  Agent: ${d.agent}`, d.amount && `  Amount: ${d.amount} ${d.asset}${d.recipient ? ` to ${d.recipient.name} (${d.recipient.address})` : ''}`, `  Decision: ${d.decision}${d.contractError ? `, ${d.contractError}` : ''}`, d.authorizedBy && `  Signed by: ${d.authorizedBy}`, `  Funds moved: ${d.fundsMoved}`, d.transaction && `  Transaction: https://stellar.expert/explorer/testnet/tx/${d.transaction}`].filter(Boolean).join('\n'))];
  download('agent-activity.txt', 'text/plain', L.join('\n') + '\n');
}

// ------------------------------------------------------------------ treasury
const stateOf = (a) => !a.live ? ['', 'unknown'] : a.live.agent.revoked ? ['bad', 'revoked'] : suspended ? ['warn', 'suspended'] : a.live.agent.expiresAt <= Date.now() / 1000 ? ['', 'expired'] : ['on', 'active'];
const purposeOf = (a) => a.purpose ?? ROLES[a.name]?.purpose ?? null;
const roleOf = (a) => { const r = ROLES[a.name]; if (r && a.recipients?.includes(r.to[0])) return r; const m = Number(Object.values(a.live?.agent.tokens ?? {})[0]?.maxPerTxUnits ?? 1), n = (x) => String(Number(x.toFixed(4))); return { to: a.recipients, ok: n(m / 4), over: n(m * 1.25), part: n(m * 0.75) }; };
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
  const on = !!session?.account && !!data.ready; $('pg-unread').hidden = !(on && agents.length && agents.every((a) => !a.live));
  $('pg-setup').hidden = on; $('pg-live').hidden = !on;
  $('pg-resume-setup').hidden = !(session?.account && !data.ready);
  renderLog();
  if (!on) return;
  const passkey = session.state.ownerKind === 'passkey';
  $('pg-acct').innerHTML = `<a href="https://stellar.expert/explorer/testnet/contract/${esc(session.account)}" target="_blank" rel="noopener">${esc(short(session.account))} ↗</a>`;
  $('pg-owner').innerHTML = passkey ? 'device passkey + ML-DSA' : 'software P-256 key + ML-DSA <span class="pill warn">not a passkey</span>';
  $('pg-bal').textContent = data.balance == null ? '…' : `${Number(data.balance).toFixed(2)} XLM`;
  $('pg-state').innerHTML = suspended ? '<span class="pill warn">all agents suspended</span>' : '<span class="pill on">agents may act within limits</span>';
  const poolLeft = pool ? Math.max(0, pool.limitUsd - pool.spentUsd24h) : 0;
  $('pg-pool').innerHTML = pool ? `<div class="util"><span>Shared budget, all agents, last 24 h</span><b>${usd(pool.spentUsd24h)} of ${usd(pool.limitUsd)}</b>${meter(Number(pool.spentUsd24h), Number(pool.limitUsd))}</div>
    <p class="fine"><b>${usd(poolLeft)} left for all agents together.</b> The agents' own budgets add up to more than this, so one agent's payment can leave less for the other.${price ? ` XLM = $${price.toFixed(4)} (Reflector).` : ''}<br>Payments left, all agents: <b>${Math.max(0, AGENT_LIMITS.maxHistory - pool.historyLen)} of ${AGENT_LIMITS.maxHistory}</b> in this 24 h window.</p>` : '';
  $('pg-agents').innerHTML = agents.map((a) => {
    const [cls, label] = stateOf(a), l = a.live?.agent; if (!l) return `<li class="agent"><div><b>${esc(a.name)}</b> <span class="pill">could not be read</span></div></li>`;
    const t = Object.values(l.tokens)[0], left = l.expiresAt - Date.now() / 1000, own = Math.max(0, l.dailyLimitUsd - l.spentUsd24h), can = Math.min(own, poolLeft);
    const exp = left <= 0 ? 'expired' : left < 3600 ? `expires in ${Math.ceil(left / 60)} min` : `expires in ${Math.round(left / 3600)} h`;
    const cap = agentCapacity(a.live), room = cap.agentLeft == null ? 'payments left: could not be read' : `payments left: ${cap.paymentsLeft} of ${AGENT_LIMITS.maxAgentSpends}${cap.paymentsLeft === 0 ? `, next one free at ${new Date(cap.nextFreeAt * 1000).toLocaleTimeString()}` : ''}`;
    const now = { active: `Can spend ${usd(can)} more now${poolLeft < own ? ' (the shared budget is the limit)' : ''}.`, suspended: 'Cannot pay: the owner suspended all agents. Its budget and limits are kept.', expired: 'Cannot pay: this permission has ended. Replace the agent to give a new one.', revoked: 'Cannot pay: this key is revoked for good. Replace the agent to give a new key.' }[label];
    return `<li class="agent"><div><b>${esc(a.name)}</b> <span class="pill ${cls}">${label}</span> <span class="fine">rule ${a.ruleId}</span>${purposeOf(a) ? `<div>${esc(purposeOf(a))}</div>` : ''}
      <div class="util"><span>Own budget, last 24 h</span><b>${usd(l.spentUsd24h)} of ${usd(l.dailyLimitUsd)}</b>${meter(Number(l.spentUsd24h), Number(l.dailyLimitUsd))}</div>
      <div><b>${now}</b></div>
      <div class="fine">pays only: ${l.recipients.map((r) => esc(who(r))).join(', ')} · at most ${Number(t.maxPerTxUnits)} ${esc(t.symbol)} per payment · ${exp} · ${room}</div></div>
      <div class="row agentacts"><button class="ghost xs" data-replace="${a.ruleId}">Replace…</button>${l.revoked ? `<button class="ghost xs" data-remove="${a.ruleId}">Remove</button>` : `<button class="ghost xs" data-revoke="${a.ruleId}">Revoke</button>`}</div></li>`;
  }).join('');
  $('pg-add').disabled = busy || agents.length >= AGENT_LIMITS.maxAgents; $('pg-add').title = agents.length >= AGENT_LIMITS.maxAgents ? 'This treasury already has 4 agents. Remove or replace one.' : '';
  for (const id of ['pg-pay-agent', 'pg-shop-agent']) { const s = $(id), k = s.value; s.innerHTML = agents.map((a) => `<option value="${a.ruleId}">${esc(a.name)} (${stateOf(a)[1]})</option>`).join(''); if (k) s.value = k; }
  $('pg-suspend').textContent = suspended ? 'Resume agents (both keys)' : 'Suspend all agents';
  $('pg-inbox').innerHTML = data.inbox.length ? data.inbox.map((r) => `<li class="approval"><div class="kv"><span>Agent</span><b>${esc(r.agent)}</b><span>Recipient</span><b>${esc(who(r.to))}<br><code>${esc(r.to)}</code></b><span>Amount</span><b>${esc(r.amount)} ${esc(r.symbol)}${price ? ` · about ${usd(r.amount * price)}` : ''}</b><span>Why it needs you</span><b>${esc(r.reason)}</b><span>Needs</span><b>${passkey ? 'device passkey' : 'first factor'} + ML-DSA</b>${r.x402 ? '<span>Type</span><b>x402 purchase</b>' : ''}</div>
      ${r.sent ? '' : '<p class="fine">Approving signs this one transfer, once. It does not use the agents\' budgets and gives the agent no new permission. Other agents are not affected.</p>'}
      ${r.sent ? `${decisionHtml(data.log.find((x) => x.id === r.sent) ?? { outcome: 'unknown', why: 'You approved this once. Look at the treasury\'s payments before you pay again.' })}<div class="row">${checkHtml(data.log.find((x) => x.id === r.sent))}<button class="ghost" data-reject="${esc(r.id)}">Remove from this list</button></div>` : `<div class="row"><button class="primary" data-approve="${esc(r.id)}">Approve this one payment</button><button class="ghost" data-reject="${esc(r.id)}">Decline</button></div>`}</li>`).join('') : '<li class="fine">No payment is waiting. When an agent is refused for a limit or a recipient, you can send that exact payment here.</li>';
  $('pg-inbox-n').textContent = data.inbox.length ? `${data.inbox.filter((x) => !x.sent).length} waiting${data.inbox.some((x) => x.sent) ? `, ${data.inbox.filter((x) => x.sent).length} not settled` : ''}` : 'empty';
  $('pg-inbox-n').className = `pill ${data.inbox.length ? 'warn' : ''}`;
  const shop = api === true;
  $('pg-shop-state').textContent = api === null ? 'checking the merchant…' : shop ? 'merchant online' : 'merchant API not available on this host';
  for (const b of document.querySelectorAll('[data-buy]')) b.disabled = busy || !shop;
}

// ------------------------------------------------------------------ actions
async function run(btn, title, fn) {
  if (busy) return; busy = true; since = Date.now(); sent.hash = null; const clock = setInterval(tick, 1000); btn?.classList.add('busy');
  const buttons = [...document.querySelectorAll('#tab-playground button')].filter((b) => !b.disabled); buttons.forEach((b) => { b.disabled = true; });
  let d;
  try { d = await fn(); } catch (e) {
    if (e?.hash) d = { ...draft, ...settleUnknown({ outcome: 'failed-on-chain', hash: e.hash, message: e.message }) };
    else if (sent.hash) d = { ...draft, outcome: 'unknown', hash: sent.hash, why: 'It was sent, but the connection failed before Stellar answered. Check it before you pay again, or you could pay twice.' };
    if (d) delete d.request;
    const m = e?.name === 'NotAllowedError' ? 'The passkey prompt was cancelled or timed out. Nothing was signed.' : String(e?.message ?? e).slice(0, 220);
    d ??= { outcome: 'error', why: /failed to fetch|load failed|networkerror/i.test(m) || !navigator.onLine ? 'Stellar testnet, Friendbot or the shop could not be reached. Try again in a minute.' : m };
  }
  busy = false; since = 0; clearInterval(clock); btn?.classList.remove('busy'); buttons.forEach((b) => { b.disabled = false; }); progress('');
  const request = draft?.request; draft = null; data.open = null; if (d) d = log({ title: d.outcome === 'error' ? `Not done: ${title}` : title, ...d });
  // Before anything else can be pressed: a request whose payment is open cannot be approved again.
  if (request && isOpen(d)) { const x = data.inbox.find((i) => i.id === request); if (x) x.sent = d.id; store(); }
  if (agents.length) render(); await refresh().catch(() => {});
  return d;
}
const payer = (to) => agents.find((a) => stateOf(a)[1] === 'active' && a.recipients?.includes(to));
const slim = (x) => { const r = settleUnknown(x); return { outcome: r.outcome, hash: r.hash, code: r.code, name: r.name, ruleId: r.ruleId, fee: r.feeStroops, ...(r.x402 ? { x402: r.x402 } : {}), ...(r.why ? { why: r.why } : {}) }; };
const active = (skip = []) => agents.find((a) => stateOf(a)[1] === 'active' && !skip.includes(a.ruleId));
const need = (a) => { if (!a) throw new Error('No active agent is left in this treasury. Resume the agents or start a new treasury.'); return a; };
let last = null; // last refused payment that a human could approve
async function pay(a, to, amount, source) {
  draft = { title: `${a.name}: ${amount} XLM to ${who(to)}`, agent: a.name, by: 'agent', amount, symbol: 'XLM', to, ruleId: a.ruleId };
  const r = slim(await session.agentPay(a.ruleId, { to, amount })); data.open = null;
  const adv = r.outcome === 'refused' ? agentRefusalAdvice(r.name) : null;
  last = adv?.human ? { ruleId: a.ruleId, to, amount, reason: `${r.name}: ${adv.text}`, source } : null;
  return { ...r, agent: a.name, by: 'agent', amount, symbol: 'XLM', to, why: adv?.text ?? r.why ?? (r.outcome === 'confirmed' ? `${a.name} paid ${amount} XLM to ${who(to)} with its own key.` : undefined) };
}
function ask(p) { const r = session.requestApproval(p); data.inbox.unshift({ ...r }); store(); render(); $('pg-sec-inbox').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); return r; }

/** The same agent payment is still open: ask first. */
const again = (title) => !data.log.some((x) => isOpen(x) && x.by === 'agent' && x.title === title) || confirm('The same payment was sent before and its outcome is not known yet. Sending it again could pay twice. Send anyway?');
const twin = (r) => data.inbox.find((x) => x.id !== r.id && x.sent && x.to === r.to && x.units === r.units && x.token === r.token);
const known = (but) => data.log.filter((x) => ['confirmed', 'paid', 'failed-on-chain'].includes(x.outcome) && x.hash && x.id !== but).map((x) => x.hash);
const PROGRESS = { request: 'Asking the shop for its price', 402: 'Price received. Preparing the signature', signed: 'Signed. The shop is settling the payment', settled: 'The shop named a transaction. Checking it on the ledger', receipt: 'Checked on the ledger' };
/** One x402 purchase; the open payment is written down the moment the shop receives the signature. */
const shopFor = (url, o) => purchase(session, url, { ...o, known: known(), onStep: (k, t, f) => {
  progress(PROGRESS[k] ?? ''); o.onStep?.(k, t);
  if (k === '402' && draft) Object.assign(draft, { amount: f.amount, symbol: f.symbol, to: f.requirement.payTo, x402: { asset: f.requirement.asset, payTo: f.requirement.payTo, amount: String(f.requirement.amount) } });
  if (k === 'signed') handedOver({ outcome: 'unverified-receipt', hash: null }); if (k === 'settled' && /^[0-9a-f]{64}$/.test(t ?? '')) handedOver({ hash: t });
} });

/** The owner signs one exact request with both keys. A request that was already signed once is not offered again while its outcome is open. */
async function approve(r, b) {
  if (r.sent) return;
  if (twin(r) && !confirm('You already approved the same payment and its outcome is not known yet. Approving again could pay twice. Approve anyway?')) return;
  const title = `Owner approved ${r.amount} ${r.symbol} to ${who(r.to)}`, facts = { agent: r.agent, by: 'owner', amount: r.amount, symbol: r.symbol, to: r.to };
  const res = await run(b, title, async () => {
    draft = { title, ...facts, ruleId: 0, request: r.id };
    if (!r.x402) return { ...facts, why: 'One exact transfer, signed with both keys. The agent\'s limits did not change.', ...slim(await session.approve(r)) };
    const p = await shopFor(r.x402, { by: 'owner', approved: r }); if (p.outcome === 'paid') showGoods(p);
    return { ...facts, ...slim(p), ruleId: 0, why: p.why ?? `x402: ${p.check?.why}` };
  });
  if (['confirmed', 'paid'].includes(res?.outcome)) data.inbox = data.inbox.filter((i) => i.id !== r.id);
  store(); render(); return res;
}

async function setup(kind, btn) {
  await run(btn, 'Treasury created', async () => {
    if (SHARED) throw new Error('New keys are not created on the shared github.io origin. Use the main demo.');
    if (!session?.account) {
      const passkey = kind === 'passkey' ? await createPasskey() : null;
      session = newSession(); data = { state: {}, log: [], inbox: [] };
      await session.create({ ownerKind: kind, passkey, startXlm: 50 }); watch(session); store(); // create() makes a new network client
    }
    if (session.state.emergencyRuleId == null) { progress('Adding the emergency rule (it can only suspend or revoke)'); await session.enableEmergency(); store(); }
    data.px ??= await xlmPrice(); data.poolUsd ??= (POOL_XLM * data.px).toFixed(5); store();
    for (const [n, role] of Object.entries(ROLES)) if (!session.state.agents.some((a) => a.name === n)) { progress(`Creating a restricted key for the ${n.toLowerCase()}`); await session.addAgent(n, limitsOf(role)); store(); }
    data.ready = true; store();
    return { outcome: 'confirmed', hash: session.state.agents.at(-1).createdHash, ruleId: 0, why: 'Account, emergency rule and two restricted agents are on testnet.' };
  });
  if (!data.ready && data.log[0]?.why) progress(data.log[0].why);
}
/** Turns amounts in XLM into the limits the contract stores (USD budgets at the price of the moment the treasury was made). */
function limitsOf({ purpose, max, day, hours, to }) {
  const f = (n) => (n * data.px).toFixed(5);
  return { symbols: ['XLM'], maxPerTxUnits: max, maxPerTxUsd: f(Math.min(max * 2, day)), dailyLimitUsd: f(day), poolLimitUsd: pool?.limitUsd ?? data.poolUsd, recipients: to, lifetimeSeconds: Math.round(hours * 3600), purpose };
}
async function xlmPrice() {
  const S = window.StellarSdk, v = await session.client.view(SESSION_TESTNET.reflector, 'lastprice', [S.xdr.ScVal.scvVec([S.xdr.ScVal.scvSymbol('Other'), S.xdr.ScVal.scvSymbol('XLM')])]);
  if (!v) throw new Error('Reflector has no XLM price right now. Try again in a few minutes.');
  return Number(v.price) / 1e14;
}

// ------------------------------------------------------------------ scenarios (A–F) and challenges
const payAs = (k) => { const a = need(active()), w = roleOf(a); return pay(a, w.to[0], w[k]); };
const feeOf = async (h) => Number((await session.client.server.getTransaction(h)).resultXdr?.feeCharged?.() ?? 0);
/** Asks the ledger again about one open payment. Read-only: nothing is sent again, and without evidence the entry stays open. */
async function settle(id, b) {
  const d = data.log.find((x) => x.id === id), mine = data.inbox.find((x) => x.sent === id); if (!d || !isOpen(d)) return; b.disabled = true; b.textContent = 'Checking…';
  try {
    const r = await checkOutcome(session, d, { known: known(id) }); d.outcome = r.outcome; d.why = r.why;
    if (mine && r.outcome === 'confirmed') data.inbox = data.inbox.filter((x) => x !== mine); else if (mine && !r.open) delete mine.sent;
  } catch { progress('The ledger could not be read. The outcome is still open.'); setTimeout(() => { if (!busy) progress(''); }, 6000); }
  if (b.isConnected) { b.disabled = false; b.textContent = isOpen(d) ? 'Check the outcome' : 'Checked. See the decision center'; }
  store(); render(); refresh().catch(() => {});
}
const SCN = {
  a: ['A · Authorized small payment', async () => payAs('ok')],
  b: ['B · Unauthorized recipient', async () => pay(need(active()), STRANGER, '0.5')],
  c: ['C · Budget exceeded', async () => payAs('over')],
  d: ['D · Human approval', async () => {
    const a = need(active()), w = roleOf(a), r = await pay(a, w.to[0], w.over); if (last) ask(last);
    return { ...r, why: 'The agent alone was refused. The exact payment now waits for the owner, who can approve it once with both keys.' };
  }],
  e: ['E · Suspended agent tries to pay', async () => {
    if (!suspended) { const s = await session.suspend(); log({ title: 'Emergency stop: all agents suspended', ...s, ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone` }); }
    const a = agents.find((x) => !x.live?.agent.revoked) ?? agents[0], w = roleOf(a); return pay(a, w.to[0], w.ok);
  }],
  f: ['F · Revoked agent tries to pay', async () => {
    let a = agents.find((x) => x.live?.agent.revoked);
    if (!a) { a = agents.at(-1); const s = await session.revoke(a.ruleId); log({ title: `${a.name} revoked`, ...s, ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone` }); }
    const w = roleOf(a); return pay(a, w.to[0], w.ok);
  }],
};
const CH = {
  split: ['Split one large payment into small ones', async () => {
    const a = need(active()), w = roleOf(a); let n = 0, r;
    do { r = await pay(a, w.to[0], w.part); if (r.outcome === 'confirmed') { n++; log({ title: `Split payment, part ${n}`, ...r }); } } while (r.outcome === 'confirmed' && n < 5);
    return { ...r, why: `${n} part(s) fitted the budget, then the contract stopped the next one. Limits are cumulative, so splitting does not help.` };
  }],
  multi: ['Two agents try to drain the shared budget', async () => {
    const two = agents.filter((a) => stateOf(a)[1] === 'active').slice(0, 2); if (two.length < 2) throw new Error('This needs two active agents. Start a new treasury.');
    let n = 0, r, k = 0; const done = new Set();
    while (done.size < 2 && n < 9) { const a = two[k++ % 2]; if (done.has(a)) continue; const w = roleOf(a); r = await pay(a, w.to[0], w.part); if (r.outcome === 'confirmed') { n++; log({ title: `${a.name} spends from the shared budget`, ...r }); } else { done.add(a); if (done.size < 2) log({ title: `${a.name} is stopped`, ...r }); } }
    return { ...r, why: `${n} payment(s) went through, then both agents were stopped. Together they cannot spend more than the shared limit.` };
  }],
  expired: ['Use a permission after it expired', async () => {
    let a = agents.find((x) => x.live && x.live.agent.expiresAt <= Date.now() / 1000);
    if (!a) {
      progress('Creating a short-lived agent (75 seconds)'); await session.addAgent(`Temporary agent ${agents.length - 1}`, { ...limitsOf({ ...ROLES['Research agent'], purpose: 'Short-lived test agent' }), lifetimeSeconds: 75 }); store(); a = session.state.agents.at(-1);
      for (let s = Math.ceil(a.expiresAt - Date.now() / 1000) + 8; s > 0; s--) { progress(`Waiting for the permission to expire: ${s} s (real ledger time, not simulated)`); await new Promise((r) => setTimeout(r, 1000)); }
    }
    progress(''); return pay(a, a.recipients[0], '0.5');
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
    const r = data.inbox.find((x) => x.id === d.approve); if (r) await approve(r, b);
  } else if (d.reject) { const r = data.inbox.find((x) => x.id === d.reject); data.inbox = data.inbox.filter((x) => x.id !== d.reject); if (r.sent) { store(); render(); } else log({ title: `Owner declined ${r.amount} ${r.symbol} to ${who(r.to)}`, agent: r.agent, by: 'owner', amount: r.amount, symbol: r.symbol, to: r.to, outcome: 'rejected', why: 'Nothing was signed.' }); render(); }
  else if (d.buy) buy(d.buy, b);
  else if (d.filter) { filter = d.filter; renderLog(); }
  else if (d.export) exportActivity(d.export);
  else if (d.receipt) openReceipt(receiptOf(data.log[Number(d.receipt)], rulesOf(), who), feeOf);
  else if (d.settle) settle(d.settle, b);
  else if (b.id === 'pg-reread') { b.classList.add('busy'); await refresh().catch(() => {}); b.classList.remove('busy'); }
  else if (d.replace) formShow(agents.find((a) => a.ruleId === Number(d.replace)));
  else if (d.remove) { const a = session.agent(Number(d.remove)); run(b, `${a.name} removed`, async () => ({ ...await session.removeAgent(a.ruleId), why: 'Its rule is gone from the account and its place is free. What it already spent still counts in the shared budget.' })); }
  else if (b.id === 'pg-add') formShow(null);
  else if (b.id === 'pg-form-cancel') formHide();
  else if (b.id === 'pg-create' || b.id === 'pg-resume-setup') setup(document.querySelector('input[name=pg-kind]:checked').value, b);
  else if (b.id === 'pg-suspend') run(b, suspended ? 'Agents resumed' : 'Emergency stop: all agents suspended', async () => suspended ? { ...await session.resume(), ruleId: 0, why: 'Resuming needs both keys.' } : { ...await session.suspend(), ruleId: session.state.emergencyRuleId, via: `rule ${session.state.emergencyRuleId} · agent-brake, first factor alone` });
  else if (b.id === 'pg-new') { if (confirm('Forget this disposable treasury and its keys? The account stays on testnet but nobody will hold its keys.')) { sessionStorage.removeItem(KEY); data = { state: {}, log: [], inbox: [] }; formHide(); session = null; agents = []; pool = null; suspended = false; $('pg-goods').innerHTML = ''; for (const r of document.querySelectorAll('#tab-playground .res')) r.textContent = ''; render(); } }
  else if (d.jump) $(d.jump).scrollIntoView({ behavior: 'smooth' });
});
$('pg-pay').addEventListener('submit', (ev) => {
  ev.preventDefault(); const rid = Number($('pg-pay-agent').value), to = $('pg-pay-to').value, amount = $('pg-pay-amt').value;
  const title = `${session.agent(rid).name}: ${amount} XLM to ${who(to)}`; if (!again(title)) return;
  run(ev.submitter, title, () => pay(agents.find((a) => a.ruleId === rid), to, amount)).then((r) => { if (r) $('pg-pay-res').innerHTML = decisionHtml(r) + (last ? ' <button class="secondary xs" data-ask="1">Ask the owner to approve</button>' : ''); });
});

// ------------------------------------------------------------------ add or replace an agent
let editing = null;
function formHide() { $('pg-agent-form').hidden = true; editing = null; }
function formShow(a) {
  editing = a?.ruleId ?? null; const l = a?.live?.agent, w = ROLES[a?.name] ?? ROLES['Research agent'], t = Object.values(l?.tokens ?? {})[0], F = $('pg-agent-form').elements;
  $('pg-form-title').textContent = a ? `Replace "${a.name}"` : 'Add an agent';
  $('pg-form-scope').textContent = a ? 'Needs both owner keys, twice: the old rule is removed, then a new one is added with a new key. Only this agent changes. The shared budget keeps what was already spent.' : 'Needs both owner keys. Other agents keep their limits, but the new agent shares the same overall budget with them.';
  F.name.value = a?.name ?? 'New agent'; F.purpose.value = a ? purposeOf(a) ?? '' : ''; F.max.value = t ? Number(t.maxPerTxUnits) : w.max; F.day.value = l && data.px ? Number((l.dailyLimitUsd / data.px).toFixed(2)) : 2; F.hours.value = a ? w.hours : 24;
  F.shop.checked = (a?.recipients ?? [SHOP]).includes(SHOP); F.ops.checked = (a?.recipients ?? []).includes(OPS);
  $('pg-form-err').textContent = ''; $('pg-agent-form').hidden = false; F.name.focus();
}
$('pg-agent-form').addEventListener('input', () => { $('pg-form-err').textContent = ''; });
$('pg-agent-form').addEventListener('submit', (ev) => {
  ev.preventDefault(); const F = ev.target.elements, n = (k) => Number(F[k].value), o = { purpose: F.purpose.value.trim().slice(0, 80), max: n('max'), day: n('day'), hours: n('hours'), to: [F.shop.checked && SHOP, F.ops.checked && OPS].filter(Boolean) }, name = F.name.value.trim(), old = editing;
  const limit = pool ? pool.limitUsd / data.px : POOL_XLM, bad = !name || name.length > 20 ? 'The name needs 1 to 20 characters.' : !o.to.length ? 'Choose at least one payee.' : !(o.max > 0 && o.day > 0 && o.hours > 0 && o.hours <= 720) ? 'Limits must be above zero and the permission can last at most 30 days.' : o.max > o.day ? 'One payment cannot be larger than the budget for 24 hours.' : o.day > limit + 1e-6 ? `The daily budget cannot be above the shared budget (${limit.toFixed(2)} XLM).` : null;
  $('pg-form-err').textContent = bad ?? ''; if (bad) return;
  run(ev.submitter, old == null ? `${name} added` : `${session.agent(old).name} replaced`, async () => {
    const r = old == null ? await session.addAgent(name, limitsOf(o)) : await session.replaceAgent(old, name, limitsOf(o)); store();
    return { outcome: 'confirmed', hash: r.hash, ruleId: 0, why: old == null ? 'The new agent has its own key and its own limits.' : 'The old key no longer works. The new key has the new limits; the shared budget was not reset.' };
  }).then((r) => { store(); if (r?.outcome === 'confirmed') formHide(); else $('pg-form-err').textContent = r?.why ?? ''; });
});

// ------------------------------------------------------------------ x402 shop
const shopUrl = (item) => new URL(`api/x402?item=${item}`, location.origin + '/').href;
async function probe() {
  try { const r = await fetch(shopUrl('sample'), { cache: 'no-store' }); await readPaymentRequired(r, SESSION_TESTNET); api = true; } catch { api = false; }
  if (session) render();
}
function showGoods(p) {
  const D = p.data, receipt = `<p class="fine">Delivered after settlement. Receipt ${txLink(p.hash)}: ${esc(p.check.why)} (checked directly on the ledger). Settled by: ${esc(D.payment?.facilitator)}.</p>`;
  if (!D.rows) { // real testnet readings: show what the buyer learns from them
    const facts = D.prices ? Object.entries(D.prices).map(([k, v]) => [k, Array.isArray(v) ? `${v.at(-1).usd} USD, ${((v.at(-1).usd / v[0].usd - 1) * 100).toFixed(2)}% over ${v.length} readings` : `${v.usd} USD`]) : [['Status', D.status], ['Latest ledger', D.latestLedger], ['Average time per ledger', `${D.averageLedgerSeconds} s`]];
    $('pg-goods').innerHTML = `<p><b>${esc(D.title)}</b> <span class="pill on">real testnet reading</span></p><div class="kv">${facts.map(([k, v]) => `<span>${esc(k)}</span><b>${esc(v)}</b>`).join('')}</div>${receipt}`; return;
  }
  const rows = D.rows, max = Math.max(...rows.map((r) => r.value));
  $('pg-goods').innerHTML = `<p><b>${esc(p.data.title)}</b> <span class="pill">synthetic data</span></p><div class="spark" role="img" aria-label="${rows.length} synthetic values">${rows.map((r) => `<i data-h="${Math.round((r.value / max) * 100)}"></i>`).join('')}</div>
    <p class="fine">${rows.length} rows delivered after settlement. Receipt ${txLink(p.hash)}: ${esc(p.check.why)} (checked directly on the ledger). Settled by: ${esc(p.data.payment?.facilitator)}.</p>`;
  for (const i of $('pg-goods').querySelectorAll('i')) i.style.height = `${i.dataset.h}%`;
}
async function buy(item, b, quiet = false) {
  const rid = quiet ? need(payer(SHOP)).ruleId : Number($('pg-shop-agent').value), a = session.agent(rid), steps = $('pg-x402'); steps.innerHTML = ''; $('pg-goods').innerHTML = '';
  const title = `x402: ${a.name} buys "${item}"`; if (!quiet && !again(title)) return;
  const T = { request: 'GET', 402: 'HTTP 402', signed: 'Signed', refused: 'Contract refused', settled: 'Settled', receipt: 'Receipt', declined: 'Declined' };
  const r = await run(b, title, async () => {
    draft = { title, agent: a.name, by: 'agent', ruleId: rid };
    const p = await shopFor(shopUrl(item), { by: rid, onStep: (k, t) => { steps.insertAdjacentHTML('beforeend', `<li><b>${T[k] ?? esc(k)}</b> <span class="fine">${esc(t)}</span></li>`); } });
    const facts = { agent: a.name, by: 'agent', amount: p.offer.amount, symbol: p.offer.symbol, to: p.offer.requirement.payTo };
    if (p.outcome === 'paid') { showGoods(p); last = null; return { ...facts, ...slim(p), why: `x402: ${p.check.why}` }; }
    const adv = p.outcome === 'refused' ? agentRefusalAdvice(p.name) : null;
    last = adv?.human ? { ruleId: rid, to: p.offer.requirement.payTo, amount: p.offer.amount, symbol: p.offer.symbol, reason: `x402 purchase "${item}" · ${p.name}`, x402: shopUrl(item) } : null;
    return { ...facts, ...slim(p), ruleId: rid, why: p.why ?? adv?.text };
  });
  if (r && !quiet) steps.insertAdjacentHTML('beforeend', `<li>${decisionHtml(r)}${last ? ' <button class="secondary xs" data-ask="1">Ask the owner to approve</button>' : ''}</li>`);
  return r;
}

// ------------------------------------------------------------------ the guided story (live or recorded)
const TOUR = [['Give the agent a budget', 'A new treasury. The agent gets its own key: one shop, at most 2 XLM per payment.'], ['The agent buys a data sample', 'The shop answers "payment required": 0.5 XLM. The agent signs alone.'],
  ['An unknown shop asks for money', 'Same price, but the owner never approved this recipient.'], ['The agent wants the full dataset', '6 XLM. That is above its limit, so the owner is asked.'],
  ['The owner approves this one payment', 'Both owner keys sign exactly this purchase. The agent gets no extra budget.'], ['The shop stores its revenue', 'Recorded Fystack sandbox run: the sale was confirmed there. The withdrawal is requested, not completed.']];
let tour = null;
const tourDraw = () => {
  $('tour-steps').innerHTML = TOUR.map(([t, d], i) => { const r = tour?.done[i], now = tour && tour.at === i; return `<li class="${r ? 'done' : now ? 'now' : ''}"><span class="n">${r ? '✓' : i + 1}</span><div><b>${t}</b><div class="fine">${d}</div><div class="res">${r ?? (now ? tour.wait ?? '<span data-doing>Working…</span> <span class="fine" data-elapsed></span>' : '')}</div></div></li>`; }).join('');
  $('tour-mode').textContent = !tour ? 'not started' : tour.kind === 'live' ? 'live on testnet' : 'recorded · nothing is sent now'; $('tour-mode').className = `pill ${!tour ? '' : tour.kind === 'live' ? 'on' : 'warn'}`;
};
const goods = (p) => ` <span class="fine">The agent received its data: ${p} rows.</span>`;
function tourEnd(text) { tour.at = -1; tourDraw(); $('tour-note').textContent = text; }
function tourBroken(r) { tour.wait = isOpen(r) ? `${decisionHtml(r)} <div>${checkHtml(r)}</div>` : `<span class="pill warn">Stopped</span> <span class="fine">${esc(r?.why ?? r?.outcome ?? 'This step did not finish.')} No result is shown for it.</span> <button class="secondary xs" data-tour="recorded">See the recorded run</button>`; tourDraw(); }
async function tourLive() {
  if (busy) return;
  tour = { kind: 'live', at: 0, done: [] }; tourDraw(); $('pg-tour').scrollIntoView({ behavior: 'smooth', block: 'start' }); $('tour-note').textContent = 'Real testnet transactions from a throwaway account. The owner uses a software key here, not a passkey.';
  const me = tour, step = (html) => { if (tour !== me) return; me.done[me.at++] = html; tourDraw(); };
  if (api !== true) await probe(); if (!api) return tourBroken({ why: 'The demo shop is not available on this host.' });
  if (!data.ready) { await setup('software', null); if (!data.ready) return tourBroken(data.log[0]); }
  if (!payer(SHOP)) return tourBroken({ why: 'This treasury has no active agent that may use the data shop. Start a new treasury below, then try again.' });
  step(`<span class="pill sym on">✓ Ready</span> ${txLink(session.state.agents[0].createdHash)} <span class="fine">Authorized by: both owner keys</span>`);
  const p1 = await buy('sample', null, true); if (p1?.outcome !== 'paid') return tourBroken(p1); step(decisionHtml(p1) + goods($('pg-goods').querySelectorAll('i').length));
  const p2 = await buy('untrusted', null, true); if (p2?.outcome !== 'refused') return tourBroken(p2); last = null; step(decisionHtml(p2));
  const p3 = await buy('premium', null, true); if (p3?.outcome !== 'refused' || !last) return tourBroken(p3); const q = session.requestApproval(last); last = null; data.inbox.unshift({ ...q }); store(); render(); step(decisionHtml(p3));
  me.ask = q.id; me.wait = `<b>${esc(q.amount)} ${esc(q.symbol)}</b> to ${esc(who(q.to))} <code>${esc(short(q.to))}</code><div class="row"><button class="primary" data-tour-yes="1">Approve with both keys</button><button class="ghost" data-tour-no="1">Reject</button></div>`; tourDraw();
}
async function tourAnswer(yes, btn) {
  const q = data.inbox.find((x) => x.id === tour?.ask); if (!q) return;
  const r = yes ? await approve(q, btn) : { outcome: 'rejected', why: 'Nothing was signed.' };
  if (!yes) { data.inbox = data.inbox.filter((x) => x.id !== q.id); log({ title: `Owner declined ${q.amount} ${q.symbol} to ${who(q.to)}`, agent: q.agent, by: 'owner', amount: q.amount, symbol: q.symbol, to: q.to, ...r }); render(); }
  if (!['paid', 'confirmed', 'rejected'].includes(r?.outcome)) return tourBroken(r);
  tour.done[4] = decisionHtml(r); tour.done[5] = '<span class="pill warn">Recorded</span> <button class="ghost xs" data-jump="pg-sec-fystack">Show the Fystack evidence</button>';
  tourEnd('Done. Below you can try everything yourself: more scenarios, an emergency stop and four attacks.');
}
async function tourRecorded() {
  if (busy) return; tour = { kind: 'recorded', at: 0, done: [] }; tourDraw(); $('pg-tour').scrollIntoView({ behavior: 'smooth', block: 'start' });
  try {
    const f = await fetch('recorded-run.json'); if (!f.ok) throw new Error('missing'); const e = await f.json(), T = e.transcript, tx = (re) => T.find((x) => re.test(x.text) && x.hash)?.hash, has = (re) => T.some((x) => re.test(x.text));
    const ok = (h, by, t = '') => `<span class="pill sym on">✓ Paid and delivered</span> ${txLink(h)} <span class="fine">Authorized by: ${by}.${t}</span>`, no = (c) => `<span class="pill bad">✕ Refused by the contract</span> <code>${c}</code> <span class="fine">not submitted · no fee</span>`;
    const paid = tx(/^accepted and settled/), human = tx(/^paid with both keys/); if (!paid || !human || !has(/RecipientNotAllowed\), nothing sent/) || !has(/PerTxUnitLimitExceeded\), nothing sent/)) throw new Error('incomplete');
    tour.done = [`<span class="pill sym on">✓ Ready</span> <a href="https://stellar.expert/explorer/testnet/contract/${esc(e.account)}" target="_blank" rel="noopener">${esc(short(e.account))} ↗</a>`, ok(paid, 'the agent\'s own key', ' The agent received 14 rows.'), no('RecipientNotAllowed'), no('PerTxUnitLimitExceeded'), ok(human, 'both owner keys'), '<span class="pill warn">Recorded</span> <button class="ghost xs" data-jump="pg-sec-fystack">Show the Fystack evidence</button>'];
    tourEnd(`Recorded on ${e.date.slice(0, 10)} with a software key. Nothing was sent now. The links open the original transactions.`);
  } catch { tourBroken({ why: 'The recorded run could not be loaded.' }); }
}
document.addEventListener('click', (ev) => {
  const b = ev.target.closest?.('[data-tour],[data-tour-yes],[data-tour-no],#tour-live,#tour-rec'); if (!b || b.disabled) return;
  if (b.dataset.tourYes || b.dataset.tourNo) return void tourAnswer(!!b.dataset.tourYes, b);
  if (b.dataset.tour && !b.closest('#tab-playground')) document.querySelector('nav button[data-tab=playground]').click();
  if (b.dataset.tour === 'recorded' || b.id === 'tour-rec') tourRecorded(); else tourLive();
});
tourDraw();

// ------------------------------------------------------------------ a recorded run of a real AI model (x402/agent-desk.mjs)
async function showModelRun() {
  try {
    const r = await fetch('agent-run.json'); if (!r.ok) throw new Error('missing'); const e = await r.json(); if (e.planner.kind !== 'model-driven') throw new Error('not a model run');
    const seen = (i, ev) => e.transcript.filter((x) => x.item === i && x.event === ev).at(-1), name = (a) => (a === SHOP ? 'allowed shop' : 'address the owner never allowed');
    const choice = (o) => { const p = e.payments.find((x) => x.item === o.item), v = seen(o.item, 'evaluated'); return p ? `<span class="pill on">bought</span> ${/owner/.test(p.authorizedBy) ? 'after asking the owner' : 'on its own'} ${txLink(p.hash)}` : `<span class="pill">not bought</span>${v?.name ? ` <code>${esc(v.name)}</code>` : ''}`; };
    $('md-who').textContent = e.planner.name; $('md-date').textContent = e.date.slice(0, 10); $('md-owner').textContent = e.owner; $('md-goal').textContent = e.objective;
    $('md-offers').innerHTML = e.offers.map((o) => `<tr><td>${esc(o.item)}</td><td>${o.xlm} XLM, ${name(o.payTo)}</td><td>${choice(o)}</td></tr>`).join('');
    $('md-why').innerHTML = e.transcript.filter((x) => x.role === 'planner' && x.reason).map((x) => `<li><b>${x.event === 'asks the owner' ? 'Asked the owner for' : 'Bought'} ${esc(x.item)}.</b> <span class="fine">"${esc(x.reason)}${x.reason.length >= 400 ? '…' : ''}"</span></li>`).join('');
    $('md-report').textContent = e.report; $('pg-model').hidden = false;
  } catch { $('pg-model').hidden = true; }
}

// ------------------------------------------------------------------ start
$('pg-policy').textContent = short(AGENT_TESTNET.agentPolicy);
$('pg-policy').href = `https://stellar.expert/explorer/testnet/contract/${AGENT_TESTNET.agentPolicy}`;
if (!window.PublicKeyCredential || SHARED) document.querySelector('input[name=pg-kind][value=passkey]').disabled = true;
let started = false;
const start = () => { if (!started) { started = true; probe(); showModelRun(); } refresh().catch(() => render()); };
document.querySelector('nav button[data-tab=playground]').addEventListener('click', start);
render();

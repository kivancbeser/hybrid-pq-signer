// Security Console (EXPERIMENTAL, v0.3.0 research build). Read-only: it never signs, never sends a
// transaction and never reads the demo's key store ('pq-demo-v2'); it reads only the public addresses
// the app publishes under 'pq-demo-account'. Three kinds of data, always labelled:
//   ON-CHAIN  read from Stellar testnet just now (account rules, budgets, oracle, events)
//   SIMULATED computed in this browser by the SDK simulator (sandbox agents are a local model)
//   EXPERIMENTAL agent-policy v7 / agent-brake: experimental testnet deployment, unaudited
import { createClient, inspectAccount, simulateAgentPayment, validateAgentConfig, readAgentState, authorizationProfile, AGENT_AUTH_MATRIX, AGENT_ERRORS, AGENT_TESTNET } from '../sdk/src/index.js';

const S = window.StellarSdk;
const { xdr, Address, scValToNative } = S;
const C = {
  dualLimitPolicy: 'CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32',
  usdPolicy: 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU',
  reflector: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
  xlm: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  usdc: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
};
const READER = 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J'; // public testnet account, simulation source only
const client = createClient({ readSource: READER });
const SYM = { [C.xlm]: 'XLM', [C.usdc]: 'USDC' };
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const short = (a) => (a && a.length > 14 ? `${a.slice(0, 6)}…${a.slice(-6)}` : a ?? '—');
const tx = (h) => /^[0-9a-f]{64}$/i.test(String(h)) ? `https://stellar.expert/explorer/testnet/tx/${h}` : '#';
const ct = (c) => `https://stellar.expert/explorer/testnet/contract/${c}`;
const badge = (k) => ({ chain: '<span class="src chain" title="Read from Stellar testnet just now">On-chain</span>', sim: '<span class="src sim" title="Computed in this browser; nothing on-chain">Simulated</span>', exp: '<span class="src exp" title="Experimental testnet deployment; unaudited">Experimental</span>' }[k]);
const meter = (v, max) => { const p = max > 0 ? Math.min(100, (v / max) * 100) : 0; return `<div class="meter"><div class="${p > 80 ? 'hi' : ''}" data-w="${p}"></div></div>`; };
const fmt = (n, d = 2) => (n == null || Number.isNaN(n) ? '—' : Number(n).toLocaleString(undefined, { maximumFractionDigits: d }));

// ------------------------------------------------------------------ simulated agent configuration (local only)
const SIM_KEY = 'pq-console-sim';
const now = () => Math.floor(Date.now() / 1000);
const defaultSim = () => ({
  suspended: false,
  pool: { limitUsd: '30' },
  agents: [
    { name: 'shopping-agent', revoked: false, expiresAt: now() + 7 * 86_400, maxPerTxUsd: '5', dailyLimitUsd: '20',
      recipients: ['GANNYSM5DZ2JG6TCDNHP4DNOQ5N2KTXWUYCJVTGTSAMCNPSK3U4TVM67'],
      tokens: { [C.xlm]: { symbol: 'XLM', decimals: 7, maxPerTxUnits: '50', dailyUnits: '200', priceBandUsd: ['0.01', '10']},
        [C.usdc]: { symbol: 'USDC', decimals: 7, maxPerTxUnits: '10', dailyUnits: '30', priceBandUsd: ['0.95', '1.05']} } },
    { name: 'billing-agent', revoked: false, expiresAt: now() + 2 * 86_400, maxPerTxUsd: '2', dailyLimitUsd: '10',
      recipients: [], tokens: { [C.usdc]: { symbol: 'USDC', decimals: 7, maxPerTxUnits: '2', dailyUnits: '10', priceBandUsd: ['0.95', '1.05']} } },
  ],
  history: [], v: 2,
});
const readJson = (k) => { try { return JSON.parse(localStorage.getItem(k) ?? 'null'); } catch { return null; } };
let sim = readJson(SIM_KEY);
if (!sim || sim.v !== 2) sim = defaultSim();
/** Simulated spends of the last 24 h (they expire, like on-chain). */
const recent = () => sim.history.filter((h) => h.at > Date.now() - 86_400_000);
const agentSpent = (k) => recent().filter((h) => h.k === k).reduce((s, h) => s + h.usd, 0);
const poolSpent = () => recent().reduce((s, h) => s + h.usd, 0);
const saveSim = () => localStorage.setItem(SIM_KEY, JSON.stringify(sim));
const live = { prices: {}, oracleDecimals: 14, account: null, insp: null };

// ------------------------------------------------------------------ on-chain reads
const assetVal = (s) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(s)]);
async function readOracle() {
  const out = [];
  try { live.oracleDecimals = Number(await client.view(C.reflector, 'decimals', [])); } catch { /* keep 14 */ }
  for (const [token, s] of [[C.xlm, 'XLM'], [C.usdc, 'USDC']]) {
    try {
      const p = await client.view(C.reflector, 'lastprice', [assetVal(s)]);
      const raw = BigInt(p.price), d = live.oracleDecimals, ts = Number(p.timestamp);
      const unit = 10n ** BigInt(d);
      const str = `${raw / unit}.${(raw % unit).toString().padStart(d, '0')}`;
      const price = Number(raw) / 10 ** d;
      live.prices[token] = { price: str, timestamp: ts }; // exact oracle value, the same integer the contract uses
      out.push({ s, price, age: now() - ts, ok: true });
    } catch (e) { out.push({ s, ok: false, err: String(e.message ?? e).slice(0, 80) }); }
  }
  return out;
}

async function readHistory(account, { windows = 12, size = 10_000 } = {}) {
  // RPC scans about 10k ledgers per request: walk back newest-first in bounded windows (≈7 days max).
  const { sequence } = await client.server.getLatestLedger();
  const acct = new Address(account).toScVal().toXDR('base64');
  const t = (name, n) => [xdr.ScVal.scvSymbol(name).toXDR('base64'), acct, ...Array(n - 2).fill('*')];
  const filters = [
    { type: 'contract', contractIds: [C.dualLimitPolicy], topics: [t('dual_spent', 3)] },
    { type: 'contract', contractIds: [C.usdPolicy], topics: [t('usd_spent', 2)] },
  ];
  const evs = [];
  let covered = 0, oldest = null;
  for (let k = 0; k < windows; k += 3) {
    const batch = [];
    for (let j = k; j < Math.min(k + 3, windows); j++) {
      const end = sequence + 1 - j * size, start = end - size;
      batch.push(client.server.getEvents({ startLedger: start, endLedger: end, filters, limit: 200 }).then((r) => ({ ok: true, r, start })).catch((e) => ({ ok: false, e, start })));
    }
    const res = await Promise.all(batch);
    let stop = false;
    for (const x of res) {
      if (!x.ok) { stop = true; break; } // before retention or refused: stop, report what was covered
      evs.push(...x.r.events); covered++; oldest = x.start;
    }
    if (stop) break;
  }
  const rows = evs.map((ev) => {
    const v = scValToNative(ev.value);
    const token = ev.topic.length > 2 ? String(scValToNative(ev.topic[2])) : C.xlm;
    return { ledger: ev.ledger, at: ev.ledgerClosedAt, hash: ev.txHash, policy: String(ev.contractId) === C.dualLimitPolicy ? 'v2' : 'v1', token: SYM[token] ?? short(token),
      amount: v.amount != null ? Number(v.amount) / 1e7 : null, usd: Number(v.usd ?? v.usd_value ?? 0) / 1e7 };
  }).sort((a, b) => b.ledger - a.ledger);
  return { rows, fromLedger: oldest, toLedger: sequence, days: covered * size / 17_280 };
}

// ------------------------------------------------------------------ render: on-chain sections
function levelPill(level) {
  const cls = { protected: 'on', capped: 'on', partial: 'warn', review: 'warn', inactive: '', unprotected: 'bad' }[level] ?? '';
  return `<span class="pill ${cls}">${esc(level)}</span>`;
}

const AGENT_POLICIES = [AGENT_TESTNET.agentPolicy, AGENT_TESTNET.agentPolicyV6];
const PROFILE_CLS = { hybrid: 'on', 'passkey-limited': 'warn', agent: 'warn', approvals: 'warn', unverified: 'warn', inert: 'warn', emergency: 'warn', 'unlimited-classical': 'bad', unsupported: 'bad' };
function profileList(i) {
  const p = authorizationProfile(i, { agentPolicies: AGENT_POLICIES, ruleBoundAgentPolicies: AGENT_POLICIES, agentBrakes: [AGENT_TESTNET.agentBrake] });
  return `<h3>Who can act on this account</h3><ul class="profile-list">${p.map((c) => `<li><span class="pill ${PROFILE_CLS[c.key] ?? ''}">${esc(c.title)}</span>
    <div class="fine">${c.details.map((d) => esc(d).replace(/\b[CG][A-Z2-7]{55}\b/g, (x) => esc(short(x)))).join('<br>')}<br><b>Risk:</b> ${esc(c.risk)}</div></li>`).join('')}</ul>`;
}

function renderOverview(i) {
  if (!i) return '<p class="fine">No account selected.</p>';
  if (!i.supported) return `<p>${levelPill('unsupported')} ${esc(i.reason)}</p>`;
  const sc = i.scan ?? i;
  const issues = (sc.issues ?? []).map((x) => `<li>${esc(x)}</li>`).join('');
  const cav = (sc.caveats ?? []).map((x) => `<li>${esc(x)}</li>`).join('');
  return `<div class="kv"><span>Overall</span><b>${levelPill(sc.status)}</b>
    <span>Own rules</span><b>${levelPill(sc.authorization)}</b>
    <span>Token approvals</span><b>${esc(sc.approvals?.coverage ?? 'none')} · ${sc.approvals?.active?.length ?? 0} active</b></div>
    ${profileList(i)}
    ${issues ? `<details><summary>Issues (${sc.issues.length})</summary><ul class="small">${issues}</ul></details>` : ''}${cav ? `<h3>Caveats</h3><ul class="small">${cav}</ul>` : ''}
    <p class="fine">"Protected" needs protected rules <b>and</b> a complete approval search with none active; the public RPC keeps about 7 days of events, so a deep scan here can reach "partial" at best.</p>`;
}

function renderRules(i) {
  const res = i?.scan?.results ?? i?.results;
  if (!res?.length) return '<p class="fine">No rules read.</p>';
  const seq = i.latestLedger;
  return `<table class="contracts"><thead><tr><th>Rule</th><th>Scope</th><th>Signers</th><th>Level</th><th>Expiry</th></tr></thead><tbody>${res.map((r) => {
    const ru = r.rule; const scope = ru.context_type[0] === 'CallContract' ? `${SYM[ru.context_type[1]] ?? short(ru.context_type[1])} only` : ru.context_type[0];
    const exp = ru.valid_until == null ? 'none' : `ledger ${ru.valid_until}${seq ? ` (${ru.valid_until - seq > 0 ? `≈${Math.round((ru.valid_until - seq) * 5 / 3600)} h` : 'expired'})` : ''}`;
    return `<tr><td>${esc(ru.id)} ${esc(ru.name ?? '')}</td><td>${esc(scope)}</td><td>${ru.signers.length}</td><td>${levelPill(r.level)}</td><td>${esc(exp)}</td></tr>`;
  }).join('')}</tbody></table>`;
}

async function renderBudgets(account) {
  const out = [];
  for (const [label, token, dec] of [['XLM', C.xlm, 7], ['USDC', C.usdc, 7]]) {
    try {
      const b = await client.view(C.dualLimitPolicy, 'get_unit_budget', [new Address(account).toScVal(), new Address(token).toScVal()]);
      out.push(`<div class="util"><span>${label} 24 h cap</span><b>${fmt(Number(b.spent) / 10 ** dec)} / ${fmt(Number(b.limit) / 10 ** dec)}</b>${meter(Number(b.spent), Number(b.limit))}</div>`);
    } catch { /* no v2 rule for this token */ }
  }
  try {
    const b = await client.view(C.dualLimitPolicy, 'get_budget', [new Address(account).toScVal()]);
    out.unshift(`<div class="util"><span>Shared USD allowance (v2)</span><b>$${fmt(Number(b.spent) / 1e7)} / $${fmt(Number(b.limit) / 1e7)}</b>${meter(Number(b.spent), Number(b.limit))}</div>`);
  } catch {
    try {
      const b = await client.view(C.usdPolicy, 'get_budget', [new Address(account).toScVal()]);
      out.unshift(`<div class="util"><span>USD allowance (v1)</span><b>$${fmt(Number(b.spent_usd) / 1e7)} / $${fmt(Number(b.daily_limit_usd) / 1e7)}</b>${meter(Number(b.spent_usd), Number(b.daily_limit_usd))}</div>`);
    } catch { /* no allowance */ }
  }
  return out.length ? out.join('') : '<p class="fine">No allowance policy on this account.</p>';
}

// ------------------------------------------------------------------ render: simulated agent sections
function renderAgents() {
  const rows = sim.agents.map((a, k) => {
    const expired = now() >= a.expiresAt;
    const state = a.revoked ? '<span class="pill bad">revoked</span>' : expired ? '<span class="pill warn">expired</span>' : sim.suspended ? '<span class="pill warn">suspended</span>' : '<span class="pill on">active</span>';
    const toks = Object.values(a.tokens).map((t) => `${t.symbol} ≤${t.maxPerTxUnits}/tx, ${t.dailyUnits}/24 h`).join(' · ');
    const left = a.expiresAt - now();
    return `<li class="agent"><div><b>${esc(a.name)}</b> ${state}<div class="fine">${esc(toks)} · ≤$${esc(a.maxPerTxUsd)}/tx · $${esc(a.dailyLimitUsd)}/24 h · expires ${left > 0 ? `in ${Math.round(left / 3600)} h` : 'passed'}</div>
      <div class="util"><span>Agent 24 h</span><b>$${fmt(agentSpent(k))} / $${esc(a.dailyLimitUsd)}</b>${meter(agentSpent(k), Number(a.dailyLimitUsd))}</div>
      <details><summary>Recipients (${a.recipients.length}/16)</summary><ul class="allow">${a.recipients.map((r, j) => `<li><code>${esc(short(r))}</code> <button class="ghost xs" data-unallow="${k}|${j}" aria-label="Remove recipient">✕</button></li>`).join('') || '<li class="fine">none: every payment needs the owner</li>'}</ul>
      <form class="inline" data-allow="${k}"><input name="r" placeholder="G… or C… recipient" aria-label="Recipient address" pattern="[GC][A-Z2-7]{55}" required><button class="secondary xs">Add (sim)</button></form></details></div>
      <div class="acts"><button class="ghost xs" data-revoke-sim="${k}" ${a.revoked ? 'disabled' : ''}>Revoke</button></div></li>`;
  }).join('');
  return `<div class="util"><span>Shared agent pool (all agents)</span><b>$${fmt(poolSpent())} / $${esc(sim.pool.limitUsd)}</b>${meter(poolSpent(), Number(sim.pool.limitUsd))}</div>
    <p class="fine">Pool = cumulative USD all agents may spend in a rolling 24 h; ${recent().length} simulated spend(s) in the window (they expire after 24 h). Approximate model: the chain decides.</p>
    <ul class="agents">${rows}</ul>
    <div class="row"><button class="secondary" id="sim-suspend">${sim.suspended ? 'Resume all (needs passkey + ML-DSA)' : 'Suspend all agents (passkey alone)'}</button>
    <button class="ghost" id="sim-reset">Reset simulation</button></div>`;
}

function renderMatrix() {
  return `<table class="contracts matrix"><thead><tr><th>Action</th><th>Agent key</th><th>Passkey alone</th><th>Passkey + ML-DSA</th><th>Enforced by</th></tr></thead><tbody>${AGENT_AUTH_MATRIX.map((r) => `<tr><td>${esc(r.action)}</td><td>${esc(r.agent)}</td><td>${esc(r.passkey)}</td><td>${esc(r.hybrid)}</td><td>${esc(r.enforcedBy)}</td></tr>`).join('')}</tbody></table>`;
}

function simState(a, k) {
  const r = recent(), mine = r.filter((h) => h.k === k);
  const tokens = Object.fromEntries(Object.entries(a.tokens).map(([tk, t]) => [tk, { ...t,
    spentUnits24h: String(mine.filter((h) => h.token === tk).reduce((s, h) => s + Number(h.amount), 0)),
    historyLen: mine.filter((h) => h.token === tk).length }]));
  return { now: now(), suspended: sim.suspended, maxPriceAge: 900, oracleDecimals: live.oracleDecimals,
    agent: { ...a, tokens, spentUsd24h: String(agentSpent(k)), historyLen: mine.length },
    pool: { limitUsd: sim.pool.limitUsd, spentUsd24h: String(poolSpent()), historyLen: r.length }, prices: live.prices };
}

function renderSimResult(r, a, p) {
  const icon = { allow: '✓', 'needs-human': '⚑', reject: '✕' }[r.decision];
  const cls = { allow: 'on', 'needs-human': 'warn', reject: 'bad' }[r.decision];
  const checks = r.checks.map((c) => `<li class="${c.ok ? 'ok' : 'no'}"><span>${c.ok ? '✓' : '✕'}</span> ${esc(c.check)} <em>${esc(c.detail)}</em></li>`).join('');
  let approval = '';
  if (r.decision === 'needs-human' || r.decision === 'reject') {
    const t = a.tokens[p.token];
    approval = `<div class="approval"><h3>Human approval preview ${badge('sim')}</h3>
      <p>The agent cannot make this payment. The owner can approve it under the account's <b>admin rule</b>; nothing is sent from this page.</p>
      <div class="kv"><span>Contract</span><code>${esc(short(p.token))} (${esc(t?.symbol ?? 'token')})</code>
      <span>Call</span><code>transfer(account, ${esc(short(p.to))}, ${esc(p.amount)})</code>
      <span>Rule</span><b>admin (Default scope, no policies)</b>
      <span>Signatures</span><b>passkey (Touch ID) + ML-DSA-44</b>
      <span>Agent budgets</span><b>not used (human-approved)</b>
      <span>Valid for</span><b>one transaction; nonce + expiry ledger prevent replay</b></div></div>`;
  }
  return `<div class="simres"><p><span class="pill ${cls}">${icon} ${esc(r.decision)}</span> ${r.error ? `<code>#${r.code} ${esc(r.error)}</code>` : ''} ${r.usd != null ? `≈ $${fmt(r.usd, 4)}` : ''}</p>
    <p>${esc(r.why)}</p><ol class="checks">${checks}</ol>${approval}</div>`;
}

// ------------------------------------------------------------------ main
/** Agent rules of the scanned account that use agent-policy v7 (or v6, from alpha.1): their on-chain limits and budgets. */
async function renderLiveAgents(i) {
  if (!i?.supported) return '<p class="fine">No readable account.</p>';
  const rules = i.rules.filter((r) => r.policies.some((p) => AGENT_POLICIES.includes(p)));
  if (!rules.length) return `<p class="fine">No agent rules using agent-policy v7 (${esc(short(AGENT_TESTNET.agentPolicy))}) on this account.</p>`;
  const rows = await Promise.all(rules.map(async (r) => {
    try {
      const st = await readAgentState(client, r.policies.find((p) => AGENT_POLICIES.includes(p)), i.account, r.id);
      const a = st.agent, left = a.expiresAt - st.now;
      const state = a.revoked ? '<span class="pill bad">revoked</span>' : st.suspended ? '<span class="pill warn">suspended</span>' : left <= 0 ? '<span class="pill">expired</span>' : '<span class="pill on">active</span>';
      const toks = Object.values(a.tokens).map((t) => `${esc(t.symbol)} ≤ ${fmt(Number(t.maxPerTxUnits), 4)} per payment, ${fmt(Number(t.dailyUnits), 4)} per 24 h`).join(' · ');
      return `<li class="agent"><div><b>Rule ${esc(r.id)} · ${esc(r.name)}</b> ${state}
        <div class="fine">≤ $${fmt(Number(a.maxPerTxUsd), 4)} per payment · $${fmt(Number(a.dailyLimitUsd), 4)} per 24 h · ${toks} · ${left > 0 ? `expires in ≈${Math.round(left / 3600)} h` : 'expired'}</div>
        <div class="tl"><span>Agent budget used</span>${meter(Number(a.spentUsd24h), Number(a.dailyLimitUsd))}<span class="fine">$${fmt(Number(a.spentUsd24h), 4)} of $${fmt(Number(a.dailyLimitUsd), 4)}</span></div>
        <div class="tl"><span>Shared pool used</span>${meter(Number(st.pool.spentUsd24h), Number(st.pool.limitUsd))}<span class="fine">$${fmt(Number(st.pool.spentUsd24h), 4)} of $${fmt(Number(st.pool.limitUsd), 4)} · ${esc(st.pool.agents)} agent(s)</span></div>
        <details><summary>Allowed recipients (${a.recipients.length})</summary><ul class="allow">${a.recipients.map((x) => `<li><code>${esc(short(x))}</code></li>`).join('')}</ul></details></div></li>`;
    } catch (e) { return `<li>Rule ${esc(r.id)}: <span class="fine">could not read agent state (${esc(String(e.message ?? e).slice(0, 120))})</span></li>`; }
  }));
  return `<ul class="agents">${rows.join('')}</ul><p class="fine">Payments above these limits, to other recipients or in other assets need the owner's passkey + ML-DSA. The owner's passkey alone can suspend all agents or revoke one (agent-brake ${esc(short(AGENT_TESTNET.agentBrake))}).</p>`;
}

// ------------------------------------------------------------------ recorded agent demo (replay of a real testnet run)
const KIND = { confirmed: ['on', 'Confirmed on-chain'], 'failed-on-chain': ['warn', 'Submitted, failed on-chain'], 'rejected-simulation': ['bad', 'Refused in simulation · not submitted'] };
async function renderDemo() {
  let d;
  try { d = await (await fetch('agent-demo-evidence.json', { cache: 'no-store' })).json(); } catch { return '<p class="fine">Recorded run not available in this build.</p>'; }
  const steps = d.steps.map((s, k) => {
    const [cls, label] = KIND[s.evidence] ?? ['', s.evidence ?? 'check'];
    const link = s.hash ? ` · <a href="${tx(s.hash)}" target="_blank" rel="noopener">${esc(s.hash.slice(0, 10))}… ↗</a>` : '';
    const why = s.errors?.length ? ` · <code>${esc(s.errors.join(' '))}</code>` : '';
    return `<li class="${s.pass ? '' : 'miss'}"><span class="n">${k + 1}</span><div><b>${esc(s.name)}</b><div class="fine"><span class="pill ${cls}">${esc(label)}</span>${why}${link}${s.pass ? '' : ' · <b>did not match the expectation</b>'}</div></div></li>`;
  }).join('');
  const passed = d.steps.filter((s) => s.pass).length;
  return `<div class="kv"><span>Run</span><b>${esc(new Date(d.date).toLocaleString())} · protocol ${esc(d.protocolVersion)} · ${passed}/${d.steps.length} as expected</b>
    <span>Smart account</span><b><a href="${/^C[A-Z2-7]{55}$/.test(d.account) ? ct(d.account) : '#'}" target="_blank" rel="noopener">${esc(short(d.account))} ↗</a></b>
    <span>Limits</span><b>per agent: ≤ ${esc(d.limits.maxPerTxUnits)} XLM and ≤ $${fmt(Number(d.limits.maxPerTxUsd), 4)} per payment, $${fmt(Number(d.limits.dailyLimitUsd), 4)} per 24 h · all agents together: $${fmt(Number(d.limits.poolLimitUsd), 4)} per 24 h</b>
    <span>Stand-ins</span><b>${esc(d.standIns)}</b></div><details><summary>Show all ${d.steps.length} steps</summary><ol class="demo">${steps}</ol></details>`;
}

async function loadAccount(account) {
  live.account = account;
  $('con-acct').textContent = account ?? '—';
  const lnk = $('con-acct-link'); if (account) { lnk.href = ct(account); lnk.removeAttribute('aria-disabled'); }
  for (const id of ['con-overview', 'con-rules', 'con-budgets', 'con-history']) $(id).innerHTML = '<p class="fine">Reading testnet…</p>';
  if (!account) { for (const id of ['con-overview', 'con-rules', 'con-budgets', 'con-history']) $(id).innerHTML = '<p class="fine">Enter a smart account address (C…) or create one under Passkey account.</p>'; return; }
  const deep = $('con-deep').checked;
  try {
    const [i, { sequence }] = await Promise.all([inspectAccount(client, account, { token: C.xlm, approvals: deep, mode: deep ? 'deep' : 'quick' }), client.server.getLatestLedger()]);
    i.latestLedger = sequence; live.insp = i;
    $('con-overview').innerHTML = renderOverview(i);
    renderLiveAgents(i).then((h) => { $('con-agents-live').innerHTML = h; });
    $('con-rules').innerHTML = renderRules(i);
  } catch (e) { $('con-overview').innerHTML = `<p class="bad">Scan failed: ${esc(e.message)}</p>`; $('con-rules').innerHTML = ''; }
  $('con-budgets').innerHTML = await renderBudgets(account).catch((e) => `<p class="bad">${esc(e.message)}</p>`);
  try {
    const { rows: h, fromLedger, toLedger, days } = await readHistory(account);
    const span = fromLedger ? `ledgers ${fromLedger}–${toLedger}, about ${days.toFixed(1)} days` : 'nothing could be read';
    $('con-history').innerHTML = h.length ? `<table class="contracts"><thead><tr><th>When</th><th>Policy</th><th>Amount</th><th>USD</th><th>Tx</th></tr></thead><tbody>${h.map((x) => `<tr><td>${esc(new Date(x.at).toLocaleString())}</td><td>${esc(x.policy)}</td><td>${x.amount == null ? '—' : `${fmt(x.amount, 4)} ${esc(x.token)}`}</td><td>$${fmt(x.usd, 4)}</td><td><a href="${tx(x.hash)}" target="_blank" rel="noopener">${esc(x.hash.slice(0, 8))}…↗</a></td></tr>`).join('')}</tbody></table><p class="fine">Passkey-only payments recorded by the allowance policies (${span}). Payments approved with ML-DSA are not policy events and are not listed.</p>`
      : `<p class="fine">No passkey-only payments found (${span}).</p>`;
  } catch (e) { $('con-history').innerHTML = `<p class="fine">History unavailable: ${esc(e.message)}</p>`; }
}

async function loadOracle() {
  const o = await readOracle();
  $('con-oracle').innerHTML = o.map((x) => x.ok
    ? `<div class="oraclerow"><b>${esc(x.s)}</b> $${fmt(x.price, 5)} <span class="pill ${x.age <= 900 ? 'on' : 'warn'}">${x.age} s old</span> <span class="fine">${x.age <= 900 ? 'fresh for a 900 s limit' : 'stale: passkey-only and agent payments are refused'}</span></div>`
    : `<div class="oraclerow"><b>${esc(x.s)}</b> <span class="pill bad">no price</span> <span class="fine">${esc(x.err)}</span></div>`).join('')
    + `<p class="fine">Reflector testnet feed <a href="${ct(C.reflector)}" target="_blank" rel="noopener">${short(C.reflector)}↗</a>, ${live.oracleDecimals} decimals. Policies refuse prices older than their limit, from the future, ≤ 0 or outside the per-token band.</p>`;
}

function renderSimSection() {
  $('con-agents').innerHTML = renderAgents();
  const sel = $('sim-agent'); const keep = sel.value;
  sel.innerHTML = sim.agents.map((a, k) => `<option value="${k}">${esc(a.name)}</option>`).join('');
  if (keep) sel.value = keep;
  const a = sim.agents[Number(sel.value || 0)];
  const tsel = $('sim-token'); const kt = tsel.value;
  tsel.innerHTML = [C.xlm, C.usdc].map((t) => `<option value="${t}">${SYM[t]}${a.tokens[t] ? '' : ' (not allowed)'}</option>`).join('');
  if (kt) tsel.value = kt;
  const rl = $('sim-recipients'); rl.innerHTML = a.recipients.map((r) => `<option value="${r}"></option>`).join('');
  const problems = validateAgentConfig({ ...a, poolLimitUsd: sim.pool.limitUsd, tokens: Object.entries(a.tokens).map(([token, t]) => ({ token, ...t })) });
  $('sim-config').innerHTML = problems.length ? `<p class="bad small">Config would be refused at install: ${esc(problems.join('; '))}</p>` : '<p class="fine">Config passes the install checks (simulated).</p>';
}

function runSim(e) {
  e?.preventDefault();
  const a = sim.agents[Number($('sim-agent').value)];
  const p = { token: $('sim-token').value, to: $('sim-to').value.trim(), amount: $('sim-amount').value.trim() || '0', fn: $('sim-fn').value };
  try {
    const r = simulateAgentPayment(simState(a, Number($('sim-agent').value)), p);
    $('sim-out').innerHTML = renderSimResult(r, a, p);
    $('sim-out').dataset.last = JSON.stringify({ k: Number($('sim-agent').value), p, r: { decision: r.decision, usd: r.usd } });
    $('sim-apply').disabled = r.decision !== 'allow';
  } catch (err) { $('sim-out').innerHTML = `<p class="bad">${esc(err.message)}</p>`; }
}

function applySim() {
  const last = JSON.parse($('sim-out').dataset.last ?? 'null'); if (!last || last.r.decision !== 'allow') return;
  // Simulated spends are kept with a timestamp and expire after 24 h; every simulation recomputes from them.
  sim.history = recent();
  sim.history.push({ at: Date.now(), k: last.k, token: last.p.token, to: last.p.to, amount: last.p.amount, usd: last.r.usd });
  saveSim(); renderSimSection(); runSim();
}

export function initConsole() {
  const pub = readJson('pq-demo-account') ?? {};
  const acct = typeof pub.account === 'string' ? pub.account : typeof pub.legacy === 'string' ? pub.legacy : null;
  $('con-input').value = acct ?? '';
  $('con-load').onclick = () => { const v = $('con-input').value.trim(); if (/^C[A-Z2-7]{55}$/.test(v)) loadAccount(v); else $('con-overview').innerHTML = '<p class="bad">Enter a smart account address (C…, 56 characters). Classic G… accounts cannot run contract policies.</p>'; };
  $('con-example').onclick = async () => {
    try { const d = await (await fetch('agent-demo-evidence.json', { cache: 'no-store' })).json();
      if (/^C[A-Z2-7]{55}$/.test(d.account)) { $('con-input').value = d.account; loadAccount(d.account); } } catch { /* button stays a no-op */ }
  };
  $('con-matrix').innerHTML = renderMatrix();
  document.querySelector('.connav')?.addEventListener('click', (e) => { const id = e.target.dataset?.scroll; if (id) $(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); });
  $('sim-form').addEventListener('submit', runSim);
  $('sim-agent').addEventListener('change', () => { renderSimSection(); runSim(); });
  $('sim-apply').onclick = applySim;
  document.getElementById('tab-console').addEventListener('click', (e) => {
    const t = e.target;
    if (t.id === 'sim-suspend') { sim.suspended = !sim.suspended; saveSim(); renderSimSection(); runSim(); }
    if (t.id === 'sim-reset') { sim = defaultSim(); saveSim(); renderSimSection(); $('sim-out').innerHTML = ''; }
    if (t.dataset.revokeSim) { sim.agents[Number(t.dataset.revokeSim)].revoked = true; saveSim(); renderSimSection(); }
    if (t.dataset.unallow) { const [k, j] = t.dataset.unallow.split('|').map(Number); sim.agents[k].recipients.splice(j, 1); saveSim(); renderSimSection(); }
  });
  document.getElementById('tab-console').addEventListener('submit', (e) => {
    const k = e.target.dataset.allow; if (k == null) return; e.preventDefault();
    const r = e.target.r.value.trim(); const a = sim.agents[Number(k)];
    if (a.recipients.length >= 16 || a.recipients.includes(r)) return;
    a.recipients.push(r); saveSim(); renderSimSection();
  });
  renderSimSection();
  let started = false;
  const start = async () => { if (started) return; started = true; renderDemo().then((h) => { $('con-demo').innerHTML = h; }); await loadOracle().catch(() => {}); loadAccount(acct); };
  document.querySelector('nav button[data-tab=console]').addEventListener('click', start);
  if (location.hash === '#console') start();
}

initConsole();
export { AGENT_ERRORS };

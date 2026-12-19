// Interactive policy preview on the Overview page. Example data only: no network, no keys, no transaction.
// Decisions come from the SDK (see policy-preview.js); this file only draws them.
import { ASSETS, PAYEES, SCENARIOS, ROWS, evaluate, fresh, left, money, spend, validAmount } from './policy-preview.js';
import { esc, mark } from './receipt.js';

const $ = (id) => document.getElementById(id), root = $('gate');
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let state = fresh(), req = { ...SCENARIOS.approved }, scenario = 'approved', answer = null, run = 0;
const OUT = { allow: 'paid', 'needs-human': 'owner', reject: 'refused' };
const ABOUT = {
  research: 'The research agent has its own key. That key works only for this account, under this one rule.',
  ops: 'The operations agent has a separate key, separate limits and a different supplier. Both agents share one budget.',
  active: 'The owner can stop every agent with one key. A permission also ends on its own date.',
  recipient: 'The owner lists who may be paid. A convincing invoice cannot add a new address.',
  payment: 'The largest single payment this agent may make alone.',
  agent: 'What this agent may spend in any 24 hours. Splitting a payment does not help: the total counts.',
  pool: 'One budget for all agents together, so several agents cannot add up to a large loss.',
  paid: 'On Stellar, the contract would accept the agent\'s signature and the token would move. This preview sends nothing.',
  owner: 'The owner signs this exact payment with a passkey and a post-quantum ML-DSA key. The agent gets no extra rights.',
  refused: 'On Stellar, the contract would refuse the signature. No transaction is sent and no fee is paid.',
};
const usd = (v) => `$${money(v)}`;
const limitOf = (a) => `${money(a.tokens[req.asset].maxPerTxUnits).replace(/\.00$/, '')} ${req.asset}`;

function detail(key, a, r) {
  const own = left(a.dailyLimitUsd, a.spentUsd24h), all = left(state.pool.limitUsd, state.pool.spentUsd24h);
  return { active: state.suspended ? 'Stopped by the owner' : 'Active for 24 hours', recipient: r.rows[1].ok ? 'On the list' : 'Not on the list', payment: `At most ${limitOf(a)}`, agent: `${usd(own)} left`, pool: `${usd(all)} left` }[key];
}
function verdict(r, a) {
  const what = `${req.amount} ${req.asset} to ${PAYEES[req.to]}`;
  if (answer === 'approved') return ['paid', 'Would be approved once by the owner', `Exactly ${what}. ${a.name}'s budget stays at ${usd(left(a.dailyLimitUsd, a.spentUsd24h))} left, because the owner paid, not the agent.`];
  if (answer === 'declined') return ['refused', 'Declined by the owner', 'Nothing is signed. The agent can continue inside its limits.'];
  if (answer === 'sent') return ['paid', 'Taken from the example budget', `${what}. Both budgets went down in this preview. Nothing was sent.`];
  if (r.decision === 'allow') return ['paid', 'Payment would be allowed', `${a.name} may pay ${what} alone.`];
  if (r.error === 'Suspended') return ['refused', 'Would be refused: agents are stopped', 'No agent can pay. The owner needs both keys to start them again.'];
  const why = { RecipientNotAllowed: 'This address is not on the agent\'s list.', PerTxUnitLimitExceeded: `One payment may be at most ${limitOf(a)}.`, PerTxLimitExceeded: `One payment may be at most ${usd(a.maxPerTxUsd)}.`, AgentDailyLimitExceeded: `${a.name} has only ${usd(left(a.dailyLimitUsd, a.spentUsd24h))} left today.`, PoolLimitExceeded: `All agents together have only ${usd(left(state.pool.limitUsd, state.pool.spentUsd24h))} left.` }[r.error] ?? 'The agent\'s rule does not allow this.';
  return ['owner', 'The agent alone would be refused', `${why} The owner can approve exactly ${what}, once.`];
}
function draw(animate = false) {
  const a = state.agents[req.agent], bad = !validAmount(req.amount), r = bad ? null : evaluate(state, req), me = ++run;
  for (const b of root.querySelectorAll('[data-scenario]')) b.setAttribute('aria-pressed', String(b.dataset.scenario === scenario));
  for (const b of root.querySelectorAll('[data-agent]')) {
    const x = state.agents[b.dataset.agent], l = left(x.dailyLimitUsd, x.spentUsd24h);
    b.setAttribute('aria-pressed', String(b.dataset.agent === req.agent)); b.querySelector('.left').textContent = `${usd(l)} left of ${usd(x.dailyLimitUsd)}`;
    b.querySelector('.bar i').style.transform = `scaleX(${l / Number(x.dailyLimitUsd)})`;
  }
  const A = ASSETS[req.asset], R = $('gate-range'); R.min = A.step; R.max = A.max; R.step = A.step; R.value = req.amount; R.setAttribute('aria-valuetext', `${req.amount} ${req.asset}`);
  if (document.activeElement !== $('gate-amt')) $('gate-amt').value = req.amount;
  $('gate-asset').value = req.asset; $('gate-to').value = req.to; $('gate-stop').checked = state.suspended; $('gate-amt').setAttribute('aria-invalid', String(bad));
  $('gate-usd').textContent = bad ? '' : req.asset === 'XLM' && r.usd != null ? `= ${usd(r.usd)} at an example price of $0.20` : '';
  const list = $('gate-rows').children;
  ROWS.forEach((x, i) => { const el = list[i], ok = r?.rows[i].ok, stop = r && i === r.stopAt; el.className = !r ? '' : `${ok ? 'ok' : 'no'}${stop ? ' stop' : ''}`; el.querySelector('.val').textContent = detail(x.key, a, r ?? { rows: [{}, { ok: true }] }); el.querySelector('.sign').innerHTML = !r ? '' : `${mark(ok ? 'ok' : 'no')}<span>${ok ? 'Yes' : 'No'}</span>`; });
  const show = () => {
    if (me !== run) return;
    if (!r) { root.dataset.out = ''; $('gate-res').innerHTML = '<b>Enter an amount above zero, with at most 7 decimals.</b>'; $('gate-act').innerHTML = ''; route(null); return; }
    const [out, title, text] = verdict(r, a); root.dataset.out = out;
    for (const b of root.querySelectorAll('[data-node=paid],[data-node=owner],[data-node=refused]')) b.classList.toggle('on', b.dataset.node === out);
    $('gate-res').innerHTML = `<b>${esc(title)}</b> <span>${esc(text)}</span>`;
    $('gate-act').innerHTML = answer ? '<button class="ghost xs" data-gate="again">Try another payment</button>' : r.decision === 'allow' ? '<button class="secondary xs" data-gate="send">Take it from the budget</button>' : r.decision === 'needs-human' ? '<button class="secondary xs" data-gate="approve">Approve as the owner</button><button class="ghost xs" data-gate="decline">Decline</button>' : '<button class="secondary xs" data-gate="resume">Resume agents as the owner</button>';
  };
  if (animate && r && !calm.matches) travel(r, me, show); else { root.classList.remove('moving'); show(); if (r) route(r); }
}

// ------------------------------------------------------------------ the payment line
const P = (d, cls) => `<path d="${d}" class="${cls}"/>`;
function geometry(r) {
  const box = $('gate-flow').getBoundingClientRect(), at = (el) => { const b = el.getBoundingClientRect(); return { x: b.left - box.left, y: b.top - box.top, w: b.width, h: b.height }; };
  const g = 15, ag = at(root.querySelector(`[data-agent=${req.agent}]`)), rowsAt = [...$('gate-rows').children].map(at), out = OUT[r.decision];
  const end = answer === 'approved' ? 'owner' : out, o = at(root.querySelector(`[data-node=${end}]`)), ox = o.x + o.w / 2, ax = ag.x + Math.min(40, ag.w / 2), y0 = ag.y + ag.h, turn = y0 + 9;
  const stop = r.stopAt, k = stop < 0 ? null : rowsAt[stop], last = rowsAt.at(-1), busY = last.y + last.h + (o.y - last.y - last.h) / 2, edge = box.width - 2;
  const a = `M${ax} ${y0}V${turn}H${g}V${k ? k.y + k.h / 2 : busY}${k ? '' : `H${ox}V${o.y}`}`;
  const b = k ? `M${k.x + k.w} ${k.y + k.h / 2}H${edge}V${busY}H${ox}V${o.y}` : '';
  return { w: box.width, h: box.height, a, b, marks: rowsAt.map((x) => x.y + x.h / 2), g, stop, tone: k ? (r.decision === 'reject' ? 'no' : 'own') : 'ok' };
}
function route(r) {
  const s = $('gate-line'); if (!r) { s.innerHTML = ''; return null; }
  const G = geometry(r); s.setAttribute('viewBox', `0 0 ${G.w} ${G.h}`);
  s.innerHTML = `${P(`M${G.g} ${G.marks[0]}V${G.marks.at(-1)}`, 'idle')}${P(G.a, 'la')}${G.b ? P(G.b, `lb ${G.tone}`) : ''}${G.marks.map((y, i) => `<rect x="${G.g - 4}" y="${y - 4}" width="8" height="8" class="nd ${G.stop < 0 || i < G.stop ? 'ok' : i === G.stop ? G.tone : ''}"/>`).join('')}<circle r="5" class="pk" cx="-20" cy="-20"/>`;
  return G;
}
function travel(r, me, done) {
  const G = route(r), s = $('gate-line'), la = s.querySelector('.la'), lb = s.querySelector('.lb'), pk = s.querySelector('.pk'), nodes = s.querySelectorAll('.nd'), list = $('gate-rows').children;
  const A = la.getTotalLength(), B = lb?.getTotalLength() ?? 0, total = A + B, ms = 1300 + (B ? 300 : 0); let t0;
  root.classList.add('moving'); root.dataset.out = ''; la.style.strokeDasharray = A; if (lb) lb.style.strokeDasharray = B;
  for (const b of root.querySelectorAll('.outs .on')) b.classList.remove('on');
  $('gate-res').innerHTML = '<span>Checking the payment…</span>'; $('gate-act').innerHTML = '';
  const tick = (t) => {
    if (me !== run) return; t0 ??= t; const u = Math.min(1, (t - t0) / ms), e = u < 0.5 ? 2 * u * u : 1 - (-2 * u + 2) ** 2 / 2, d = e * total;
    la.style.strokeDashoffset = Math.max(0, A - d); if (lb) lb.style.strokeDashoffset = Math.max(0, B - Math.max(0, d - A));
    const p = d <= A ? la.getPointAtLength(d) : lb.getPointAtLength(d - A); pk.setAttribute('cx', p.x); pk.setAttribute('cy', p.y);
    const first = la.getPointAtLength(Math.min(d, A)); G.marks.forEach((y, i) => { const hit = d >= A || (first.x < G.g + 1 && first.y >= y - 1); list[i].classList.toggle('seen', hit && (G.stop < 0 || i <= G.stop)); nodes[i].classList.toggle('lit', hit); });
    if (u < 1) return requestAnimationFrame(tick);
    for (const x of list) x.classList.remove('seen'); root.classList.remove('moving'); done(); route(r);
  };
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ input
const change = (o) => { Object.assign(req, o); scenario = null; answer = null; draw(); };
function pick(k) { const s = SCENARIOS[k]; scenario = k; state = { ...fresh(), suspended: !!s.suspended }; req = { agent: s.agent, to: s.to, amount: s.amount, asset: s.asset }; answer = null; draw(true); }
root.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
  if (d.scenario) pick(d.scenario);
  else if (d.agent) { const to = d.agent === 'research' ? 'shop' : 'ops'; about(d.agent); change({ agent: d.agent, to: req.to === 'unknown' ? 'unknown' : to }); }
  else if (d.node) about(d.node);
  else if (d.gate === 'reset') { about(null); pick('approved'); }
  else if (d.gate === 'send') { const r = evaluate(state, req); state = spend(state, req.agent, r.after); answer = 'sent'; redrawAfter(r); }
  else if (d.gate === 'approve') { answer = 'approved'; draw(); $('gate-act').querySelector('button')?.focus(); }
  else if (d.gate === 'decline') { answer = 'declined'; draw(); $('gate-act').querySelector('button')?.focus(); }
  else if (d.gate === 'resume') { state = { ...state, suspended: false }; scenario = null; draw(); $('gate-act').querySelector('button')?.focus(); }
  else if (d.gate === 'again') { answer = null; draw(); $('gate-range').focus(); }
});
/** After a preview payment the budgets change, but the line still shows the payment that was just made. */
function redrawAfter(r) { const keep = answer; answer = null; draw(); answer = keep; const a = state.agents[req.agent], [out, title, text] = verdict(r, a); root.dataset.out = out; for (const b of root.querySelectorAll('.outs button')) b.classList.toggle('on', b.dataset.node === out); ROWS.forEach((x, i) => { const el = $('gate-rows').children[i]; el.className = 'ok'; el.querySelector('.sign').innerHTML = `${mark('ok')}<span>Yes</span>`; }); $('gate-res').innerHTML = `<b>${esc(title)}</b> <span>${esc(text)}</span>`; $('gate-act').innerHTML = '<button class="ghost xs" data-gate="again">Try another payment</button>'; route(r); $('gate-act').querySelector('button').focus(); }
function about(k) { $('gate-about').textContent = k ? ABOUT[k] : 'Select any part of the preview to see what it does.'; for (const b of root.querySelectorAll('[data-node],[data-agent]')) b.classList.toggle('asked', (b.dataset.node ?? b.dataset.agent) === k); }
$('gate-range').addEventListener('input', (e) => change({ amount: String(Number(e.target.value)) }));
$('gate-amt').addEventListener('input', (e) => change({ amount: e.target.value.trim().replace(',', '.') }));
$('gate-to').addEventListener('change', (e) => change({ to: e.target.value }));
$('gate-stop').addEventListener('change', (e) => { state = { ...state, suspended: e.target.checked }; change({}); });
$('gate-asset').addEventListener('change', (e) => { const to = e.target.value, v = Number(req.amount) * (to === 'XLM' ? 5 : 0.2); change({ asset: to, amount: validAmount(req.amount) ? String(Number(v.toFixed(7))) : req.amount }); $('gate-amt').value = req.amount; });
new ResizeObserver(() => { if (!root.classList.contains('moving') && validAmount(req.amount) && answer !== 'sent') route(evaluate(state, req)); }).observe($('gate-flow'));
draw(); let played = false;
new IntersectionObserver((x, o) => { if (x.some((i) => i.isIntersecting) && !played) { played = true; o.disconnect(); if (scenario === 'approved' && !answer) draw(true); } }, { threshold: 0.3 }).observe(root);

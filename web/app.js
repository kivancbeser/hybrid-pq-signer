import { createPasskey, passkeySigner, mldsaSigner, signerScVal, struct, sendOp, invokeAsAccount, view, hex, unhex, NET, TxError, server } from './lib.js';
import { createClient, inspectAccount, planUpgrade, usdPolicyParams, dualLimitParams, planAllowanceChange, planPolicyMigration, budgetResetRisks, V2_ASSETS, corruptSigner, testEvidence, verifyTestEvidence, assertPlanCurrent, revokeApprovalStep, authorizationProfile } from '../sdk/src/index.js';

const S = window.StellarSdk;
const { xdr, Address, Keypair, Operation, nativeToScVal } = S;

// ------------------------------------------------------------------ testnet contracts (deployments/testnet.json)
const C = {
  dualLimitPolicy: 'CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32',
  usdc: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
  testOracle: 'CDR6YHSWFVDL53CD4I37XNEWPLC5ICOEV2Q5TK4DKR2ZJHOVWHND3L5F',
  accountWasm: '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c',
  mldsaVerifier: 'CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF',
  p256Verifier: 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6',
  policy: 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU',
  xlm: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
  reflector: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
};
const CONTRACT_ROWS = [
  ['agent-policy v7: agent limits (default, used by this app)', 'CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML', 'contract'],
  ['agent-brake: emergency stop', 'CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y', 'contract'],
  ['agent-policy v8: experiment for the fee test only', 'CDZ4AGRYPHIW2TQ766I5JRYM75CP7HXCSY57ZX2OEXMHCIYMQD6DFBBN', 'contract'],
  ['ML-DSA verifier (Manatee source, unchanged)', C.mldsaVerifier, 'contract'],
  ['WebAuthn verifier (OpenZeppelin)', C.p256Verifier, 'contract'],
  ['Dual-limit policy v2 (shared USD + per-token caps)', C.dualLimitPolicy, 'contract'],
  ['USD tier policy v1', C.policy, 'contract'],
  ['USDC (Circle testnet token contract)', C.usdc, 'contract'],
  ['Reflector oracle (CEX/DEX, USD)', C.reflector, 'contract'],
  ['XLM (Stellar Asset Contract)', C.xlm, 'contract'],
  ['Smart account Wasm (OZ multisig example v0.8.0)', C.accountWasm, null],
];
const hybridRule = () => st.hybridRuleId ?? 0; // 0 for accounts created on the Dashboard; set for upgraded accounts
const XLM = 1e7;
const ERR = {
  3002: 'The smart account refused: the chosen rule is not satisfied (a required signer is missing, or the rule does not cover this action).',
  3003: 'A signature did not verify.',
  5105: 'The USD policy only lets the passkey alone make token transfers.',
  5106: 'A signer required by the rule is missing.',
  5107: 'Reflector returned no price.',
  5109: 'The Reflector price is too old.',
  5110: 'This payment would exceed the passkey-only USD allowance for the rolling 24 hours. It needs passkey + ML-DSA.',
  5104: 'All rules under one policy must use the same limits.',
  5114: 'This payment would exceed the token\'s own 24-hour cap (dual-limit v2). It needs passkey + ML-DSA.',
  5115: 'The oracle price is outside the policy\'s sanity band: passkey-only payments are refused.',
  10: 'Insufficient token balance.',
};
const TOK = { XLM: C.xlm, USDC: C.usdc };
const SYMOF = { [C.xlm]: 'XLM', [C.usdc]: 'USDC' };
const POLICY_OF = { 1: C.policy, 2: C.dualLimitPolicy };
// Explorer links only for well-formed ids (hash: 64 hex; contract/account: strkey); anything else links nowhere.
const expl = (h) => /^[0-9a-f]{64}$/i.test(String(h)) ? `https://stellar.expert/explorer/testnet/tx/${h}` : '#';
const explC = (c) => /^[CG][A-Z2-7]{55}$/.test(String(c)) ? `https://stellar.expert/explorer/testnet/contract/${c}` : '#';

// ------------------------------------------------------------------ state (testnet demo, this browser only)
const st = JSON.parse(localStorage.getItem('pq-demo-v2') ?? '{}');
const live = { price: null, priceTs: null, budget: null, balance: null, usdc: null, insp: null };
const save = () => {
  localStorage.setItem('pq-demo-v2', JSON.stringify(st));
  // Public addresses only, for the read-only Security Console (it never reads the key store above).
  localStorage.setItem('pq-demo-account', JSON.stringify({ account: st.account ?? null, legacy: st.legacy?.account ?? null }));
};
localStorage.setItem('pq-demo-account', JSON.stringify({ account: st.account ?? null, legacy: st.legacy?.account ?? null }));
const feePayer = () => Keypair.fromSecret(st.feePayerSecret);
// Read-only simulations only need an existing account as source: before setup, use the project's public testnet deployer.
const reader = () => st.feePayerSecret ? feePayer() : { publicKey: () => 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J' };
const passkey = () => passkeySigner(st.passkey, C.p256Verifier);
const pq = () => mldsaSigner(st.mldsaSeed, C.mldsaVerifier);
const ready = () => !!(st.account && st.ruleId);

// ------------------------------------------------------------------ ui helpers
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SHARED_ORIGIN = /\.github\.io$/i.test(location.hostname);
if (SHARED_ORIGIN) document.addEventListener('DOMContentLoaded', () => { const b = document.querySelector('.banner'); if (b) b.textContent += ' · Fallback host (shared github.io origin): scan works; new keys are only created on the primary app'; });
// CSP (no inline styles): elements rendered with data-w get their width set through the CSSOM.
if (!window.__pqWidthObserver) {
  const applyW = (root) => { if (root?.querySelectorAll) for (const e of [root, ...root.querySelectorAll('[data-w]')]) if (e.dataset?.w != null) e.style.width = `${Math.max(0, Math.min(100, Number(e.dataset.w) || 0))}%`; };
  window.__pqWidthObserver = new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) applyW(n); });
  window.__pqWidthObserver.observe(document.documentElement, { childList: true, subtree: true });
  applyW(document.body);
}
// The pay form never submits (was an inline onsubmit handler, removed for CSP).
document.getElementById('form-pay')?.addEventListener('submit', (e) => e.preventDefault());
const usd = (n) => n == null ? '—' : `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const short = (a) => `${a.slice(0, 6)}…${a.slice(-6)}`;
function toast(msg) { const t = $('toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2600); }

function log(kind, html) {
  const ol = $('log'); ol.querySelector('.empty')?.remove();
  const li = document.createElement('li'); li.className = kind;
  li.innerHTML = `<time>${new Date().toLocaleTimeString([], { hour12: false })}</time><span>${html}</span>`;
  ol.prepend(li);
}
const txLink = (h) => `<a href="${expl(h)}" target="_blank" rel="noopener">${esc(String(h).slice(0, 12))}… ↗</a>`;
/** Measured on the submitted transaction: signed envelope size and the fee actually charged. */
// Stored measurement HTML is re-checked against the exact shape meas() produces before it is rendered (review B2-M1).
const MEAS_RE = /^ · <span class="meas">\d+\.\d kB · fee \d+\.\d{4} XLM<\/span>$/;
const meas = (r) => r?.envelopeBytes ? ` · <span class="meas">${(r.envelopeBytes / 1024).toFixed(1)} kB · fee ${(r.feeChargedStroops / 1e7).toFixed(4)} XLM</span>` : '';

/** Turns any failure into {kind, title, detail} for display. */
function describe(e) {
  if (e?.name === 'NotAllowedError') return { kind: 'err', title: 'Passkey prompt cancelled or timed out', detail: 'Nothing was signed or sent.' };
  if (e instanceof TxError) {
    const codes = e.codes.filter((c) => c >= 3000 || c === 10);
    const why = codes.map((c) => `#${c} — ${ERR[c] ?? 'contract error'}`).join(' ') || esc(e.message.slice(0, 200));
    if (e.stage === 'simulation') return { kind: 'rej', title: 'Rejected by the contracts in simulation — not submitted, no fee', detail: why, codes };
    return { kind: 'err', title: 'Submitted transaction failed', detail: `${why}${e.hash ? ' · ' + txLink(e.hash) : ''}`, codes };
  }
  return { kind: 'err', title: 'Error', detail: esc(e?.message ?? e) };
}
function showStatus(kind, title, detail) { const s = $('status'); s.hidden = false; s.className = `status ${kind}`; s.innerHTML = `<b>${title}</b>${detail}`; }

async function busy(btn, fn) {
  btn.disabled = true; btn.classList.add('busy');
  try { return await fn(); } finally { btn.classList.remove('busy'); btn.disabled = false; render(); }
}

// ------------------------------------------------------------------ chain reads
async function refresh() {
  try {
    const p = await view(reader(), C.reflector, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])]);
    live.price = Number(p.price) / 1e14; live.priceTs = Number(p.timestamp);
    if (st.account) {
      const acct = new Address(st.account).toScVal();
      const [x, u, i] = await Promise.all([view(reader(), C.xlm, 'balance', [acct]), view(reader(), C.usdc, 'balance', [acct]).catch(() => 0n),
        inspectAccount(sdk(), st.account, { token: C.xlm, approvals: false })]);
      live.balance = Number(x) / XLM; live.usdc = Number(u) / 1e7;
      applyInspection(i);
    }
  } catch (e) { console.warn('refresh', e); }
  render();
}

/** Derives the dashboard's policy state from the chain (the inspection), never from local storage alone. */
function applyInspection(i) {
  if (!i?.supported) return;
  live.insp = i;
  const allowance = i.scan.results.filter((r) => r.level !== 'inactive' && r.rule.context_type[0] === 'CallContract' && r.rule.policies.some((p) => p === C.policy || p === C.dualLimitPolicy));
  const rules = {}; let version = null;
  for (const { rule } of allowance) { rules[rule.context_type[1]] = rule.id; version = rule.policies.includes(C.dualLimitPolicy) ? (version === 1 ? 'mixed' : 2) : (version === 2 ? 'mixed' : 1); }
  const hy = i.rules.find((r) => r.context_type[0] === 'Default' && r.signers.length === 2 && !r.policies.length && r.valid_until == null);
  st.rules = rules; st.ruleId = rules[C.xlm] ?? null; st.policyVersion = version; if (hy) st.hybridRuleId = hy.id; save();
  const cx = st.ruleId != null ? i.trust.policyConfigs[st.ruleId] : null;
  live.budget = cx?.budget ? { limit: cx.budget.dailyLimitUsd, spent: cx.budget.spentUsd, clearsAt: cx.budget.clearsAt } : null;
}

// ------------------------------------------------------------------ render
function render() {
  const has = !!st.account;
  $('onboard').hidden = has;
  $('acct').textContent = has ? st.account : '—';
  $('btn-copy').disabled = !has;
  $('lnk-acct').setAttribute('aria-disabled', String(!has)); if (has) $('lnk-acct').href = explC(st.account);
  $('acct-state').textContent = has ? 'active · testnet' : 'not created'; $('acct-state').className = `pill ${has ? 'on' : ''}`;
  $('bal-xlm').textContent = live.balance == null ? '—' : `${live.balance.toLocaleString(undefined, { maximumFractionDigits: 2 })} XLM`;
  $('bal-usd').textContent = live.balance != null && live.price ? `≈ ${usd(live.balance * live.price)}` : '';
  $('price').textContent = live.price ? `$${live.price.toFixed(4)}` : '—';
  $('price-age').textContent = live.priceTs ? `Reflector · ${new Date(live.priceTs * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} (${Math.max(0, Math.round((Date.now() / 1000 - live.priceTs) / 60))} min ago)` : '';
  $('sig-passkey').classList.toggle('on', !!st.passkey);
  $('sig-passkey-t').textContent = st.passkey ? `secp256r1 · WebAuthn · key ${st.passkey.publicKey.slice(2, 10)}… · on this device` : 'secp256r1 · WebAuthn · not created';
  $('sig-pq').classList.toggle('on', !!st.mldsaSeed);
  $('sig-pq-t').textContent = st.mldsaSeed ? `post-quantum · key hash ${hex(pq().keyData).slice(0, 8)}… · demo: browser storage` : 'post-quantum · not created';

  const b = live.budget;
  const ver = st.policyVersion;
  $('pol-state').textContent = ver === 'mixed' ? 'v1 + v2 mixed · review' : ready() ? `v${ver} active` : has ? 'not enabled' : 'inactive';
  $('pol-state').className = `pill ${ver === 'mixed' ? 'warn' : ready() ? 'on' : has ? 'warn' : ''}`;
  $('hybrid-rule-id').textContent = hybridRule();
  renderPolicyDetails();
  $('pol-used').textContent = b ? usd(b.spent) : '—';
  $('pol-left').textContent = b ? usd(Math.max(0, b.limit - b.spent)) : '—';
  $('pol-limit').textContent = b ? usd(b.limit) : '—';
  const pct = b ? Math.min(100, (b.spent / b.limit) * 100) : 0;
  $('meter-fill').style.width = `${pct}%`; $('meter').setAttribute('aria-valuenow', String(Math.round(pct))); $('meter-fill').classList.toggle('hi', pct > 80);
  if (b?.clearsAt) $('pol-window').innerHTML = `The contract enforces a <b>rolling 24-hour window</b>: each payment counts for exactly 24 hours. Every current spend has left the window at <b>${fmtT(b.clearsAt)}</b>.`;
  syncPolicyForm();

  renderPreview();
  renderScenarios();
}

const fmtT = (t) => new Date(t * 1000).toLocaleString([], { weekday: 'short', hour: '2-digit', minute: '2-digit' });
const selVersion = () => Number(document.querySelector('input[name=pv]:checked')?.value ?? 2);
const cfgOf = (token) => st.rules?.[token] != null ? live.insp?.trust.policyConfigs[st.rules[token]] : null;

function renderPolicyDetails() {
  const ver = st.policyVersion, sel = selVersion();
  $('card-policy').classList.toggle('v1', sel === 1);
  $('pol-ver').textContent = ver ? `· policy v${ver === 'mixed' ? '1 + v2 (limits add up)' : ver}${ver === 2 ? ' · shared by every token' : ''}` : '';
  // per-token caps
  const rows = [C.xlm, C.usdc].map((t) => {
    const c = cfgOf(t), sym = SYMOF[t];
    if (!c) return `<div class="tl"><span>${sym}</span><span class="fine">${st.rules?.[t] == null ? 'no passkey-only rule: every payment needs ML-DSA' : 'reading…'}</span><b></b></div>`;
    if (!c.units) return `<div class="tl"><span>${sym}</span><span class="fine">v1: no token cap, USD allowance only</span><b></b></div>`;
    const pct = Math.min(100, (c.units.spent / c.units.limit) * 100);
    return `<div class="tl"><span>${sym} cap</span><div class="meter" role="progressbar" aria-label="${sym} cap used" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><div class="${pct > 80 ? 'hi' : ''}" data-w="${pct}"></div></div><b>${(c.units.limit - c.units.spent).toLocaleString()} / ${c.units.limit} ${sym} left</b></div>`;
  }).join('');
  $('tok-limits').innerHTML = st.account ? rows : '';
  // oracle health, from the policy's own configuration (age limit, band) when installed
  const oh = [C.xlm, C.usdc].map((t) => {
    const c = cfgOf(t), sym = SYMOF[t];
    if (!c?.price) return t === C.xlm && live.price ? `<span class="o">XLM ${live.price.toFixed(4)} USD · Reflector · ${Math.max(0, Math.round(Date.now() / 1000 - live.priceTs))} s old</span>` : '';
    const fresh = c.price.ageSeconds <= c.config.maxPriceAge, band = c.config.priceBandUsd;
    return `<span class="o">${sym} ${c.price.usd.toFixed(4)} USD · <span class="pill ${fresh ? 'on' : 'bad'}">${c.price.ageSeconds} s old · max ${c.config.maxPriceAge} s</span>${band ? ` · band ${band.join('–')} <span class="pill ${c.price.inBand ? 'on' : 'bad'}">${c.price.inBand ? 'in band' : 'OUT: refused'}</span>` : ''}</span>`;
  }).join('');
  $('oracle-health').innerHTML = oh;
  // rules
  const ruleRows = Object.entries(st.rules ?? {}).map(([t, id]) => `<div><span class="tag pk">Rule <i>${esc(id)}</i> · ${SYMOF[t] ?? esc(short(t))} transfers</span> Passkey only · ${cfgOf(t)?.units ? 'within the shared USD allowance <b>and</b> the token cap' : 'within the USD allowance'}</div>`).join('');
  $('pol-rules').innerHTML = `<div><span class="tag pq">Rule <i id="hybrid-rule-id">${esc(hybridRule())}</i> · Default</span> Passkey <b>+</b> ML-DSA · anything, incl. admin &amp; upgrades</div>${ruleRows}`;
  // action button + migration / limit-change status
  const has = !!st.account;
  $('btn-limit').disabled = !has || ver === 'mixed';
  $('btn-limit').textContent = !ready() ? `Enable v${sel} · hybrid sign` : ver === 1 && sel === 2 ? 'Migrate to v2 · hybrid sign' : ver === 2 && sel === 1 ? 'v1 not offered for v2 accounts' : 'Change limits · hybrid sign';
  if (ver === 2 && sel === 1) $('btn-limit').disabled = true;
  const mig = $('mig'); mig.hidden = !ready() || !live.insp;
  if (!mig.hidden) {
    const ids = Object.values(st.rules ?? {});
    const risks = budgetResetRisks(live.insp, ids);
    const when = Math.max(0, ...risks.map((r) => r.clearsAt ?? 0));
    const action = ver === 1 ? 'Migration to v2' : 'Changing limits';
    mig.className = `mig ${risks.length ? 'warn' : 'ok'}`;
    mig.innerHTML = ver === 'mixed' ? '<b>v1 and v2 rules are both active:</b> their limits add up. Remove the v1 rule (Scan &amp; upgrade shows it).'
      : risks.length ? `<b>${action}: waiting.</b> The current policy holds spends from the last 24 h; replacing its rules would erase that history and grant a fresh full allowance. Available after <b>${when ? fmtT(when) : 'the budget can be read'}</b>.`
      : `<b>${action}: available.</b> No spends in the last 24 h, so nothing is reset.${ver === 1 ? ' v1 keeps working until you choose to migrate; nothing is migrated automatically.' : ''}`;
  }
  $('cap-usdc').disabled = !$('en-usdc').checked;
}

/** Shows the account's ON-CHAIN limits in the form (until the user edits it). */
let formEdited = false;
function syncPolicyForm() {
  if (formEdited || !live.insp || !st.policyVersion || st.policyVersion === 'mixed') return;
  const cx = cfgOf(C.xlm), cu = cfgOf(C.usdc);
  if (live.budget) $('limit').value = live.budget.limit;
  if (cx?.units) $('cap-xlm').value = cx.units.limit;
  $('en-usdc').checked = !!cu; if (cu?.units) $('cap-usdc').value = cu.units.limit;
  const r = document.querySelector(`input[name=pv][value="${st.policyVersion}"]`); if (r && !r.dataset.touched) r.checked = true;
  $('cap-usdc').disabled = !$('en-usdc').checked;
}

function quote() {
  const amt = Number($('amount').value), sym = $('asset').value, token = TOK[sym];
  const c = cfgOf(token), px = c?.price?.usd ?? (sym === 'XLM' ? live.price : null);
  if (!(amt > 0) || !px) return null;
  const val = amt * px;
  const left = live.budget ? Math.max(0, live.budget.limit - live.budget.spent) : null;
  const unitsLeft = c?.units ? c.units.limit - c.units.spent : Infinity;
  const stale = c?.price && (c.price.ageSeconds > c.config.maxPriceAge || c.price.inBand === false);
  const capped = amt > unitsLeft;
  return { amt, sym, token, val, left, unitsLeft, capped, stale, rule: st.rules?.[token], hybrid: st.rules?.[token] == null || left == null || val > left || capped || !!stale };
}

function renderPreview() {
  const q = quote();
  $('pv-usd').textContent = q ? `${q.amt} ${q.sym} ≈ ${usd(q.val)}` : '—';
  const noUsdc = $('asset').value === 'USDC' && !(live.usdc > 0);
  const enabled = ready() && !!q && !noUsdc;
  $('btn-send').disabled = !enabled; $('btn-force-pk').disabled = !enabled;
  if (!ready()) { $('pv-body').textContent = st.account ? 'Enable the security policy to see how this payment would be authorized.' : 'Create an account and enable the policy to see how this payment would be authorized.'; return; }
  if (noUsdc) { $('pv-body').innerHTML = '<span class="mode hy">USDC</span><br>This account holds no testnet USDC. Send Circle testnet USDC to its address first; the recipient needs a USDC trustline too.'; return; }
  if (!q) { $('pv-body').textContent = 'Enter an amount.'; return; }
  const why = q.rule == null ? `there is no passkey-only rule for ${q.sym}`
    : q.stale ? 'the oracle price is stale or outside the policy band (the policy fails closed)'
    : q.capped ? `${q.amt} ${q.sym} is more than the ${q.unitsLeft.toLocaleString()} ${q.sym} left under the token's own cap`
    : `${usd(q.val)} is more than the ${usd(q.left)} left in the shared USD allowance`;
  $('pv-body').innerHTML = q.hybrid
    ? `<span class="mode hy">⬢ Passkey + ML-DSA required</span><br>${why}, so this payment uses <b>rule ${esc(hybridRule())}</b> (passkey + ML-DSA): Touch ID, then the ML-DSA-44 key signs the same authorization.`
    : `<span class="mode pk">● Passkey only</span><br>${usd(q.val)} fits in the ${usd(q.left)} shared USD allowance${Number.isFinite(q.unitsLeft) ? ` and the ${q.unitsLeft.toLocaleString()} ${q.sym} cap` : ''}, so <b>rule ${esc(q.rule)}</b> applies: one Touch ID. The policy re-prices it on-chain with Reflector and records it for 24 hours. Not post-quantum protected.`;
  $('btn-send').textContent = q.hybrid ? 'Authorize with passkey + ML-DSA' : 'Authorize with passkey';
}

// ------------------------------------------------------------------ actions
async function setup() {
  if (!window.PublicKeyCredential) throw new Error('This browser does not support passkeys (WebAuthn).');
  // Shared origin (review B-F5): every github.io project page of the same owner shares this origin's storage and
  // passkey RP ID. No NEW keys are created there; an account already created there keeps working (nothing is deleted).
  if (SHARED_ORIGIN && !st.account) throw new Error('New demo keys are not created on the shared github.io origin. Use the primary app at https://hybrid-pq-signer.vercel.app/ (existing accounts here keep working).');
  if (!st.feePayerSecret) {
    const kp = Keypair.random();
    log('', 'Funding a throwaway testnet fee payer with Friendbot…');
    const r = await fetch(`${NET.friendbot}?addr=${kp.publicKey()}`);
    if (!r.ok) throw new Error('Friendbot did not fund the fee payer. Try again in a minute.');
    st.feePayerSecret = kp.secret(); save();
  }
  if (!st.passkey) {
    log('', 'Creating a passkey — confirm with Touch ID.');
    st.passkey = await createPasskey(); save();
    log('ok', 'Passkey created on this device.');
  }
  if (!st.mldsaSeed) { st.mldsaSeed = hex(crypto.getRandomValues(new Uint8Array(32))); save(); log('ok', 'ML-DSA-44 key generated (demo: kept in this browser).'); }
  if (!st.account) {
    log('', 'Deploying the OpenZeppelin smart account (rule 0 = passkey + ML-DSA)…');
    const op = Operation.createCustomContract({
      address: new Address(feePayer().publicKey()), wasmHash: unhex(C.accountWasm), salt: crypto.getRandomValues(new Uint8Array(32)),
      constructorArgs: [xdr.ScVal.scvVec([signerScVal(passkey()), signerScVal(pq())]), xdr.ScVal.scvMap([])],
    });
    const r = await sendOp(feePayer(), op);
    st.account = S.scValToNative(r.result); save();
    log('ok', `Smart account deployed · ${txLink(r.hash)}`);
    const f = await sendOp(feePayer(), Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer',
      args: [new Address(feePayer().publicKey()).toScVal(), new Address(st.account).toScVal(), nativeToScVal(BigInt(100 * XLM), { type: 'i128' })] }));
    log('ok', `Funded with 100 test XLM · ${txLink(f.hash)}`);
  }
  await refresh();
}

const asAccount = (o) => invokeAsAccount({ feePayer: feePayer(), account: st.account, onStep: (s) => log('', s), ...o });

/** Target limits from the form, as SDK params. v2: shared USD + per-token caps; v1: USD only, XLM only. */
/** Conservative default passkey-only allowance for the testnet demo (USD per rolling 24 h); changing it is an explicit user action. */
const DEFAULT_LIMIT_USD = 2;
function targetPolicy(version) {
  const usdLimit = Number($('limit').value);
  if (!(usdLimit > 0)) throw new Error('Enter a positive USD allowance.');
  if (usdLimit > DEFAULT_LIMIT_USD && !confirm(`Set the passkey-only allowance to ${usdLimit} USD per 24 h? The demo default is ${DEFAULT_LIMIT_USD} USD. Within this amount a stolen passkey alone can spend every 24 hours, without ML-DSA.`)) throw new Error('Allowance change cancelled.');
  if (version === 1) return { policy: C.policy, dailyLimitUsd: usdLimit, tokens: [{ token: C.xlm, params: usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: usdLimit }) }] };
  const t = [['XLM', Number($('cap-xlm').value)]];
  if ($('en-usdc').checked) t.push(['USDC', Number($('cap-usdc').value)]);
  return { policy: C.dualLimitPolicy, dailyLimitUsd: usdLimit, tokens: t.map(([sym, cap]) => {
    if (!(cap > 0)) throw new Error(`Enter a positive ${sym} cap.`);
    const a = V2_ASSETS[sym];
    return { token: a.token, dailyLimitUnits: cap, params: dualLimitParams({ oracle: C.reflector, token: a.token, asset: sym, dailyLimitUsd: String(usdLimit), dailyLimitUnits: String(cap), priceBandUsd: a.band }) };
  }) };
}
const inspectNow = async () => { const i = await inspectAccount(sdk(), st.account, { token: C.xlm, approvals: false }); applyInspection(i); return i; };

/** Enable, change limits, or migrate v1 -> v2 (only on the user's click). Every step is planned from the chain,
 *  re-checked right before signing (rules unchanged, budget-reset guard), and needs passkey + ML-DSA. */
async function applyPolicy() {
  const sel = selVersion();
  let i = await inspectNow();
  if (st.policyVersion === 2 && sel === 1) throw new Error('Moving a v2 account back to v1 is not offered.');
  const target = targetPolicy(sel);
  const migrate = st.policyVersion === 1 && sel === 2;
  if (migrate && !confirm('Migrate this account from policy v1 to v2?\n\n1. The v1 allowance rule is removed first (passkey alone can then move nothing).\n2. The v2 rule is added with the limits shown.\n\nEach step needs Touch ID + ML-DSA. The v1 spending history is not carried over, so this is only allowed while the v1 window is empty.')) return;
  for (let n = 0; n < 8; n++) {
    let step;
    const xlmOnV2 = i.rules.some((r) => r.policies.includes(C.dualLimitPolicy) && r.context_type[1] === C.xlm);
    if (migrate && !xlmOnV2) {
      // resume: after the v1 removal landed, the add re-reads v1's spend events (no reset through a late spend).
      [step] = planPolicyMigration(i, { passkey: passkey(), mldsa: pq(), token: C.xlm, toPolicy: C.dualLimitPolicy, params: target.tokens[0].params, resume: true, fromPolicy: C.policy });
    } else {
      [step] = planAllowanceChange(i, { passkey: passkey(), mldsa: pq(), ...target });
    }
    if (!step) break;
    await assertPlanCurrent(sdk(), st.account, step, { token: C.xlm });
    log('', `${step.note} — confirm with Touch ID; the ML-DSA key then signs.`);
    const r = await asAccount({ contractId: step.contractId, fn: step.fn, args: step.args, signers: [passkey(), pq()], ruleIds: step.ruleIds });
    log('ok', `${step.step}: done with passkey + ML-DSA · ${txLink(r.hash)}${meas(r)}`);
    i = await inspectNow();
  }
  const sym = target.tokens.map((t) => `${SYMOF[t.token]}${t.dailyLimitUnits ? ` cap ${t.dailyLimitUnits}` : ''}`).join(', ');
  formEdited = false;
  log('ok', `Policy v${sel} active: ${usd(target.dailyLimitUsd)} shared per rolling 24 h with the passkey alone${sel === 2 ? ` · ${sym}` : ''}.`);
  await refresh();
}

/** Sends `amountXlm`; returns {ok, hash} or {ok:false, ...describe()} without throwing. */
async function pay(amountXlm, hybrid, to, sym = 'XLM') {
  const token = TOK[sym];
  const dest = (to || $('to').value.trim() || feePayer().publicKey());
  try { new Address(dest); } catch { return { ok: false, kind: 'err', title: 'Invalid recipient', detail: 'Use a G… or C… address.' }; }
  const mode = hybrid ? 'passkey + ML-DSA' : 'passkey only';
  log('', `Paying ${amountXlm} ${sym} with ${mode} — confirm with Touch ID${hybrid ? '; the ML-DSA key then signs' : ''}.`);
  try {
    const rule = hybrid ? hybridRule() : (st.rules?.[token] ?? st.ruleId);
    const r = await asAccount({ contractId: token, fn: 'transfer', signers: hybrid ? [passkey(), pq()] : [passkey()], ruleIds: [rule],
      args: [new Address(st.account).toScVal(), new Address(dest).toScVal(), nativeToScVal(BigInt(Math.round(amountXlm * XLM)), { type: 'i128' })] });
    log('ok', `Sent ${amountXlm} ${sym} with ${mode} · ${txLink(r.hash)}${meas(r)}`);
    return { ok: true, hash: r.hash, r };
  } catch (e) {
    const d = describe(e); log(d.kind, `${d.title}: ${d.detail}`);
    return { ok: false, ...d };
  } finally { refresh(); }
}

async function sendFromForm(forcePasskey) {
  const q = quote(); if (!q) return;
  const hybrid = forcePasskey ? false : q.hybrid;
  showStatus('', 'Waiting for authorization…', hybrid ? 'Confirm with Touch ID. The ML-DSA key signs right after.' : 'Confirm with Touch ID.');
  const r = await pay(q.amt, hybrid, undefined, q.sym);
  if (r.ok) showStatus('ok', `Submitted and confirmed with ${hybrid ? 'passkey + ML-DSA' : 'the passkey alone'}`, `${q.amt} ${q.sym} ≈ ${usd(q.val)} · ${txLink(r.hash)}${meas(r.r)}`);
  else showStatus(r.kind, r.title, r.detail);
}

// ------------------------------------------------------------------ guided demo
const SC = [
  { id: 'low', title: 'Low-value payment with the passkey alone', expect: 'Submitted · one Touch ID · counted against the allowance',
    amount: () => Math.max(1, round1(leftXlm() * 0.3)),
    run: async (a) => { const r = await pay(a, false); return [r.ok, r.ok ? `Submitted · ${txLink(r.hash)}` : `${r.title}: ${r.detail}`]; } },
  { id: 'high-pk', title: 'High-value payment with the passkey alone', expect: () => `Rejected in simulation with ${v2() ? '#5110 or #5114' : '#5110'} · not submitted`,
    amount: () => round1(Math.min((live.budget.limit * 1.5) / live.price, live.balance * 0.4)),
    run: async (a) => { const r = await pay(a, false); const ok = !r.ok && (r.codes?.includes(5110) || r.codes?.includes(5114)); return [ok, r.ok ? `Unexpectedly submitted ${txLink(r.hash)}` : `${r.title}: ${r.detail}`]; } },
  { id: 'unit-cap', v2: true, title: 'v2 · Within the USD allowance but above the XLM cap', expect: 'Rejected in simulation with #5114 · the token cap holds even when the USD value fits',
    amount: () => { const c = cfgOf(C.xlm); return c?.units ? round1(c.units.limit - c.units.spent + 1) : null; },
    available: () => { const c = cfgOf(C.xlm); return !!c?.units && (c.units.limit - c.units.spent + 1) * live.price < leftUsd(); },
    run: async (a) => { const r = await pay(a, false); const ok = !r.ok && r.codes?.includes(5114); return [ok, r.ok ? `Unexpectedly submitted ${txLink(r.hash)}` : `${r.title}: ${r.detail}`]; } },
  { id: 'high-hy', title: 'Same high-value payment with passkey + ML-DSA', expect: 'Submitted · Touch ID + ML-DSA · does not use the allowance',
    amount: () => round1(Math.min((live.budget.limit * 1.5) / live.price, live.balance * 0.4)),
    run: async (a) => { const r = await pay(a, true); return [r.ok, r.ok ? `Submitted · ${txLink(r.hash)}` : `${r.title}: ${r.detail}`]; } },
  { id: 'split', title: 'Splitting a payment into smaller passkey-only ones', expect: 'First part submitted, second rejected (#5110 / #5114): the limits are cumulative',
    amount: () => Math.max(0.5, round1(leftXlm() * 0.6)),
    run: async (a) => {
      const r1 = await pay(a, false);
      if (!r1.ok) return [false, `First part failed: ${r1.title}: ${r1.detail}`];
      const r2 = await pay(a, false);
      const ok = !r2.ok && (r2.codes?.includes(5110) || r2.codes?.includes(5114));
      return [ok, `Part 1 submitted ${txLink(r1.hash)} · Part 2: ${r2.ok ? `unexpectedly submitted ${txLink(r2.hash)}` : `${r2.title} ${r2.detail}`}`];
    } },
  { id: 'admin', title: 'Removing the security rule with the passkey alone', expect: 'Rejected in simulation with #3002 · admin changes need ML-DSA too',
    amount: () => null,
    run: async () => {
      log('', 'Trying to remove the policy rule with the passkey alone — confirm with Touch ID.');
      try {
        const r = await asAccount({ contractId: st.account, fn: 'remove_context_rule', args: [xdr.ScVal.scvU32(st.ruleId)], signers: [passkey()], ruleIds: [st.ruleId] });
        log('err', `Unexpectedly submitted ${txLink(r.hash)}`); return [false, `Unexpectedly submitted ${txLink(r.hash)}`];
      } catch (e) { const d = describe(e); log(d.kind, `${d.title}: ${d.detail}`); return [d.codes?.includes(3002), `${d.title}: ${d.detail}`]; }
    } },
];
const round1 = (x) => Math.round(x * 10) / 10;
const leftUsd = () => Math.max(0, live.budget.limit - live.budget.spent);
const v2 = () => st.policyVersion === 2;
/** XLM the passkey alone can still move: the tighter of the USD allowance and (v2) the XLM cap. */
const leftXlm = () => { const c = cfgOf(C.xlm); return Math.min(leftUsd() / live.price, c?.units ? c.units.limit - c.units.spent : Infinity); };
// Only pass/fail flags are persisted (review B2-M1); the result HTML lives in memory for this page load.
const scState = Object.fromEntries(Object.entries((() => { try { return JSON.parse(sessionStorage.getItem('pq-sc') ?? '{}'); } catch { return {}; } })())
  .filter(([, v]) => v && typeof v.pass === 'boolean').map(([k, v]) => [k, { pass: v.pass, html: v.pass ? '<b class="ok-text">As expected</b> (earlier in this tab).' : '<b class="bad-text">Not as expected</b> (earlier in this tab).' }]));

function renderScenarios() {
  const ok = ready() && live.budget && live.price;
  $('demo-gate').hidden = !!ok;
  $('scenarios').innerHTML = SC.filter((s) => !s.v2 || v2()).map((s, i) => {
    const a = ok ? s.amount() : null; const res = scState[s.id];
    const avail = !s.available || (ok && s.available());
    const amt = a == null ? '' : ` · ${a} XLM ≈ ${usd(a * live.price)}`;
    return `<li class="card scenario ${res ? (res.pass ? 'pass' : 'fail') : ''}" data-id="${s.id}">
      <div class="n">${res ? (res.pass ? '✓' : '✗') : i + 1}</div>
      <div><h3>${s.title}</h3><p class="expect">Expected: ${typeof s.expect === 'function' ? s.expect() : s.expect}${amt}${avail ? '' : ' · not applicable with the current limits'}</p></div>
      <button class="secondary" data-run="${s.id}" ${ok && avail ? '' : 'disabled'}>${res ? 'Run again' : 'Run'}</button>
      <div class="res">${res ? res.html : ''}</div></li>`;
  }).join('');
}

document.addEventListener('click', async (e) => {
  const id = e.target?.dataset?.run; if (!id) return;
  const s = SC.find((x) => x.id === id);
  await refresh();
  const a = s.amount();
  await busy(e.target, async () => {
    const [pass, html] = await s.run(a);
    scState[id] = { pass, html: `${pass ? '<b class="ok-text">As expected.</b>' : '<b class="bad-text">Not as expected.</b>'} ${html}` };
    sessionStorage.setItem('pq-sc', JSON.stringify(Object.fromEntries(Object.entries(scState).map(([k, v]) => [k, { pass: v.pass }]))));
  });
  await refresh();
});

// ------------------------------------------------------------------ scan & upgrade (SDK)
const KNOWN = { [C.mldsaVerifier]: 'ML-DSA-44 (post-quantum)', [C.p256Verifier]: 'passkey (WebAuthn P-256)', [C.policy]: 'USD tier policy v1 (this project)', [C.dualLimitPolicy]: 'dual-limit policy v2 (this project)', [C.xlm]: 'XLM token', [C.usdc]: 'USDC token (Circle testnet)', [C.reflector]: 'Reflector oracle', [C.testOracle]: 'TEST-ONLY settable oracle (untrusted)' };
const name = (a) => KNOWN[a] ?? short(a);
const ctxLabel = (t, acct) => t[0] === 'Default' ? 'Default · any action, incl. admin' : t[0] === 'CallContract' ? (t[1] === acct ? 'calls to the account itself · admin' : `calls to ${name(t[1])}`) : 'contract creation';
const LEVEL = { protected: ['good', 'Needs ML-DSA'], capped: ['good', 'Limited by allowance'], unprotected: ['bad', 'Unprotected'], review: ['warn', 'Needs review'], inactive: ['', 'Expired'] };
const sdk = () => createClient({ readSource: reader().publicKey() });
const COMPAT = { tested: ['good', 'OZ stellar-accounts 0.8.0 · tested'], 'interface-match': ['warn', 'OZ-compatible interface · untested code'], unknown: ['warn', 'account code unreadable'] };

async function scanOnChain(addr, { approvals = { timeBudgetMs: 12000 }, onProgress, onQuick, signal } = {}) {
  const fix = (i) => { if (!i.supported) throw new Error(`Unsupported: ${i.reason}`); i.balanceXlm = Number(i.balance) / XLM; return i; };
  return fix(await inspectAccount(sdk(), addr, { token: C.xlm, approvals, onProgress, signal, onQuick: onQuick && ((q) => onQuick(fix(q))) }));
}
const SYM = { [C.xlm]: 'XLM', [C.usdc]: 'USDC' };
const OVERALL = {
  protected: ['good', 'Protected', 'Every authorization rule needs ML-DSA or is limited, and the approval history was fully checked.'],
  partial: ['warn', 'Rules protected · approvals not fully checked', 'The account\'s own rules are protected. External token approvals were searched only partly (or not at all), so complete account security is NOT established.'],
  review: ['warn', 'Review required', 'Protection could not be established.'],
  unprotected: ['bad', 'Not protected', 'A classical key alone can still act without limits.'],
};
const AUTH = { protected: ['good', 'protected'], review: ['warn', 'needs review'], unprotected: ['bad', 'unprotected'] };
const COVER = { none: ['warn', 'not searched (quick scan)'], partial: ['warn', 'recent history only'], complete: ['good', 'complete'] };
function policyHtml(id, c) {
  const v = c.version ? `v${c.version}` : '';
  const sym = SYM[c.config?.token] ?? (c.config ? short(c.config.token) : '');
  const parts = [c.ok ? '<span class="pill good">configuration valid</span>' : `<span class="pill bad">invalid</span> ${esc(c.problems.join('; '))}`];
  if (c.budget) parts.push(`${c.version === 2 ? 'shared ' : ''}USD limit ${c.budget.dailyLimitUsd} / 24 h · <b>${(c.budget.dailyLimitUsd - c.budget.spentUsd).toFixed(2)} USD left</b>${c.budget.rules > 1 ? ` (shared by ${c.budget.rules} rules)` : ''}`);
  if (c.units) parts.push(`${esc(sym)} cap ${esc(c.units.limit)} / 24 h · <b>${(c.units.limit - c.units.spent).toLocaleString()} ${esc(sym)} left</b>`);
  if (c.price) {
    const fresh = c.price.ageSeconds <= c.config.maxPriceAge;
    parts.push(`oracle ${c.price.usd.toFixed(4)} USD <span class="pill ${fresh ? 'good' : 'bad'}">${c.price.ageSeconds} s old · max ${c.config.maxPriceAge} s</span>`);
    if (c.config.priceBandUsd) parts.push(`band ${c.config.priceBandUsd.join('–')} USD <span class="pill ${c.price.inBand ? 'good' : 'bad'}">${c.price.inBand ? 'in band' : 'OUT of band: payments refused'}</span>`);
  }
  const exp = c.notes.some((n) => /experimental/.test(n)) ? ' <span class="pill warn">experimental</span>' : '';
  return `<li>Rule ${esc(id)} · ${esc(sym)} allowance (policy ${v})${exp}: ${parts.join(' · ')}</li>`;
}
/** Which rule would authorize `amount` of `token` now: an estimate from the scan; the chain decides. */
function previewAuth(i, token, amount) {
  const capped = i.scan.results.filter((r) => r.level === 'capped' && r.rule.context_type[1] === token);
  if (!capped.length) return ['warn', `No allowance rule for ${SYM[token] ?? 'this token'}: every payment needs passkey + ML-DSA.`];
  for (const r of capped) {
    const c = i.trust.policyConfigs[r.rule.id];
    if (!c?.ok || !c.price) return ['warn', `Rule ${esc(r.rule.id)}: configuration or price unavailable — the policy fails closed, so passkey + ML-DSA is needed.`];
    if (c.price.ageSeconds > c.config.maxPriceAge || c.price.inBand === false) return ['warn', `Rule ${esc(r.rule.id)}: oracle price is stale or out of band — passkey-only payments are refused now; passkey + ML-DSA is needed.`];
    const usd = amount * c.price.usd, left = c.budget.dailyLimitUsd - c.budget.spentUsd;
    const unitsLeft = c.units ? c.units.limit - c.units.spent : Infinity;
    if (amount <= unitsLeft && usd <= left) return ['good', `≈${usd.toFixed(2)} USD fits (${left.toFixed(2)} USD${c.units ? ` and ${unitsLeft} ${SYM[token]}` : ''} left): <b>passkey alone</b> via rule ${esc(r.rule.id)}. Not post-quantum protected.`];
    return ['', `≈${usd.toFixed(2)} USD${amount > unitsLeft ? ` exceeds the ${SYM[token]} unit cap (${unitsLeft} left)` : ` exceeds the ${left.toFixed(2)} USD left`}: needs <b>passkey + ML-DSA</b>.`];
  }
}

/** What can act on this account, by category, with the configured limits (descriptive, never a safety verdict). */
const AGENT_POLICIES = ['CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML', 'CCVIARDN7RA7IUEIQOZLEYPYDZC4RVXCRXNMI7KL2M2YULSQOCX2NKXF']; // agent-policy v7, v6
const AGENT_BRAKE = 'CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y';
const PROFILE_CLS = { hybrid: 'good', 'passkey-limited': 'warn', agent: 'warn', approvals: 'warn', unverified: 'warn', inert: 'warn', emergency: 'warn', 'unlimited-classical': 'bad', unsupported: 'bad' };
function profileHtml(i) {
  const p = authorizationProfile(i, { agentPolicies: AGENT_POLICIES, ruleBoundAgentPolicies: AGENT_POLICIES, agentBrakes: [AGENT_BRAKE] });
  return `<div class="profile"><h3>Who can act on this account</h3><ul>${p.map((c) => `<li><span class="pill ${PROFILE_CLS[c.key] ?? ''}">${esc(c.title)}</span>
    <ul class="fine">${c.details.map((d) => `<li>${esc(d).replace(/\b[CG][A-Z2-7]{55}\b/g, (x) => esc(name(x)))}</li>`).join('')}<li><b>Risk:</b> ${esc(c.risk)}</li></ul></li>`).join('')}</ul>
    <p class="fine">Limits are shown as configured on-chain. No amount makes an account safe in general: decide whether these limits fit your use.</p></div>`;
}
function scanHtml(i) {
  const { scan } = i;
  const head = OVERALL[scan.status];
  const pc = Object.entries(i.trust?.policyConfigs ?? {}).map(([id, c]) => policyHtml(id, c)).join('');
  const ap = i.approvals, cov = COVER[scan.approvals.coverage];
  const apHtml = `<li>External token approvals: <span class="pill ${cov[0]}">${cov[1]}</span> ${!ap ? '— run a <b>deep scan</b> to search them.' : ap.active.length ? `<b>${ap.active.length} active</b>: ${ap.active.map((a) => `${esc(short(a.spender))} may move ${(Number(a.amount) / XLM).toLocaleString()} ${esc(name(a.token))} with no signature from this account${i.account === st.legacy?.account && st.legacy?.hybridRuleId != null ? ` <button class="secondary sm" data-revoke="${esc(a.token)}|${esc(a.spender)}">Revoke (Touch ID + ML-DSA)</button>` : ''}`).join(', ')}` : `none active in ledgers ${ap.fromLedger ?? '–'}–${ap.toLedger ?? '–'}`}</li>`;
  const tokens = [...new Set(scan.results.filter((r) => r.level === 'capped').map((r) => r.rule.context_type[1]))].filter((t) => SYM[t]);
  const prev = tokens.length ? `<form class="inline preview" data-preview><label>Authorization preview<input type="number" min="0" step="any" value="5" name="amt" aria-label="amount"></label><select name="tok" aria-label="token">${tokens.map((t) => `<option value="${t}">${SYM[t]}</option>`).join('')}</select><button class="secondary sm" type="submit">Check</button><span class="pv fine"></span></form>` : '';
  const rules = scan.results.map(({ rule: x, level, reason }) => `<div class="rule"><h3>Rule ${esc(x.id)} · ${esc(x.name)} <span class="pill">${esc(ctxLabel(x.context_type, i.account))}</span><span class="pill ${LEVEL[level][0]}">${LEVEL[level][1]}</span>${x.valid_until != null ? `<span class="pill">valid until ledger ${esc(x.valid_until)}</span>` : ''}</h3>
    <ul><li>Signers: ${x.signers.map((g) => g[0] === 'External' ? name(g[1]) : `account ${short(g[1])} (delegated)`).map(esc).join(' + ') || 'none'}</li><li>Policies: ${x.policies.map((p) => esc(name(p))).join(', ') || 'none'}</li></ul>
    <div class="verdict ${LEVEL[level][0]}">${esc(reason).replace(/\b[CG][A-Z2-7]{55}\b/g, (x) => esc(name(x)))}</div></div>`).join('');
  const c = COMPAT[i.compatibility];
  const a = AUTH[scan.authorization];
  return `<div class="verdict ${head[0]}"><b>${head[1]}.</b> ${head[2]}<br><span class="fine">${i.mode === 'quick' ? 'Quick scan' : 'Deep scan'} · ${scan.results.length} of ${i.count} rule(s) read · ${i.balanceXlm.toLocaleString()} XLM · <a href="${explC(i.account)}" target="_blank" rel="noopener">explorer ↗</a></span></div>
    <ul class="checks">
      <li>1 · Authorization rules (this account): <span class="pill ${a[0]}">${a[1]}</span> · code <span class="pill ${c[0]}">${c[1]}</span></li>
      ${apHtml.replace('<li>External', '<li>2 · External')}
    </ul>
    ${proposalHtml(i)}${profileHtml(i)}
    ${scan.issues.length ? `<ul class="issues">${scan.issues.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}
    ${pc ? `<ul class="checks">${pc}</ul>` : ''}${prev}
    ${scan.caveats?.length ? `<details class="caveats"><summary>${scan.caveats.length} limitation(s) and warning(s)</summary><ul>${scan.caveats.map((x) => `<li>${esc(x)}</li>`).join('')}</ul></details>` : ''}${rules}`;
}

// Live upgrade demo following Stellar's "add first, test, then tighten". Progress comes from the chain
// (SDK planUpgrade), except the test evidence, which is recorded locally once the test transaction landed and
// is bound to the account, the hybrid rule id and both signer keys (checked again on-chain).
const lg = () => (st.legacy ??= {});
const pick = (names) => names.map((n) => (n === 'passkey' ? passkey() : pq()));
const legacyVersion = () => Number(st.legacy?.policyVersion ?? $('legacy-pv').value);
const upgradeOpts = () => legacyVersion() === 2
  ? { passkey: passkey(), mldsa: pq(), token: C.xlm, policy: C.dualLimitPolicy, testEvidence: st.legacy?.testEvidence, testRecipient: feePayer().publicKey(),
      params: dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: '2', dailyLimitUnits: '10', priceBandUsd: V2_ASSETS.XLM.band }) }
  : { passkey: passkey(), mldsa: pq(), token: C.xlm, policy: C.policy, testEvidence: st.legacy?.testEvidence, testRecipient: feePayer().publicKey(),
      params: usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', tokenDecimals: 7, dailyLimitUsd: 2 }) };
/** What the standard upgrade would change on a scanned account. Only for code we tested and a single unlimited key. */
function proposalHtml(i) {
  const can = i.passkeyAloneCan; if (i.compatibility !== 'tested' || i.scan.authorization !== 'unprotected' || !can?.adminChange) return '';
  const now = (k) => (can[k] ? 'One key' : 'More than one key'), rows = [['Pay a small amount', 'smallPayment', 'One key, up to the limit you choose'], ['Pay a large amount', 'largePayment', 'First key + ML-DSA'], ['Change signers or rules', 'adminChange', 'First key + ML-DSA'], ['Upgrade the account code', 'upgradeCode', 'First key + ML-DSA']];
  return `<div class="scrollx"><table class="ba-t"><caption>Address <code>${esc(short(i.account))}</code> stays the same. No balance migration is required (${esc(i.balanceXlm)} XLM now; the key test moves 0.0000001 XLM).</caption><thead><tr><th scope="col">What it takes to</th><th scope="col">Now (read from testnet)</th><th scope="col">After an upgrade (proposed, not applied)</th></tr></thead><tbody>${rows.map(([t, k, v]) => `<tr class="up"><th scope="row">${t}</th><td>${now(k)}</td><td>${v}</td></tr>`).join('')}</tbody></table></div>
    <p class="fine">The proposal assumes the account's other rules allow it. The planner checks that again before each step and stops when it finds a rule it does not understand.</p>`;
}
function compareHtml(before, after, addr) {
  const rows = [['Small payment (within allowance)', 'smallPayment'], ['Large payment', 'largePayment'], ['Add / remove signers and rules', 'adminChange'], ['Upgrade the account code', 'upgradeCode']];
  const col = (title, s) => `<div><h3>${title}</h3><table>${rows.map(([l, k]) => {
    const can = s.can[k]; const cap = k === 'smallPayment' && can && !s.can.largePayment;
    return `<tr><td>${l}</td><td class="${cap ? 'cap' : can ? 'can' : 'cannot'}">${cap ? 'yes, capped' : can ? 'yes' : 'no'}</td></tr>`; }).join('')}</table>
    <p class="fine">Authorization rules: <b>${esc(s.status)}</b> · ${esc(s.balance)} XLM</p></div>`;
  return `<p class="fine span-all">What the <b>passkey alone</b> can do · same account <code>${esc(short(addr))}</code> before and now</p>${col('Before upgrade', before)}${col('Now', after)}`;
}
async function renderLegacy() {
  const L = st.legacy ?? {};
  let insp = null, plan = [];
  if (L.account && st.passkey) {
    try {
      insp = await scanOnChain(L.account, { approvals: false });
      // v0.1.1 stored only the test hash: bind it now, but only if the chain confirms account, rule and keys.
      const hy = insp.rules.find((r) => r.name === 'hybrid-admin');
      if (L.testTx && !L.testEvidence && hy) {
        const ev = testEvidence({ account: L.account, ruleId: hy.id, signers: [passkey(), pq()], hash: L.testTx });
        if (await verifyTestEvidence(sdk(), ev).catch(() => false)) { lg().testEvidence = ev; save(); }
      }
      plan = planUpgrade(insp, upgradeOpts());
    }
    catch (e) { log('err', `Upgrade demo: ${esc(e.message)}`); }
  }
  const next = plan[0]?.step;
  const order = ['create', 'add', 'test', 'protect', 'tighten', 'use'];
  const doneUpTo = !L.account ? -1 : !insp ? 0 : next ? order.indexOf(next) - 1 : 4;
  const done = Object.fromEntries(order.map((k, n) => [k, n <= doneUpTo]));
  done.use = !!L.account && st.account === L.account;
  for (const li of document.querySelectorAll('#legacy-steps li')) {
    const k = li.dataset.k; li.classList.toggle('done', done[k]);
    const b = li.querySelector('button');
    const enabled = k === 'create' ? !L.account : k === 'use' ? doneUpTo >= 4 : k === next;
    b.disabled = !st.passkey || !enabled;
    if (k === 'use') b.textContent = done.use ? 'Switch back' : 'Switch';
    if (k === 'protect') $('legacy-pv').disabled = done.protect || st.legacy?.policyVersion != null;
    let res = li.querySelector('.res'); if (!res) { res = document.createElement('div'); res.className = 'res'; li.append(res); }
    const tx = { create: L.createTx, add: L.addTx, test: L.testTx, protect: L.protectTx, tighten: L.tightenTx }[k];
    res.innerHTML = k === 'create' && L.account ? `<a href="${explC(L.account)}" target="_blank" rel="noopener">${esc(short(L.account))} ↗</a>${L.beforeTx ? ` · passkey alone paid 20 XLM before the upgrade: ${txLink(L.beforeTx)}` : ''}`
      : tx ? `${txLink(tx)}${MEAS_RE.test(L.meas?.[k] ?? '') ? L.meas[k] : ''}${k === 'test' && L.negative ? ` · ${esc(L.negative)}` : ''}${k === 'test' && L.testEvidence ? ` · <span class="pill good">evidence bound to rule ${esc(L.testEvidence.ruleId)} + both keys, verified on-chain</span>` : ''}` : done[k] && k !== 'use' ? 'found on-chain' : '';
  }
  $('legacy-state').textContent = !st.passkey ? 'create a passkey under Passkey account first' : !L.account ? 'not started'
    : doneUpTo >= 4 ? 'upgraded' : `step ${doneUpTo + 2} of 5 pending${doneUpTo >= 1 ? ' · resumable' : ''}`;
  if (L.account && L.before && insp) { $('compare').hidden = false; $('compare').innerHTML = compareHtml(L.before, { status: insp.scan.authorization, can: insp.passkeyAloneCan, balance: insp.balanceXlm }, L.account); }
  return { insp, plan };
}
const asLegacy = (o) => invokeAsAccount({ feePayer: feePayer(), account: st.legacy.account, onStep: (s) => log('', s), ...o });
async function runPlanned(stepName, label) {
  for (let n = 0; n < 4; n++) {
    const { plan } = await renderLegacy();
    const s = plan.find((x) => x.step === stepName);
    if (!s) return n ? undefined : log('ok', `${label}: already done (found on-chain).`);
    // Re-inspect right before signing: refuse if the account's rules changed since this step was planned.
    await assertPlanCurrent(sdk(), st.legacy.account, s);
    log('', `${label}: ${s.note} — confirm with Touch ID${s.signers.length > 1 ? '; the ML-DSA key then signs' : ''}.`);
    const r = await asLegacy({ contractId: s.contractId, fn: s.fn, args: s.args, ruleIds: s.ruleIds, signers: pick(s.signers) });
    lg()[`${stepName}Tx`] = r.hash; (lg().meas ??= {})[stepName] = meas(r); save();
    log('ok', `${label} · ${txLink(r.hash)}${meas(r)}`);
  }
}
const LEGACY = {
  async create() {
    log('', 'Deploying a passkey-only smart account (rule 0 = passkey alone), like a passkey wallet would…');
    const r = await sendOp(feePayer(), Operation.createCustomContract({ address: new Address(feePayer().publicKey()), wasmHash: unhex(C.accountWasm),
      salt: crypto.getRandomValues(new Uint8Array(32)), constructorArgs: [xdr.ScVal.scvVec([signerScVal(passkey())]), xdr.ScVal.scvMap([])] }));
    st.legacy = { account: S.scValToNative(r.result), createTx: r.hash, touchId: true }; save();
    log('ok', `Passkey-only account deployed · ${txLink(r.hash)}`);
    const f = await sendOp(feePayer(), Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer',
      args: [new Address(feePayer().publicKey()).toScVal(), new Address(st.legacy.account).toScVal(), nativeToScVal(BigInt(60 * XLM), { type: 'i128' })] }));
    log('ok', `Funded with 60 test XLM · ${txLink(f.hash)}`);
    log('', 'Before the upgrade: paying 20 XLM with the passkey alone — confirm with Touch ID.');
    const p = await asLegacy({ contractId: C.xlm, fn: 'transfer', signers: [passkey()], ruleIds: [0],
      args: [new Address(st.legacy.account).toScVal(), new Address(feePayer().publicKey()).toScVal(), nativeToScVal(BigInt(20 * XLM), { type: 'i128' })] });
    lg().beforeTx = p.hash;
    const i = await scanOnChain(st.legacy.account);
    lg().before = { status: i.scan.authorization, can: i.passkeyAloneCan, balance: i.balanceXlm }; save();
    log('ok', `Without protection, the passkey alone moved 20 XLM · ${txLink(p.hash)}${meas(p)}`);
  },
  add: () => runPlanned('add', 'Add (1/4) hybrid admin rule, old rule kept'),
  async test() {
    const { plan } = await renderLegacy();
    const s = plan.find((x) => x.step === 'test'); if (!s) return;
    log('', 'Test (2/4): first a corrupted ML-DSA signature, which must be refused — confirm with Touch ID.');
    try { await asLegacy({ contractId: s.contractId, fn: s.fn, args: s.args, ruleIds: s.ruleIds, signers: [passkey(), corruptSigner(pq())] }); throw new Error('a corrupted ML-DSA signature was accepted: stopping'); }
    catch (e) { if (!(e instanceof TxError) || e.stage !== 'simulation') throw e; lg().negative = 'corrupted signature refused in simulation'; log('ok', 'Corrupted ML-DSA signature refused (signed simulation, not submitted).'); }
    log('', 'Test (2/4): now the real keys move 1 stroop through the new rule — confirm with Touch ID.');
    const r = await asLegacy({ contractId: s.contractId, fn: s.fn, args: s.args, ruleIds: s.ruleIds, signers: pick(s.signers) });
    lg().testTx = r.hash; (lg().meas ??= {}).test = meas(r);
    lg().testEvidence = testEvidence({ account: st.legacy.account, ruleId: s.ruleIds[0], signers: [passkey(), pq()], hash: r.hash }); save();
    await verifyTestEvidence(sdk(), lg().testEvidence);
    log('ok', `ML-DSA key proven on-chain before anything is removed · ${txLink(r.hash)}${meas(r)}`);
  },
  async protect() { lg().policyVersion = legacyVersion(); save(); await runPlanned('protect', `Protect (3/4) allowance rule, policy v${legacyVersion()}`); },
  async tighten() {
    await runPlanned('tighten', 'Tighten (4/4) old passkey-only admin rule removed');
    const i = await scanOnChain(st.legacy.account, { approvals: false }); // fast: the rule ids are needed before Use
    Object.assign(lg(), { hybridRuleId: i.rules.find((r) => r.name === 'hybrid-admin')?.id, ruleId: i.rules.find((r) => r.name === 'everyday')?.id }); save();
  },
  async use() {
    const L = st.legacy;
    if (L.hybridRuleId == null || L.ruleId == null) { // derive from the chain if Tighten did not record them yet
      const i = await scanOnChain(L.account, { approvals: false });
      Object.assign(L, { hybridRuleId: i.rules.find((r) => r.name === 'hybrid-admin')?.id, ruleId: i.rules.find((r) => r.name === 'everyday')?.id }); save();
    }
    if (st.account === L.account) { Object.assign(st, st.primary ?? {}); delete st.primary; log('', 'Switched back to your first account.'); }
    else { st.primary = { account: st.account, ruleId: st.ruleId, hybridRuleId: st.hybridRuleId, rules: st.rules, policyVersion: st.policyVersion }; Object.assign(st, { account: L.account, ruleId: L.ruleId, hybridRuleId: L.hybridRuleId, rules: null, policyVersion: null }); log('ok', 'Passkey account and Passkey scenarios now use the upgraded account.'); }
    save(); live.budget = null; live.insp = null; Object.keys(scState).forEach((k) => delete scState[k]); sessionStorage.removeItem('pq-sc');
    await refresh(); toast('Account switched');
  },
};
document.addEventListener('click', (e) => {
  const k = e.target?.dataset?.legacy; if (!k) return;
  guard(e.target, async () => { try { await LEGACY[k](); } finally { await renderLegacy(); refresh(); } });
});
document.addEventListener('click', (e) => {
  const v = e.target?.dataset?.revoke; if (!v) return;
  const [token, spender] = v.split('|');
  guard(e.target, async () => {
    if (!confirm(`Revoke the approval that lets ${spender} move this account's tokens? This sets its allowance to 0 and needs Touch ID + ML-DSA.`)) return;
    const { sequence } = await server.getLatestLedger();
    const s = revokeApprovalStep({ account: st.legacy.account, token, spender, hybridRuleId: st.legacy.hybridRuleId, ledger: sequence });
    log('', `Revoke: ${s.note} — confirm with Touch ID.`);
    const r = await asLegacy({ contractId: s.contractId, fn: s.fn, args: s.args, ruleIds: s.ruleIds, signers: pick(s.signers) });
    log('ok', `Approval revoked · ${txLink(r.hash)}`);
    $('inspect-out').innerHTML = scanHtml(await scanOnChain(st.legacy.account));
  });
});
let scanAbort = null, lastScan = null;
async function runScan(deep) {
  scanAbort?.abort(); const ac = scanAbort = new AbortController();
  const addr = $('inspect-addr').value.trim();
  const out = $('inspect-out'), status = (m) => `<div class="verdict loading" role="status" aria-live="polite"><span class="spin"></span> ${esc(m)} <button type="button" class="secondary sm" id="btn-cancel">Cancel</button></div>`;
  const progress = (m) => { if (!ac.signal.aborted && !lastScanShown) out.innerHTML = status(m); else if (!ac.signal.aborted) $('scan-more').innerHTML = status(m); };
  let lastScanShown = false;
  progress('connecting to Stellar testnet…');
  try {
    const i = await scanOnChain(addr, { approvals: deep ? { timeBudgetMs: 20000 } : false, onProgress: progress, signal: ac.signal,
      onQuick: (q) => { lastScan = q; lastScanShown = true; out.innerHTML = scanHtml(q) + '<div id="scan-more"></div>'; } });
    if (ac.signal.aborted) return;
    lastScan = i; out.innerHTML = scanHtml(i);
  } catch (x) {
    if (ac.signal.aborted) { const m = $('scan-more'); if (m) m.innerHTML = '<div class="verdict warn">Approval search cancelled: approvals were not assessed.</div>'; else out.innerHTML = '<div class="verdict warn">Scan cancelled.</div>'; return; }
    out.innerHTML = `<div class="verdict warn">${esc(x.message ?? x)}</div>`;
  }
}
$('ba-read').onclick = () => { $('inspect-addr').value = 'CDKZRRNAVLQPAQWT7HVRSJTQ75DH6MXLAONWU5B37MYPSEIW5CUDVZR5'; $('form-inspect').scrollIntoView({ block: 'center' }); $('btn-inspect').click(); };
$('form-inspect').onsubmit = (e) => { e.preventDefault(); busy(e.submitter ?? $('btn-inspect'), () => runScan(e.submitter?.id === 'btn-deep')); };
$('inspect-out').addEventListener('click', (e) => { if (e.target.id === 'btn-cancel') scanAbort?.abort(); });
$('inspect-out').addEventListener('submit', (e) => {
  if (!e.target.matches('[data-preview]')) return; e.preventDefault();
  const f = e.target, [cls, html] = previewAuth(lastScan, f.tok.value, Number(f.amt.value));
  f.querySelector('.pv').innerHTML = `<span class="pill ${cls}">estimate</span> ${html}`;
});
document.addEventListener('click', (e) => { // delegated: some links are drawn later
  const a = e.target.closest?.('[data-goto]'); if (!a) return;
  e.preventDefault(); const g = a.dataset.goto;
  document.querySelector(`nav button[data-tab=${g === 'dashboard-pay' ? 'dashboard' : g}]`).click();
  if (g === 'dashboard-pay') setTimeout(() => $('card-pay').scrollIntoView({ behavior: 'smooth' }), 50);
});

// ------------------------------------------------------------------ wiring
for (const b of document.querySelectorAll('nav button[data-tab]')) b.onclick = () => {
  for (const x of document.querySelectorAll('nav button[data-tab]')) if (x === b) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current');
  for (const t of document.querySelectorAll('.tab')) t.classList.toggle('active', t.id === `tab-${b.dataset.tab}`);
  window.scrollTo({ top: 0 });
  if (b.dataset.tab === 'upgrade' || b.dataset.tab === 'demo') { renderLegacy().catch(() => {}); render(); }
};
const guard = (btn, fn) => busy(btn, async () => { try { await fn(); } catch (e) { const d = describe(e); log(d.kind, `${d.title}: ${d.detail}`); toast(d.title); } });
$('btn-setup').onclick = (e) => guard(e.currentTarget, async () => { try { await setup(); } finally { renderLegacy().catch(() => {}); render(); } });
$('form-limit').onsubmit = (e) => { e.preventDefault(); guard($('btn-limit'), applyPolicy); };
for (const r of document.querySelectorAll('input[name=pv]')) r.onchange = () => { for (const x of document.querySelectorAll('input[name=pv]')) x.dataset.touched = '1'; render(); };
$('en-usdc').onchange = () => { formEdited = true; render(); };
$('form-limit').addEventListener('input', () => { formEdited = true; });
$('asset').onchange = renderPreview;
$('btn-send').onclick = (e) => busy(e.currentTarget, () => sendFromForm(false));
$('btn-force-pk').onclick = (e) => busy(e.currentTarget, () => sendFromForm(true));
$('btn-copy').onclick = async () => { await navigator.clipboard.writeText(st.account); toast('Address copied'); };
$('amount').oninput = renderPreview;
$('contracts').innerHTML = CONTRACT_ROWS.map(([n, v, k]) => `<tr><td>${n}</td><td>${k ? `<a href="${explC(v)}" target="_blank" rel="noopener">${v}</a>` : v}</td></tr>`).join('');
if ($('this-host')) $('this-host').textContent = location.hostname;
// The passkey screens read the network only while one of them is open and visible.
const WATCHED = ['dashboard', 'demo', 'upgrade'], watching = () => document.visibilityState === 'visible' && WATCHED.includes(document.querySelector('.tab.active')?.id.slice(4));
render(); renderLegacy(); addEventListener('view', (e) => { if (WATCHED.includes(e.detail)) refresh(); }); setInterval(() => { if (watching()) refresh(); }, 20000);
if (st.account) $('inspect-addr').value = st.account;

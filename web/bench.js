// Fee comparison of agent-policy v7 and the v8 experiment. Every number comes from bench-v8.json (docs/v030/bench-v8-testnet.json).
const $ = (id) => document.getElementById(id), xlm = (s, d = 4) => (s / 1e7).toFixed(d);
export const change = (a, b) => Math.round(((b - a) / a) * 1000) / 10;
/** Median cost of one new agent that makes n payments shortly after each other. */
export const estimate = (S, v, n) => S['install-first-agent'][v].feeMedian + (n > 0 ? S['first-payment'][v].feeMedian + (n - 1) * S['later-payment'][v].feeMedian : 0);
const GROUPS = [['later-payment', 'Every later payment'], ['first-payment', 'First payment'], ['install-first-agent', 'Adding the first agent']];
const pct = (c) => (c < 0 ? `${Math.abs(c)}% lower` : `${c}% higher`);
if (typeof document !== 'undefined' && $('bench')) (async () => {
  try {
    const r = await fetch('bench-v8.json'); if (!r.ok) throw new Error('missing'); const S = (await r.json()).summary;
    $('bench-groups').innerHTML = GROUPS.map(([k, t]) => { const a = S[k].v7, b = S[k].v8, max = Math.max(a.feeMedian, b.feeMedian), c = change(a.feeMedian, b.feeMedian);
      const bar = (v, x) => `<div class="bn-row" tabindex="0" title="${v}: median ${x.feeMedian.toLocaleString('en-US')} stroops, measured from ${x.feeMin.toLocaleString('en-US')} to ${x.feeMax.toLocaleString('en-US')}, ${x.n} measurements"><span>${v}</span><i class="${v}" data-len="${(x.feeMedian / max) * 100}"></i><b>${xlm(x.feeMedian)}</b></div>`;
      return `<figure><figcaption><b>${t}</b><span class="${c < 0 ? 'st-ok' : 'st-wait'}">v8 is ${pct(c)}</span></figcaption>${bar('v7', a)}${bar('v8', b)}<small>Median, XLM. ${a.n} measurements per version.</small></figure>`; }).join('');
    for (const i of $('bench-groups').querySelectorAll('i')) i.style.width = `calc((100% - 6.8rem) * ${Math.max(0.01, i.dataset.len / 100)})`;
    $('bench-table').innerHTML = GROUPS.map(([k, t]) => `<tr><td>${t}</td><td>${S[k].v7.feeMedian.toLocaleString('en-US')}</td><td>${S[k].v8.feeMedian.toLocaleString('en-US')}</td><td>${change(S[k].v7.feeMedian, S[k].v8.feeMedian)}%</td><td>${S[k].v7.n}</td></tr>`).join('');
    const draw = () => { const n = Number($('bench-n').value), a = estimate(S, 'v7', n), b = estimate(S, 'v8', n); $('bench-n').setAttribute('aria-valuetext', `${n} payments`); $('bench-est').innerHTML = `<span><b>${n}</b> payment${n === 1 ? '' : 's'}</span><span>v7 <b>${xlm(a, 3)}</b> XLM</span><span>v8 <b>${xlm(b, 3)}</b> XLM</span><span>${n === 0 ? `Only adding the agent: v8 costs ${xlm(b - a, 3)} XLM more` : `v8 saves ${xlm(a - b, 3)} XLM`}</span>`; };
    $('bench-n').addEventListener('input', draw); draw();
  } catch { $('bench-groups').innerHTML = '<p class="fine">The measurements could not be loaded. They are in the raw data linked below.</p>'; $('bench-calc').hidden = true; }
})();

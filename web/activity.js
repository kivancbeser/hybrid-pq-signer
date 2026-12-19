// Plain-language facts about one decision, and the activity report the user can download. Pure functions: the report
// copies named fields only, so keys and session secrets can never end up in it.
const PAID = ['confirmed', 'paid'];
/** Did money leave the treasury because of this entry? Never "yes" without a confirmed transaction. */
export function fundsMoved(d) {
  if (!d.amount) return { state: 'none', text: 'No payment involved' };
  if (PAID.includes(d.outcome) && d.hash) return { state: 'yes', text: `Yes, ${d.amount} ${d.symbol ?? 'XLM'}` };
  if (d.outcome === 'refused' || d.outcome === 'rejected') return { state: 'no', text: 'No, nothing was submitted' };
  if (d.outcome === 'failed-on-chain') return { state: 'no', text: 'No, the transaction failed (its network fee was paid)' };
  if (d.outcome === 'lapsed') return { state: 'no', text: 'No, it expired without reaching the ledger' };
  return { state: 'unknown', text: { unknown: 'Not known yet', 'unverified-receipt': 'Not verified', declined: 'Not verified: the shop declined after it received a signed payment' }[d.outcome] ?? 'Not confirmed here' };
}
/** One decision of this session as a receipt (see receipt.js). Public facts only. */
export function receiptOf(d, rules, nameOf = (a) => a) {
  const paid = PAID.includes(d.outcome) && d.hash, owner = d.by === 'owner';
  return { recorded: false, claimed: d.outcome === 'unverified-receipt', origin: 'This session, Stellar testnet', title: d.title, status: d.outcome, who: owner ? `Owner${d.agent ? `, at the request of ${d.agent}` : ''}` : d.agent, authorization: authorizedBy(d, rules), decision: d.why, error: d.name ? `${d.name} (#${d.code})` : null,
    amount: d.amount, asset: d.symbol ?? 'XLM', toName: d.to ? nameOf(d.to) : null, to: d.to, hash: d.hash, time: d.at, feeStroops: d.fee, moved: fundsMoved(d).text,
    budget: !paid ? (['refused', 'rejected', 'failed-on-chain', 'lapsed'].includes(d.outcome) ? 'Unchanged' : 'Not known yet') : owner ? 'Not used. The owner paid this one directly; the agent\'s limits stay the same.' : 'Counted against this agent\'s budget and the shared budget for 24 hours.' };
}
/** Who authorized it, in words. `rules` = { admin, emergency }. */
export function authorizedBy(d, rules = {}) {
  if (d.ruleId == null) return null;
  if (d.ruleId === (rules.admin ?? 0)) return 'Both owner keys (first factor + ML-DSA)';
  if (d.ruleId === rules.emergency) return 'Owner\'s first factor alone (emergency stop, cannot pay)';
  return `The agent's own key, rule ${d.ruleId} (not post-quantum)`;
}
export const kindOf = (d) => (['unknown', 'unverified-receipt', 'declined'].includes(d.outcome) ? 'open' : d.outcome === 'refused' ? 'refused' : d.amount && d.by === 'owner' ? 'owner' : d.amount && PAID.includes(d.outcome) ? 'agent' : 'other');
/** Payments of this record, split by who authorized them. Exact decimal sums (7 places). */
export function totals(log) {
  const out = { agent: {}, owner: {}, agentCount: 0, ownerCount: 0 };
  for (const d of log) {
    if (fundsMoved(d).state !== 'yes') continue;
    const k = d.by === 'owner' ? 'owner' : 'agent', s = d.symbol ?? 'XLM', [i, f = ''] = String(d.amount).split('.');
    out[k][s] = (out[k][s] ?? 0n) + BigInt(i + f.padEnd(7, '0')); out[`${k}Count`]++;
  }
  const text = (o) => Object.entries(o).map(([s, v]) => `${(Number(v) / 1e7).toString()} ${s}`).join(' + ') || '0';
  return { agent: text(out.agent), owner: text(out.owner), agentCount: out.agentCount, ownerCount: out.ownerCount };
}
export function activityReport({ account, agents = [], pool, log = [], waiting = [], rules, nameOf = (a) => a, now = new Date() }) {
  return {
    title: 'Agent treasury activity', generated: now.toISOString(), network: 'Stellar testnet (test funds only, unaudited preview)',
    basis: 'Decisions made in this browser tab. Every transaction can be checked by its hash. Refusals are the contracts\' answers in simulation and were never submitted.',
    account,
    sharedBudget: pool ? { limitUsd: pool.limitUsd, spentUsd24h: pool.spentUsd24h } : null,
    agents: agents.map((a) => ({ name: a.name, purpose: a.purpose ?? null, rule: a.ruleId, status: a.status, dailyLimitUsd: a.live?.agent.dailyLimitUsd ?? null, spentUsd24h: a.live?.agent.spentUsd24h ?? null, expires: a.live ? new Date(a.live.agent.expiresAt * 1000).toISOString() : null, mayPay: (a.live?.agent.recipients ?? []).map((r) => ({ name: nameOf(r), address: r })) })),
    payments: totals(log),
    waitingForOwner: waiting.map((r) => ({ agent: r.agent, amount: r.amount, asset: r.symbol, recipient: { name: nameOf(r.to), address: r.to }, reason: r.reason, status: r.sent ? 'approved once, outcome not settled' : 'waiting for approval' })),
    decisions: log.map((d) => ({ time: new Date(d.at).toISOString(), what: d.title, agent: d.agent ?? null, amount: d.amount ?? null, asset: d.amount ? d.symbol ?? 'XLM' : null, recipient: d.to ? { name: nameOf(d.to), address: d.to } : null,
      decision: d.outcome, contractError: d.name ? `${d.name} (#${d.code})` : null, authorizedBy: authorizedBy(d, rules), fundsMoved: fundsMoved(d).text, explanation: d.why ?? null, transaction: d.hash ?? null })),
  };
}

// Security scanner for OpenZeppelin stellar-accounts 0.8 smart accounts (pure logic, no network).
//
// OZ semantics this relies on (packages/accounts/src/smart_account):
//  * A rule WITHOUT policies requires every one of its signers.
//  * A rule WITH policies hands the matched signers to the policies; OZ does not check them itself.
//    So a policy this scanner does not know (e.g. a 1-of-n threshold) may let a single classical
//    signer act even when the rule lists an ML-DSA signer -> "review", never "protected".
//  * The USD tier policy of this project requires every rule signer and caps passkey-only
//    spending in USD; it only installs on CallContract(token) rules.
// The scanner is conservative: anything it cannot prove is reported as a risk, and the account
// is only called protected when every active rule is proven to need ML-DSA or to be capped.

export const PQ_VERIFIERS = {
  CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF: 'ML-DSA (this project, Manatee source)',
  CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43: 'ML-DSA (Manatee testnet)',
};
export const CLASSICAL_VERIFIERS = {
  CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6: 'passkey (WebAuthn P-256)',
};
export const USD_POLICY = 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU';

/** rule: native form of OZ ContextRule ({id, name, context_type, signers, policies, valid_until}). */
/** Admin scope: OZ authorizes account management through a Default rule or a CallContract rule for the account itself. */
export const isAdminScope = (rule, account) => rule.context_type[0] === 'Default' || (rule.context_type[0] === 'CallContract' && rule.context_type[1] === account);

export function classifyRule(rule, ledger, account) {
  const scope = rule.context_type[0] === 'Default' ? 'any action, including admin changes and upgrades'
    : isAdminScope(rule, account) ? 'calls to the account itself (admin changes and upgrades)'
    : rule.context_type[0] === 'CallContract' ? `calls to ${rule.context_type[1]}` : 'contract creation';
  if (rule.valid_until != null && ledger != null && rule.valid_until < ledger)
    return { level: 'inactive', reason: `Expired at ledger ${rule.valid_until}; cannot authorize anything.` };
  const kinds = rule.signers.map((s) => s[0] === 'Delegated' ? 'classical'
    : PQ_VERIFIERS[s[1]] ? 'pq' : CLASSICAL_VERIFIERS[s[1]] ? 'classical' : 'unknown');
  const hasPq = kinds.includes('pq');
  const ours = rule.policies.filter((p) => p === USD_POLICY);
  const others = rule.policies.filter((p) => p !== USD_POLICY);
  if (others.length)
    return { level: 'review', reason: `Has a policy this scanner does not know (${others.join(', ')}). With policies, OZ lets the policy decide which signers are enough, so ML-DSA may not be required.` };
  if (kinds.includes('unknown') && !hasPq)
    return { level: 'review', reason: 'Uses a signer verifier this scanner does not know; it cannot tell whether it is post-quantum.' };
  if (!rule.signers.length)
    return { level: 'unprotected', reason: 'No signers and no policy.' };
  if (hasPq) return { level: 'protected', reason: `Every signer is required, including ML-DSA, for ${scope}.` };
  if (ours.length) return { level: 'capped', reason: `Classical signers only, limited to the on-chain USD allowance for ${scope}.` };
  return { level: 'unprotected', reason: `A classical signer alone can authorize ${scope}, with no limit.` };
}

/** rules: every rule that could be read; count: get_context_rules_count(); account: the account's C… address. */
export function scanAccount(rules, count, ledger, account) {
  const results = rules.map((r) => ({ rule: r, ...classifyRule(r, ledger, account) }));
  const active = results.filter((r) => r.level !== 'inactive');
  const issues = [];
  if (rules.length < count) issues.push(`Only ${rules.length} of ${count} rules could be read; unread rules may be unprotected.`);
  const bad = active.filter((r) => r.level === 'unprotected');
  const review = active.filter((r) => r.level === 'review');
  if (bad.length) issues.push(`${bad.length} rule(s) let a classical key act without ML-DSA and without a limit: ${bad.map((r) => r.rule.id).join(', ')}.`);
  if (review.length) issues.push(`${review.length} rule(s) need manual review: ${review.map((r) => r.rule.id).join(', ')}.`);
  if (!active.some((r) => r.level === 'protected')) issues.push('No active rule requires ML-DSA.');
  // OZ "Losing the last administrative rule": there must be a non-expiring admin rule that needs ML-DSA,
  // otherwise the protection (or the ability to manage the account at all) ends when a rule expires.
  const durableAdmin = active.some((r) => r.level === 'protected' && r.rule.valid_until == null && isAdminScope(r.rule, account));
  if (!durableAdmin && active.some((r) => r.level === 'protected'))
    issues.push('No non-expiring admin rule (Default, or calls to the account itself) requires ML-DSA: admin access may expire or depend on other rules.');
  const status = bad.length ? 'unprotected' : (review.length || rules.length < count || !active.length || !durableAdmin) ? 'review' : 'protected';
  return { status, results, issues };
}

/** What a passkey (or any single classical key) can do alone, derived from the scan. */
export function passkeyAloneCan(scan, account) {
  const act = scan.results.filter((r) => r.level !== 'inactive');
  const open = (pred) => act.some((r) => r.level === 'unprotected' || r.level === 'review' ? pred(r.rule) : false);
  const capped = act.some((r) => r.level === 'capped');
  const anyScope = (r) => isAdminScope(r, account);
  return {
    smallPayment: open(() => true) || capped,
    largePayment: open(() => true),
    adminChange: open(anyScope),
    upgradeCode: open(anyScope),
  };
}

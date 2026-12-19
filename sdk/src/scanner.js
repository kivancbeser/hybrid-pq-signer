// Security scanner for OpenZeppelin stellar-accounts 0.8 smart accounts (pure logic, no network).
//
// OZ semantics this relies on (packages/accounts/src/smart_account):
//  * A rule WITHOUT policies requires every one of its signers.
//  * A rule WITH policies hands the matched signers to the policies; OZ does not check them itself.
//    So a policy this scanner does not know (e.g. a 1-of-n threshold) may let a single classical
//    signer act even when the rule lists an ML-DSA signer -> "review", never "protected".
//  * The USD tier policy of this project requires every rule signer and caps passkey-only
//    spending in USD; it only installs on CallContract(token) rules.
// The scanner is conservative: anything it cannot prove is reported as a risk, and the account is
// only called protected when every active rule is proven to need ML-DSA or to be capped AND the
// trust evidence gathered by inspectAccount (account Wasm, verifier/policy code identity, policy
// configuration, complete and consistent rule reads, token approvals) holds. Without that evidence
// the best possible status is "review".

/** Verifier contracts whose code this project reviewed: address -> label. Identity = address AND Wasm hash. */
export const PQ_VERIFIERS = {
  CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF: 'ML-DSA (this project, Manatee source)',
  CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43: 'ML-DSA (Manatee testnet)',
};
export const CLASSICAL_VERIFIERS = {
  CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6: 'passkey (WebAuthn P-256)',
};
export const USD_POLICY = 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU';
/** Dual-limit policy v2 (shared USD + per-token units + price band), testnet, deployed 2026-12-18. */
export const DUAL_LIMIT_POLICY = 'CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32';
/** Allowance policies this scanner understands: address -> policy version. */
export const ALLOWANCE_POLICIES = { [USD_POLICY]: 1, [DUAL_LIMIT_POLICY]: 2 };
export const isAllowancePolicy = (p) => p in ALLOWANCE_POLICIES;
/** Reviewed Wasm (sha256) for every contract the scanner trusts by address. A contract whose code differs is "review". */
export const KNOWN_WASM = {
  CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF: '2617761fc781117fe211079d4d8184bb6372d021b91bbb27fca6bf65a7ab80b6',
  CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43: '041be009d865a6e1358c3b59d48e50348e6684d514b9e60aef4a544101c5249b',
  CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6: 'e63a030d0f1a1481e36059a4837c433083b33e704c1f9625b7314795b6d72b76',
  CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU: 'ddba3aee2f75cbbfcd0586150cfea4a13b617db1c58f5ab3208cc60cca761b34',
  CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63: '25fc306065cbb9b05461db78ec259802cb916053ba5b3ab911b0a72dd1a81439',
  CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32: '6a93bb993c1b47bcf8e65a72fc1808ad8677fbed50ae6abd757edb0d77458233',
};

/** rule: native form of OZ ContextRule ({id, name, context_type, signers, policies, valid_until}). */
/** Admin scope: OZ authorizes account management through a Default rule or a CallContract rule for the account itself. */
export const isAdminScope = (rule, account) => rule.context_type[0] === 'Default' || (rule.context_type[0] === 'CallContract' && rule.context_type[1] === account);

/** Contracts a rule relies on (verifiers and policies). */
export const ruleContracts = (rule) => [...rule.signers.filter((s) => s[0] === 'External').map((s) => s[1]), ...rule.policies];

/** A contract whose identity was checked and does not match the reviewed Wasm. undefined trust = not checked. */
const codeMismatch = (trust, c) => trust?.contracts && KNOWN_WASM[c] && c in trust.contracts && trust.contracts[c] !== KNOWN_WASM[c];

/**
 * trust (from inspectAccount; omit in pure tests of rule shape only):
 *   contracts: { address: wasmHash|null }  policyConfigs: { ruleId: { ok, problems[], notes[] } }
 */
export function classifyRule(rule, ledger, account, trust) {
  const scope = rule.context_type[0] === 'Default' ? 'any action, including admin changes and upgrades'
    : isAdminScope(rule, account) ? 'calls to the account itself (admin changes and upgrades)'
    : rule.context_type[0] === 'CallContract' ? `calls to ${rule.context_type[1]}` : 'contract creation';
  if (rule.valid_until != null && ledger != null && rule.valid_until < ledger)
    return { level: 'inactive', reason: `Expired at ledger ${rule.valid_until}; cannot authorize anything.` };
  const changed = ruleContracts(rule).filter((c) => codeMismatch(trust, c));
  if (changed.length)
    return { level: 'review', reason: `Contract code at ${changed.join(', ')} does not match the reviewed Wasm: its behaviour is unknown.` };
  const kinds = rule.signers.map((s) => s[0] === 'Delegated' ? 'classical'
    : PQ_VERIFIERS[s[1]] ? 'pq' : CLASSICAL_VERIFIERS[s[1]] ? 'classical' : 'unknown');
  const hasPq = kinds.includes('pq');
  const ours = rule.policies.filter(isAllowancePolicy);
  const others = rule.policies.filter((p) => !isAllowancePolicy(p));
  if (others.length)
    return { level: 'review', reason: `Has a policy this scanner does not know (${others.join(', ')}). With policies, OZ lets the policy decide which signers are enough, so ML-DSA may not be required.` };
  if (kinds.includes('unknown') && !hasPq)
    return { level: 'review', reason: 'Uses a signer verifier this scanner does not know; it cannot tell whether it is post-quantum.' };
  if (!rule.signers.length)
    return { level: 'unprotected', reason: 'No signers and no policy.' };
  if (hasPq) return { level: 'protected', reason: `Every signer is required, including ML-DSA, for ${scope}.` };
  if (ours.length) {
    if (rule.context_type[0] !== 'CallContract' || isAdminScope(rule, account))
      return { level: 'review', reason: 'USD policy on a rule that is not scoped to a single token contract: unexpected configuration.' };
    const cfg = trust?.policyConfigs?.[rule.id];
    if (cfg && !cfg.ok) return { level: 'review', reason: `USD policy configuration could not be validated: ${cfg.problems.join('; ')}.` };
    return { level: 'capped', reason: ours.length > 1 ? `Classical signers only, limited by ${ours.length} allowance policies for ${scope}.` : ALLOWANCE_POLICIES[ours[0]] === 2
      ? `Classical signers only, limited by the shared USD allowance and this token's unit cap (dual-limit v2) for ${scope}.`
      : `Classical signers only, limited to the on-chain USD allowance (v1) for ${scope}.` };
  }
  return { level: 'unprotected', reason: `A classical signer alone can authorize ${scope}, with no limit.` };
}

/**
 * rules: every rule that could be read; count: get_context_rules_count(); account: the account's C… address.
 * trust (from inspectAccount): { accountWasm: 'tested'|'untested'|'unknown', consistent, contracts, policyConfigs, approvals }.
 * Returns { status, authorization, approvals, results, issues, caveats }:
 *   authorization: 'protected'|'review'|'unprotected' — the account's own rules (and the trust evidence for them)
 *   approvals: { coverage: 'none'|'partial'|'complete', active[] } — external SEP-41 allowances, searched separately
 *   status (overall): 'unprotected' | 'review' | 'partial' (rules protected, approval history not fully assessed) | 'protected'
 */
export function scanAccount(rules, count, ledger, account, trust) {
  const results = rules.map((r) => ({ rule: r, ...classifyRule(r, ledger, account, trust) }));
  const active = results.filter((r) => r.level !== 'inactive');
  const issues = [], caveats = [];
  if (rules.length < count) issues.push(`Only ${rules.length} of ${count} rules could be read; unread rules may be unprotected.`);
  const ids = rules.map((r) => r.id);
  const dupes = new Set(ids).size !== ids.length;
  if (dupes) issues.push('Duplicate rule ids were returned: the inspection is inconsistent.');
  const bad = active.filter((r) => r.level === 'unprotected');
  const review = active.filter((r) => r.level === 'review');
  if (bad.length) issues.push(`${bad.length} rule(s) let a classical key act without ML-DSA and without a limit: ${bad.map((r) => r.rule.id).join(', ')}.`);
  if (review.length) issues.push(`${review.length} rule(s) need manual review: ${review.map((r) => r.rule.id).join(', ')}.`);
  if (!active.some((r) => r.level === 'protected')) issues.push('No active rule requires ML-DSA.');
  // Two different allowance policies (e.g. v1 and v2) keep separate budgets: the classical signer could
  // spend both, so the effective allowance is their sum. Report it; migration must remove the old rule.
  const allowancePolicies = new Set(active.filter((r) => r.level === 'capped').flatMap((r) => r.rule.policies.filter(isAllowancePolicy)));
  // Limits add up only when no single policy bounds every capped rule. Two policies on ONE rule are both enforced
  // (AND: stricter), so a policy shared by every capped rule bounds the total (review L4).
  const capSets = active.filter((r) => r.level === 'capped').map((r) => new Set(r.rule.policies.filter(isAllowancePolicy)));
  const common = [...allowancePolicies].filter((p) => capSets.every((set) => set.has(p)));
  const multi = allowancePolicies.size > 1 && common.length === 0;
  if (multi) issues.push(`Classical-only rules use ${allowancePolicies.size} different allowance policies (${[...allowancePolicies].map((p) => `v${ALLOWANCE_POLICIES[p]}`).join(' + ')}): their budgets are separate, so the limits add up. Remove the old allowance rule after migrating.`);
  // OZ "Losing the last administrative rule": there must be a non-expiring admin rule that needs ML-DSA,
  // otherwise the protection (or the ability to manage the account at all) ends when a rule expires.
  const durableAdmin = active.some((r) => r.level === 'protected' && r.rule.valid_until == null && isAdminScope(r.rule, account));
  if (!durableAdmin && active.some((r) => r.level === 'protected'))
    issues.push('No non-expiring admin rule (Default, or calls to the account itself) requires ML-DSA: admin access may expire or depend on other rules.');

  // Trust evidence: without it nothing is proven, so the best status is "review".
  let untrusted = false;
  const flag = (msg) => { issues.push(msg); untrusted = true; };
  if (!trust) flag('Contract identities, account code and policy configuration were not verified (no trust evidence).');
  else {
    if (trust.accountWasm !== 'tested') flag(trust.accountWasm === 'unknown'
      ? 'The account\'s code (Wasm hash) could not be read: OZ semantics cannot be assumed.'
      : 'The account runs a Wasm this project has not tested: it answers the OZ interface, but its authorization logic is unverified.');
    if (trust.consistent === false) flag('The account changed while it was being read (rule count or ids moved): inspect again.');
    const used = [...new Set(active.flatMap((r) => ruleContracts(r.rule)))].filter((c) => KNOWN_WASM[c]);
    const unchecked = used.filter((c) => !trust.contracts || !(c in trust.contracts));
    if (unchecked.length) flag(`Code identity of ${unchecked.join(', ')} was not checked.`);
    const unvalidated = active.filter((r) => r.rule.policies.some(isAllowancePolicy) && !trust.policyConfigs?.[r.rule.id]);
    if (unvalidated.length) flag(`Allowance policy configuration of rule(s) ${unvalidated.map((r) => r.rule.id).join(', ')} was not validated.`);
    for (const r of active.filter((x) => x.level === 'capped')) for (const n of trust.policyConfigs?.[r.rule.id]?.notes ?? []) caveats.push(`Rule ${r.rule.id}: ${n}`);
  }
  if (active.some((r) => r.level === 'capped')) caveats.push('Payments within the allowance need only the classical signer: they are not post-quantum protected.');

  // 1. Authorization-rule security: the account's own rules only.
  const authorization = bad.length ? 'unprotected'
    : (review.length || rules.length < count || dupes || !active.length || !durableAdmin || untrusted || multi) ? 'review' : 'protected';

  // 2. External approvals (SEP-41 allowances): a separate question. A spender's transfer_from is
  //    authorized by the spender, so the account's rules never see it.
  const ap = trust?.approvals;
  const approvals = { coverage: ap?.assessed ?? 'none', active: ap?.active ?? [], detail: ap?.reason ?? 'not searched' };
  if (approvals.active.length) issues.push(`${approvals.active.length} active token approval(s) let another address move this account's tokens with no signature from it, bypassing ML-DSA and the allowance: ${approvals.active.map((a) => `${a.spender} (${a.amount} units of ${a.token})`).join(', ')}. Revoke them with passkey + ML-DSA.`);
  if (approvals.coverage === 'none') caveats.push('External token approvals (allowances) were not searched: an approved spender can move tokens without this account\'s signers. Run a deep scan.');
  else if (approvals.coverage !== 'complete') caveats.push(`External token approvals were only partly searched: ${approvals.detail}`);

  // Overall: "protected" only when the rules are protected AND approval history was fully assessed
  // with none active. Protected rules with incomplete approval coverage are "partial", never "protected".
  const status = authorization === 'unprotected' ? 'unprotected'
    : authorization === 'review' || approvals.active.length ? 'review'
    : approvals.coverage === 'complete' ? 'protected' : 'partial';
  return { status, authorization, approvals, results, issues, caveats };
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

/**
 * Authorization profile: what can act on this account and under which conditions, as separate categories.
 * Descriptive only: no category (and no limit amount) makes an account "safe" in general. Limits are shown as
 * configured on-chain; the caller decides whether they are acceptable. `agentPolicies`: addresses of agent
 * policies this build understands (experimental; empty in v0.2).
 */
export function authorizationProfile(inspection, { agentPolicies = [] } = {}) {
  const scan = inspection?.scan;
  if (!inspection?.supported || !scan) return [{ key: 'unsupported', title: 'Unsupported or unreadable account', ruleIds: [],
    details: [inspection?.reason ?? 'The account could not be inspected.'], risk: 'Nothing about its authorization could be verified.' }];
  const active = scan.results.filter((r) => r.level !== 'inactive');
  const cfgs = inspection.trust?.policyConfigs ?? {};
  const out = [];
  const add = (key, title, rs, details, risk) => rs.length && out.push({ key, title, ruleIds: rs.map((r) => r.rule.id), details, risk });
  // "Enforced" only when the account code and the read are trusted (review B2-M3); otherwise the same rules are
  // listed under "unverified" below.
  const trusted = scan.authorization !== 'review' && inspection.trust?.consistent !== false && (inspection.trust?.accountWasm ?? 'tested') === 'tested';
  const prot = active.filter((r) => r.level === 'protected');
  if (trusted) add('hybrid', 'Hybrid authorization enforced (passkey + ML-DSA)', prot, prot.map((r) => `Rule ${r.rule.id}: ${r.reason}`),
    'Needs both keys. Losing the ML-DSA key means losing admin access unless a recovery rule exists.');
  const capped = active.filter((r) => r.level === 'capped');
  add('passkey-limited', 'Passkey-only spending with configured limits', capped, capped.map((r) => {
    const c = cfgs[r.rule.id];
    const lim = c?.budget ? `${c.budget.dailyLimitUsd} USD per rolling 24 h${c.version === 2 ? ' (shared across tokens)' : ''}` : 'limit not readable';
    const units = c?.units ? `; ${c.units.limit} units of this token per 24 h` : '';
    return `Rule ${r.rule.id}: ${lim}${units}. Scope: ${r.rule.context_type[0] === 'CallContract' ? `transfers of ${r.rule.context_type[1]}` : r.rule.context_type[0]}.`;
  }), 'Within these limits the passkey alone can pay: not post-quantum protected, and a stolen passkey can spend up to the limit every 24 h. Whether the amount is acceptable is your decision.');
  const agent = active.filter((r) => r.rule.policies.some((p) => agentPolicies.includes(p)));
  add('agent', 'Delegated agent spending (experimental)', agent, agent.map((r) => `Rule ${r.rule.id} "${r.rule.name}"${r.rule.valid_until != null ? `, valid until ledger ${r.rule.valid_until}` : ''}`),
    'An agent key alone can pay within the limits of its agent policy (as configured on-chain); the owner can suspend or revoke.');
  const ap = scan.approvals ?? {};
  if ((ap.active?.length ?? 0) > 0 || ap.coverage !== 'complete')
    out.push({ key: 'approvals', title: ap.active?.length ? 'Active token approvals' : 'Token approvals not fully checked', ruleIds: [],
      details: ap.active?.length ? ap.active.map((a) => `${a.spender} may move ${a.amount} of ${a.token} without any signature from this account`) : [`Approval search coverage: ${ap.coverage ?? 'none'}.`],
      risk: 'An approved spender can move tokens with no signature from this account, outside every policy.' });
  const review = active.filter((r) => (r.level === 'review' && !agent.includes(r)) || (!trusted && r.level === 'protected'));
  const untrusted = !trusted;
  if (review.length || untrusted)
    out.push({ key: 'unverified', title: 'Unsupported or incomplete verification', ruleIds: review.map((r) => r.rule.id),
      details: [...review.map((r) => `Rule ${r.rule.id}: ${r.reason}`), ...(untrusted ? scan.issues : [])], risk: 'Could not be verified; treat as possibly unprotected.' });
  add('unlimited-classical', 'Unlimited classical authorization', active.filter((r) => r.level === 'unprotected'),
    active.filter((r) => r.level === 'unprotected').map((r) => `Rule ${r.rule.id}: ${r.reason}`), 'A classical key alone can act with no limit and no post-quantum protection.');
  return out;
}

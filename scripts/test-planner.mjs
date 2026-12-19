// Unit tests for planUpgrade (pure, no network): node scripts/test-planner.mjs
import assert from 'node:assert/strict';
import { scanAccount, USD_POLICY, DUAL_LIMIT_POLICY, isAllowancePolicy, KNOWN_WASM } from '../sdk/src/scanner.js';
import { planUpgrade, planPolicyMigration, planAllowanceChange, budgetResetRisks, assertNoBudgetReset, configFingerprint, testEvidence } from '../sdk/src/account.js';

const PKV = 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6', PQV = 'CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF';
const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const ACCT = 'CC2MUAQJKNIYO3DQSQOP5EAT7GQ72FCPZYKBEXMJMMJTQHDJXZK42JC7';
const RCPT = 'GDC7HIKHUT5U5X4UTEWM6HFKIMREXU77M2FHPMB5JLRXVADKLOERVYK3';
const passkey = { verifier: PKV, keyData: new Uint8Array(65).fill(1) };
const mldsa = { verifier: PQV, keyData: new Uint8Array(32).fill(2) };
const otherMldsa = { verifier: PQV, keyData: new Uint8Array(32).fill(3) };
const sg = (s) => ['External', s.verifier, s.keyData];
const rule = (id, signers, policies = [], context_type = ['Default'], valid_until = null) => ({ id, name: `r${id}`, context_type, signers: signers.map(sg), policies, valid_until });
const everyday = (id) => rule(id, [passkey], [USD_POLICY], ['CallContract', XLM]);
const insp = (rules, extra = {}, count = rules.length) => {
  const trust = { accountWasm: 'tested', consistent: true, contracts: { ...KNOWN_WASM },
    policyConfigs: Object.fromEntries(rules.filter((r) => r.policies.some(isAllowancePolicy)).map((r) => [r.id, { ok: true, problems: [], notes: [] }])),
    approvals: { assessed: 'partial', reason: 'x', active: [] }, ...(extra.trust ?? {}) };
  return { supported: true, account: ACCT, compatibility: 'tested', wasmHash: 'h', ledger: 1000, count, rules, trust,
    scan: scanAccount(rules, count, 1000, ACCT, trust), fingerprint: configFingerprint(rules, count), ...extra };
};
const withBudget = (rules, b) => insp(rules, { trust: { policyConfigs: Object.fromEntries(rules.filter((r) => r.policies.some(isAllowancePolicy)).map((r) => [r.id, { ok: true, problems: [], notes: [], ...b(r) }])) } });
const v1b = (spent, rules = 1) => () => ({ budget: { dailyLimitUsd: 2, spentUsd: spent, rules, clearsAt: spent ? 1_800_000_000 : null } });
const opts = (o = {}) => ({ passkey, mldsa, token: XLM, policy: USD_POLICY, params: {}, testRecipient: RCPT, ...o });
const ev = (ruleId, keys = [passkey, mldsa], account = ACCT) => testEvidence({ account, ruleId, signers: keys, hash: 'ab'.repeat(32) });
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };
const steps = (i, o) => planUpgrade(i, opts(o)).map((s) => s.step);

t('fresh passkey-only account: only "add"', () => assert.deepEqual(steps(insp([rule(0, [passkey])])), ['add']));
t('after add, no evidence: test + protect, no tighten', () => assert.deepEqual(steps(insp([rule(0, [passkey]), rule(1, [passkey, mldsa])])), ['test', 'protect']));
t('matching evidence: protect + tighten', () => assert.deepEqual(steps(insp([rule(0, [passkey]), rule(1, [passkey, mldsa])]), { testEvidence: ev(1) }), ['protect', 'tighten']));
t('evidence for another rule id is refused', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey, mldsa])]), opts({ testEvidence: ev(7) })), /does not match/));
t('evidence for another account is refused', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey, mldsa])]), opts({ testEvidence: ev(1, undefined, 'COTHER') })), /does not match/));
t('evidence signed by a different ML-DSA key is refused', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey, mldsa])]), opts({ testEvidence: ev(1, [passkey, otherMldsa]) })), /does not match/));
t('hybrid rule replaced with a different ML-DSA key between stages: evidence no longer matches', () => {
  // the account now holds rule 2 [passkey, otherMldsa]; the caller still passes the old key -> no hybrid rule found -> manual review
  assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(2, [passkey, otherMldsa])]), opts({ testEvidence: ev(2) })), /manual review/);
});
t('legacy boolean `tested` is rejected (unbound evidence)', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey])]), opts({ tested: true })), /testEvidence/));
t('incomplete inspection is refused', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey])], {}, 2), opts()), /incomplete/));
t('account changed during the read is refused', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey])], { trust: { consistent: false } }), opts()), /incomplete/));
t('untested account Wasm is refused unless explicitly allowed', () => {
  assert.throws(() => planUpgrade(insp([rule(0, [passkey])], { compatibility: 'interface-match' }), opts()), /not a tested/);
  assert.deepEqual(steps(insp([rule(0, [passkey])], { compatibility: 'interface-match' }), { allowUntestedAccount: true }), ['add']);
});
t('leftover passkey-only rule for another contract blocks the upgrade', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey], [], ['CallContract', 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU'])]), opts()), /would remain/));
t('passkey-only CreateContract rule blocks the upgrade', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey], [], ['CreateContract', 'aa'])]), opts()), /would remain/));
t('unknown-policy token rule blocks the upgrade', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey], ['CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'], ['CallContract', XLM])]), opts()), /would remain/));
t('allowance rule with invalid policy config blocks the upgrade', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey, mldsa]), everyday(2)], { trust: { policyConfigs: { 2: { ok: false, problems: ['bad oracle'], notes: [] } } } }), opts({ testEvidence: ev(1) })), /review/));
t('third admin rule (e.g. a delegated G signer) blocks the upgrade', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), { id: 1, name: 'x', context_type: ['Default'], signers: [['Delegated', RCPT]], policies: [], valid_until: null }]), opts()), /manual review/));
t('expiring hybrid rule is not accepted as the durable admin rule -> manual review', () => assert.throws(() => planUpgrade(insp([rule(0, [passkey]), rule(1, [passkey, mldsa], [], ['Default'], 5000)]), opts()), /manual review/));
t('interrupted after protect: resumes with tighten only', () => assert.deepEqual(steps(insp([rule(0, [passkey]), rule(1, [passkey, mldsa]), everyday(2)]), { testEvidence: ev(1) }), ['tighten']));
t('fully upgraded: nothing left', () => assert.deepEqual(steps(insp([rule(1, [passkey, mldsa]), everyday(2)], {}, 2), { testEvidence: ev(1) }), []));
t('every step carries the fingerprint it was planned on', () => {
  const i = insp([rule(0, [passkey]), rule(1, [passkey, mldsa])]);
  for (const s of planUpgrade(i, opts({ testEvidence: ev(1) }))) assert.equal(s.basedOn, i.fingerprint);
});
t('fingerprint changes when any rule changes', () => {
  assert.notEqual(configFingerprint([rule(0, [passkey])], 1), configFingerprint([rule(0, [passkey, mldsa])], 1));
  assert.notEqual(configFingerprint([rule(0, [passkey])], 1), configFingerprint([rule(0, [passkey])], 2));
});
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const v2rule = (id, token = XLM) => rule(id, [passkey], [DUAL_LIMIT_POLICY], ['CallContract', token]);
const upgradedV2 = [rule(1, [passkey, mldsa]), v2rule(2), v2rule(3, USDC)];
t('v2 rules for XLM and USDC (same policy, shared budget) do not block re-planning', () =>
  assert.deepEqual(steps(insp(upgradedV2), { policy: DUAL_LIMIT_POLICY, testEvidence: ev(1) }), []));
t('planning v2 next to an existing v1 allowance rule is refused (limits would add up)', () =>
  assert.throws(() => planUpgrade(insp([rule(1, [passkey, mldsa]), everyday(2)]), opts({ policy: DUAL_LIMIT_POLICY, testEvidence: ev(1) })), /already grant/));
t('scanner: v1 + v2 allowance rules -> authorization review', () => {
  const i = insp([rule(1, [passkey, mldsa]), everyday(2), v2rule(3)]);
  assert.equal(i.scan.authorization, 'review'); assert.match(i.scan.issues.join(' '), /limits add up/);
});
t('scanner: v2 XLM + v2 USDC -> authorization protected', () => assert.equal(insp(upgradedV2).scan.authorization, 'protected'));
t('migration v1 -> v2: remove the old rule FIRST, then add', () => {
  const m = planPolicyMigration(withBudget([rule(1, [passkey, mldsa]), everyday(2)], v1b(0)), { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} });
  assert.deepEqual(m.map((x) => x.step), ['migrate-remove', 'migrate-add']); assert.equal(m[0].args[0].u32(), 2);
  assert.ok(m.every((x) => x.signers.includes('mldsa') && x.ruleIds[0] === 1));
});
t('migration refused on a non-upgraded account', () =>
  assert.throws(() => planPolicyMigration(insp([rule(0, [passkey]), everyday(2)]), { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} }), /not upgraded|no durable/));
t('migration refused while a v1 rule for ANOTHER token would remain (policies stay mixed)', () =>
  assert.throws(() => planPolicyMigration(insp([rule(1, [passkey, mldsa]), everyday(2), rule(3, [passkey], [USD_POLICY], ['CallContract', USDC])]),
    { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} }), /other tokens/));
t('an unknown copy of the policy (other address, same code) is not trusted as an allowance -> review', () => {
  const i = insp([rule(1, [passkey, mldsa]), rule(2, [passkey], ['CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB'], ['CallContract', XLM])]);
  assert.equal(i.scan.authorization, 'review');
});

// ---- budget-reset guard (off-chain): removing the last rule of a policy deletes its spending history
t('migration v1 -> v2 is refused while the v1 window holds spends, with the time it clears', () => {
  const i = withBudget([rule(1, [passkey, mldsa]), everyday(2)], v1b(0.3));
  assert.throws(() => planPolicyMigration(i, { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} }), (e) => e.code === 'BUDGET_RESET' && e.retryAfter === 1_800_000_000 && /fresh full allowance/.test(e.message));
});
t('migration v1 -> v2 is allowed once the v1 window is empty; removal steps carry the guard for assertPlanCurrent', () => {
  const m = planPolicyMigration(withBudget([rule(1, [passkey, mldsa]), everyday(2)], v1b(0)), { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} });
  assert.deepEqual(m[0].guard, { removes: [2] });
});
t('an unreadable budget is treated as a reset risk (fail closed)', () => {
  const i = withBudget([rule(1, [passkey, mldsa]), everyday(2)], () => ({}));
  assert.equal(budgetResetRisks(i, [2])[0].spent, null);
  assert.throws(() => assertNoBudgetReset(i, [2]), /unreadable/);
});
t('migration resume: after the removal landed, only the new rule is added (opt-in)', () => {
  const i = withBudget([rule(1, [passkey, mldsa])], v1b(0));
  assert.throws(() => planPolicyMigration(i, { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} }), /no allowance rule/);
  assert.deepEqual(planPolicyMigration(i, { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {}, resume: true }).map((s) => s.step), ['migrate-add']);
});
const v2b = (usd, units, usdRules = 2, unitRules = 1) => () => ({ budget: { dailyLimitUsd: 2, spentUsd: usd, rules: usdRules, clearsAt: usd ? 1 : null }, units: { limit: 10, spent: units, rules: unitRules, clearsAt: units ? 1 : null } });
t('v2: removing one token rule keeps the shared USD budget but would reset that token\'s unit budget', () => {
  const r = budgetResetRisks(withBudget(upgradedV2, v2b(0.5, 3)), [2]);
  assert.deepEqual(r.map((x) => x.kind), ['units']);
});
t('v2: removing every rule while USD is spent is refused', () => {
  assert.deepEqual(budgetResetRisks(withBudget(upgradedV2, v2b(0.5, 0)), [2, 3]).map((x) => x.kind), ['usd']);
});
t('limit change: refused while spent; when empty, removes one rule at a time, then adds', () => {
  const tokens = [{ token: XLM, dailyLimitUnits: 20, params: {} }, { token: USDC, dailyLimitUnits: 5, params: {} }];
  const o = { passkey, mldsa, policy: DUAL_LIMIT_POLICY, dailyLimitUsd: 5, tokens };
  assert.throws(() => planAllowanceChange(withBudget(upgradedV2, v2b(0.5, 1)), o), /fresh full allowance/);
  const s = planAllowanceChange(withBudget(upgradedV2, v2b(0, 0)), o);
  assert.deepEqual(s.map((x) => [x.step, x.guard?.removes]), [['limit-remove', [2]]]);
  assert.deepEqual(planAllowanceChange(withBudget([rule(1, [passkey, mldsa])], v2b(0, 0)), o).map((x) => x.step), ['limit-add']);
});
t('limit change: rules already at the target limits are kept; a missing token is added without removing anything', () => {
  const cur = () => ({ budget: { dailyLimitUsd: 5, spentUsd: 1, rules: 1, clearsAt: 1 }, units: { limit: 20, spent: 2, rules: 1, clearsAt: 1 } });
  const o = { passkey, mldsa, policy: DUAL_LIMIT_POLICY, dailyLimitUsd: 5, tokens: [{ token: XLM, dailyLimitUnits: 20, params: {} }, { token: USDC, dailyLimitUnits: 5, params: {} }] };
  const s = planAllowanceChange(withBudget([rule(1, [passkey, mldsa]), v2rule(2)], cur), o);
  assert.deepEqual(s.map((x) => x.step), ['limit-add']);
  assert.deepEqual(s[0].guard, { noRecentSpends: DUAL_LIMIT_POLICY, token: USDC }, 'v0.3: the new token unit budget is guarded by that token\'s spend events');
});
t('limit change refuses while another allowance policy is active, and without a hybrid admin rule', () => {
  const o = { passkey, mldsa, policy: DUAL_LIMIT_POLICY, dailyLimitUsd: 5, tokens: [{ token: XLM, dailyLimitUnits: 20, params: {} }] };
  assert.throws(() => planAllowanceChange(withBudget([rule(1, [passkey, mldsa]), everyday(2)], v1b(0)), o), /planPolicyMigration/);
  assert.throws(() => planAllowanceChange(withBudget([rule(0, [passkey]), v2rule(2)], v2b(0, 0, 1)), o), /no durable/);
});
t('review H1: migration resume refuses while another allowance policy is still active (any token)', () => {
  const i = withBudget([rule(1, [passkey, mldsa]), rule(3, [passkey], [USD_POLICY], ['CallContract', USDC])], v1b(0));
  assert.throws(() => planPolicyMigration(i, { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {}, resume: true }), /another allowance policy|other tokens/);
});
t('review M1: every add that creates a fresh budget re-reads the old policy\'s spend events before sending', () => {
  const m = planPolicyMigration(withBudget([rule(1, [passkey, mldsa]), everyday(2)], v1b(0)), { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {} });
  assert.deepEqual(m.at(-1).guard, { noRecentSpends: USD_POLICY });
  const r = planPolicyMigration(withBudget([rule(1, [passkey, mldsa])], v1b(0)), { passkey, mldsa, token: XLM, toPolicy: DUAL_LIMIT_POLICY, params: {}, resume: true });
  assert.deepEqual(r[0].guard, { noRecentSpends: USD_POLICY });
  const a = planAllowanceChange(withBudget([rule(1, [passkey, mldsa])], v1b(0)), { passkey, mldsa, policy: DUAL_LIMIT_POLICY, dailyLimitUsd: 2, tokens: [{ token: XLM, dailyLimitUnits: 10, params: {} }] });
  assert.deepEqual(a[0].guard, { noRecentSpends: DUAL_LIMIT_POLICY });
});
console.log(`\n${n} planner tests passed`);

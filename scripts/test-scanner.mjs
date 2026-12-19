import { StrKey } from '@stellar/stellar-sdk';
// Unit tests for sdk/src/scanner.js: node scripts/test-scanner.mjs
import assert from 'node:assert/strict';
import { validRuleShape } from '../sdk/src/account.js';
import { authorizationProfile } from '../sdk/src/scanner.js';
import { scanAccount, passkeyAloneCan, classifyRule, USD_POLICY, DUAL_LIMIT_POLICY, KNOWN_WASM } from '../sdk/src/scanner.js';
const ACCOUNT = 'CDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD';

const PK = ['External', 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6', 'k1'];
const PQ = ['External', 'CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF', 'k2'];
const MANATEE = ['External', 'CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43', 'k3'];
const G = ['Delegated', 'GDC7HIKHUT5U5X4UTEWM6HFKIMREXU77M2FHPMB5JLRXVADKLOERVYK3'];
const UNKNOWN = ['External', 'CAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA', 'k'];
const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const THRESHOLD = 'CBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const rule = (id, signers, policies = [], context_type = ['Default'], valid_until = null) => ({ id, name: `r${id}`, context_type, signers, policies, valid_until });
const everyday = (id = 1, signers = [PK]) => rule(id, signers, [USD_POLICY], ['CallContract', XLM]);
const ACCT = 'CACCOUNTAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
// Trust evidence as inspectAccount gathers it for a tested, unchanged deployment.
const okConfigs = (rules) => Object.fromEntries(rules.filter((r) => r.policies.includes(USD_POLICY)).map((r) => [r.id, { ok: true, problems: [], notes: [] }]));
const TRUST = (rules, extra = {}) => ({ accountWasm: 'tested', consistent: true, contracts: { ...KNOWN_WASM }, policyConfigs: okConfigs(rules),
  approvals: { assessed: 'partial', reason: 'test window', active: [] }, ...extra });
const scan = (rules, count = rules.length, ledger = 1000, extra) => scanAccount(rules, count, ledger, ACCT, TRUST(rules, extra));
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };

t('passkey-only wallet (before upgrade) is unprotected', () => {
  const s = scan([rule(0, [PK])]);
  assert.equal(s.authorization, 'unprotected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: true, largePayment: true, adminChange: true, upgradeCode: true });
});
t('after step 1 only (ML-DSA added, no everyday rule): protected, passkey alone can do nothing', () => {
  const s = scan([rule(0, [PK, PQ])]);
  assert.equal(s.authorization, 'protected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: false, largePayment: false, adminChange: false, upgradeCode: false });
});
t('wrong order: everyday rule added while rule 0 is still passkey-only -> unprotected', () => {
  assert.equal(scan([rule(0, [PK]), everyday()]).authorization, 'unprotected');
});
t('full upgrade: protected, passkey alone only small payments', () => {
  const s = scan([rule(0, [PK, PQ]), everyday()]);
  assert.equal(s.authorization, 'protected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: true, largePayment: false, adminChange: false, upgradeCode: false });
});
t('leftover passkey-only rule for another contract keeps it unprotected', () => {
  assert.equal(scan([rule(0, [PK, PQ]), everyday(), rule(2, [PK], [], ['CallContract', 'CDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD'])]).authorization, 'unprotected');
});
t('ML-DSA listed but an unknown policy decides -> review, not protected', () => {
  const s = scan([rule(0, [PK, PQ], [THRESHOLD])]);
  assert.equal(s.authorization, 'review');
  assert.equal(passkeyAloneCan(s, ACCT).adminChange, true);
});
t('our policy plus an unknown policy on the same rule -> review', () => {
  assert.equal(scan([rule(0, [PK, PQ]), rule(1, [PK], [USD_POLICY, THRESHOLD], ['CallContract', XLM])]).authorization, 'review');
});
t('delegated G-account signer alone is classical -> unprotected', () => {
  assert.equal(scan([rule(0, [G])]).authorization, 'unprotected');
});
t('unknown verifier without ML-DSA, admin scope, no policy -> unprotected (v0.3 review F2)', () => {
  assert.equal(scan([rule(0, [UNKNOWN])]).authorization, 'unprotected');
});
t('unknown verifier without ML-DSA on a single-contract rule -> review', () => {
  assert.equal(classifyRule(rule(1, [UNKNOWN], [], ['CallContract', 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC']), 0, ACCOUNT).level, 'review');
});
t('agent rule with its (unknown) policy attached -> review, detached -> unprotected', () => {
  const agentPolicy = 'CEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEEE';
  assert.equal(classifyRule(rule(2, [UNKNOWN], [agentPolicy]), 0, ACCOUNT).level, 'review');
  assert.equal(classifyRule(rule(2, [UNKNOWN], []), 0, ACCOUNT).level, 'unprotected');
});
t('Manatee verifier counts as ML-DSA', () => {
  assert.equal(scan([rule(0, [PK, MANATEE])]).authorization, 'protected');
});
t('rules that could not be read -> review, never protected', () => {
  assert.equal(scan([rule(0, [PK, PQ])], 2).authorization, 'review');
});
t('expired passkey-only rule is ignored', () => {
  assert.equal(scan([rule(0, [PK, PQ]), rule(3, [PK], [], ['Default'], 900)]).authorization, 'protected');
});
t('not-yet-expired passkey-only rule still counts', () => {
  assert.equal(scan([rule(0, [PK, PQ]), rule(3, [PK], [], ['Default'], 5000)]).authorization, 'unprotected');
});
t('only capped rules, no ML-DSA anywhere -> review', () => {
  assert.equal(scan([everyday(0)]).authorization, 'review');
});
t('add-test-tighten, mid-way: new hybrid rule added, old passkey-only Default rule still there -> unprotected', () => {
  assert.equal(scan([rule(0, [PK]), rule(1, [PK, PQ]), everyday(2)]).authorization, 'unprotected');
});
t('add-test-tighten, done: old rule removed (ids 1 and 2 remain) -> protected', () => {
  const s = scan([rule(1, [PK, PQ]), everyday(2)], 2);
  assert.equal(s.authorization, 'protected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: true, largePayment: false, adminChange: false, upgradeCode: false });
});
t('passkey-only rule for calls to the account itself is an admin bypass', () => {
  const s = scan([rule(0, [PK, PQ]), rule(1, [PK], [], ['CallContract', ACCT])]);
  assert.equal(s.authorization, 'unprotected');
  assert.equal(passkeyAloneCan(s, ACCT).adminChange, true);
});
t('only an expiring admin rule needs ML-DSA -> review (lockout / expiry risk)', () => {
  assert.equal(scan([rule(0, [PK, PQ], [], ['Default'], 5000)]).authorization, 'review');
});
t('ML-DSA only in a non-admin rule (e.g. one token) is not enough -> review', () => {
  assert.equal(scan([rule(0, [PK, PQ], [], ['CallContract', XLM])]).authorization, 'review');
});

// ---- v0.1.2 regression tests: trust evidence must hold before "protected"
const UPGRADED = [rule(1, [PK, PQ]), everyday(2)];
t('no trust evidence at all -> review, never protected', () => {
  assert.equal(scanAccount(UPGRADED, 2, 1000, ACCT).authorization, 'review');
});
t('untested account Wasm (interface match only) -> review', () => {
  const s = scan(UPGRADED, 2, 1000, { accountWasm: 'untested' });
  assert.equal(s.authorization, 'review'); assert.match(s.issues.join(' '), /not tested/);
});
t('account Wasm unreadable -> review', () => {
  assert.equal(scan(UPGRADED, 2, 1000, { accountWasm: 'unknown' }).authorization, 'review');
});
t('ML-DSA verifier at a known address but with different code -> rule review, account review', () => {
  const s = scan(UPGRADED, 2, 1000, { contracts: { ...KNOWN_WASM, [PQ[1]]: 'ff'.repeat(32) } });
  assert.equal(s.authorization, 'review'); assert.equal(s.results[0].level, 'review');
});
t('passkey verifier code changed -> review (a changed verifier could accept anything)', () => {
  assert.equal(scan(UPGRADED, 2, 1000, { contracts: { ...KNOWN_WASM, [PK[1]]: '00'.repeat(32) } }).authorization, 'review');
});
t('USD policy code changed -> capped rule becomes review', () => {
  const s = scan(UPGRADED, 2, 1000, { contracts: { ...KNOWN_WASM, [USD_POLICY]: '11'.repeat(32) } });
  assert.equal(s.results[1].level, 'review'); assert.equal(s.authorization, 'review');
});
t('verifier identity not checked -> review', () => {
  const c = { ...KNOWN_WASM }; delete c[PQ[1]];
  assert.equal(scan(UPGRADED, 2, 1000, { contracts: c }).authorization, 'review');
});
t('USD policy config invalid (wrong oracle) -> capped rule review', () => {
  const s = scan(UPGRADED, 2, 1000, { policyConfigs: { 2: { ok: false, problems: ['oracle X is not a reviewed price feed'], notes: [] } } });
  assert.equal(s.results[1].level, 'review'); assert.equal(s.authorization, 'review'); assert.match(s.issues.join(' '), /manual review: 2/);
});
t('USD policy config not validated -> review', () => {
  assert.equal(scan(UPGRADED, 2, 1000, { policyConfigs: {} }).authorization, 'review');
});
t('USD policy on a Default rule -> review (policy cannot cap admin)', () => {
  assert.equal(scan([rule(1, [PK, PQ]), rule(2, [PK], [USD_POLICY], ['Default'])]).authorization, 'review');
});
t('rule count changed during the read -> review', () => {
  assert.equal(scan(UPGRADED, 2, 1000, { consistent: false }).authorization, 'review');
});
t('duplicate rule ids -> review', () => {
  assert.equal(scan([rule(1, [PK, PQ]), rule(1, [PK, PQ])], 2).authorization, 'review');
});
t('active token approval -> overall review, while the rules alone stay protected', () => {
  const s = scan(UPGRADED, 2, 1000, { approvals: { assessed: 'partial', reason: 'x', active: [{ token: XLM, spender: 'GSPENDER', amount: '400000000' }] } });
  assert.equal(s.status, 'review'); assert.equal(s.authorization, 'protected'); assert.equal(s.approvals.active.length, 1); assert.match(s.issues.join(' '), /approval/);
});
t('protected rules + partial approval coverage -> overall "partial", never "protected"', () => {
  const s = scan(UPGRADED);
  assert.equal(s.authorization, 'protected'); assert.equal(s.status, 'partial'); assert.equal(s.approvals.coverage, 'partial');
  assert.match(s.caveats.join(' '), /only partly searched/);
});
t('protected rules + approvals not searched (quick scan) -> "partial" with a deep-scan caveat', () => {
  const s = scan(UPGRADED, 2, 1000, { approvals: undefined });
  assert.equal(s.status, 'partial'); assert.equal(s.approvals.coverage, 'none'); assert.match(s.caveats.join(' '), /deep scan/);
});
t('only complete approval coverage with none active gives overall "protected"', () => {
  assert.equal(scan(UPGRADED, 2, 1000, { approvals: { assessed: 'complete', reason: 'indexer', active: [] } }).status, 'protected');
});
t('unprotected rules stay "unprotected" overall regardless of approvals', () => {
  assert.equal(scan([rule(0, [PK])], 1, 1000, { approvals: { assessed: 'complete', reason: '', active: [] } }).status, 'unprotected');
});
t('capped payments are always flagged as not post-quantum protected', () => {
  assert.match(scan(UPGRADED).caveats.join(' '), /not post-quantum protected/);
});
t('review L4: v1 and v2 on the SAME rule are both enforced (stricter): no "limits add up" warning', () => {
  const r = { id: 2, name: 'e', context_type: ['CallContract', 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC'], signers: [['External', 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6', new Uint8Array(65)]], policies: [USD_POLICY, DUAL_LIMIT_POLICY], valid_until: null };
  const issues = scanAccount([r], 1, 1000, 'CC2MUAQJKNIYO3DQSQOP5EAT7GQ72FCPZYKBEXMJMMJTQHDJXZK42JC7', { accountWasm: 'tested', consistent: true, contracts: { ...KNOWN_WASM }, policyConfigs: { 2: { ok: true, problems: [], notes: [] } } }).issues;
  assert.ok(!issues.some((x) => /add up/.test(x)), issues.join(' | '));
});
t('v0.3 B-F1: malformed rule data from an arbitrary contract is refused (no string ids, no markup)', () => {
  const ok = { id: 0, name: 'admin', context_type: ['Default'], signers: [['External', XLM, new Uint8Array(32)]], policies: [], valid_until: null };
  assert.equal(validRuleShape(ok), true);
  for (const bad of [{ id: '<img src=x onerror=alert(1)>' }, { valid_until: '<b>' }, { context_type: ['Default', 'x'] }, { context_type: ['CallContract', '<x>'] },
    { signers: [['External', '<x>', new Uint8Array(1)]] }, { policies: ['<script>'] }, { name: 5 }, { id: -1 }])
    assert.equal(validRuleShape({ ...ok, ...bad }), false, JSON.stringify(Object.keys(bad)));
});
t('profile: hybrid admin + passkey allowance are separate categories with the configured limit shown', () => {
  const rules = [rule(0, [PK, PQ]), everyday(1)];
  const tr = TRUST(rules); tr.policyConfigs[1].budget = { dailyLimitUsd: 2, spentUsd: 0 }; tr.policyConfigs[1].version = 1;
  const s = scanAccount(rules, 2, 1000, ACCT, tr);
  const p = authorizationProfile({ supported: true, scan: s, trust: tr });
  const keys = p.map((c) => c.key);
  assert.ok(keys.includes('hybrid') && keys.includes('passkey-limited'));
  assert.match(p.find((c) => c.key === 'passkey-limited').details[0], /2 USD per rolling 24 h/);
  assert.match(p.find((c) => c.key === 'passkey-limited').risk, /not post-quantum/);
  assert.ok(keys.includes('approvals'), 'approval coverage not complete -> listed');
});
t('profile: untested account code or an inconsistent read never shows "Hybrid enforced" (review B2-M3)', () => {
  const rules = [rule(0, [PK, PQ]), everyday(1)];
  for (const mut of [(tr) => { tr.accountWasm = 'untested'; }, (tr) => { tr.consistent = false; }]) {
    const tr = TRUST(rules); mut(tr);
    const p = authorizationProfile({ supported: true, scan: scanAccount(rules, 2, 1000, ACCT, tr), trust: tr });
    assert.ok(!p.some((c) => c.key === 'hybrid'), 'no enforced card');
    const u = p.find((c) => c.key === 'unverified');
    assert.ok(u && u.ruleIds.includes(0), 'hybrid rule listed as unverified');
  }
});
t('profile: an agent key bound to another rule, or a weak rule scoped to agent-policy, is flagged (v0.3 review #1/#3)', () => {
  const AP2 = 'CAQFHQ3CLPQ5L652EMSVIVNEUFAUDP35ALD4FSRCYFCSHVTY36KVRZNB';
  const kd = new Uint8Array(36 + 8); kd[35] = 7; // bound to rule 7
  const rules = [rule(0, [PK, PQ]), { ...everyday(1), signers: [...everyday(1).signers, ['External', AP2, kd]] },
    { ...everyday(2), context_type: ['CallContract', AP2], policies: [] }];
  const tr = TRUST(rules);
  const p = authorizationProfile({ supported: true, scan: scanAccount(rules, 3, 1000, ACCT, tr), trust: tr }, { agentPolicies: [AP2] });
  const d = p.filter((c) => c.key === 'unverified').flatMap((c) => c.details).join('\n');
  assert.match(d, /Rule 1: holds an agent key bound to rule 7 without the agent policy/);
  assert.match(d, /Rule 2: a rule without ML-DSA can call the agent policy itself/);
});
t('profile v6: a stray rule-bound agent key is "inert", a brake rule is "emergency", neither is unlimited classical', () => {
  const AP6 = 'CCVIARDN7RA7IUEIQOZLEYPYDZC4RVXCRXNMI7KL2M2YULSQOCX2NKXF', BRK = 'CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y';
  const kd = new Uint8Array(44); kd[35] = 1;
  const rules = [rule(0, [PK, PQ]), { ...rule(3, []), signers: [['External', AP6, kd]], policies: [] }, { ...rule(4, [PK]), context_type: ['CallContract', BRK], policies: [] }];
  const tr = TRUST(rules);
  const p = authorizationProfile({ supported: true, scan: scanAccount(rules, 3, 1000, ACCT, tr), trust: tr }, { agentPolicies: [AP6], ruleBoundAgentPolicies: [AP6], agentBrakes: [BRK] });
  const k = (key) => p.find((c) => c.key === key);
  assert.ok(k('inert')?.ruleIds.includes(3));
  assert.ok(k('emergency')?.ruleIds.includes(4));
  assert.ok(!(k('unlimited-classical')?.ruleIds ?? []).some((id) => id === 3 || id === 4));
  // without the v6 flag the same key is a bypass
  const p5 = authorizationProfile({ supported: true, scan: scanAccount(rules, 3, 1000, ACCT, tr), trust: tr }, { agentPolicies: [AP6] });
  assert.ok(p5.some((c) => c.title.startsWith('Agent configuration that bypasses')));
});
t('round 4: an agent public key reused under another verifier or as a G-address is a bypass', () => {
  const AP6 = 'CCVIARDN7RA7IUEIQOZLEYPYDZC4RVXCRXNMI7KL2M2YULSQOCX2NKXF', ED = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
  const pk = new Uint8Array(32).map((_, i) => i + 1);
  const kd = new Uint8Array(44); kd.set(pk); kd[35] = 1;
  const gAddr = StrKey.encodeEd25519PublicKey(Buffer.from(pk));
  const base = [rule(0, [PK, PQ]), rule(1, [['External', AP6, kd]], [AP6])];
  for (const extra of [rule(2, [['External', ED, pk]]), rule(2, [['Delegated', gAddr]])]) {
    const rules = [...base, extra]; const tr = TRUST(rules);
    const p = authorizationProfile({ supported: true, scan: scanAccount(rules, 3, 1000, ACCT, tr), trust: tr }, { agentPolicies: [AP6], ruleBoundAgentPolicies: [AP6] });
    const m = p.find((c) => c.title.startsWith('Agent configuration that bypasses'));
    assert.ok(m && m.details.some((d) => d.startsWith('Rule 2: an agent')), JSON.stringify(p.map((c) => c.title)));
  }
  // positive control: an unrelated key is not flagged
  const rules = [...base, rule(2, [['External', ED, new Uint8Array(32).fill(9)]])]; const tr = TRUST(rules);
  const p = authorizationProfile({ supported: true, scan: scanAccount(rules, 3, 1000, ACCT, tr), trust: tr }, { agentPolicies: [AP6], ruleBoundAgentPolicies: [AP6] });
  assert.ok(!p.some((c) => (c.details ?? []).some((d) => d.includes('public key is also a signer'))));
});
t('profile: a huge configured allowance is shown as configured, never called safe', () => {
  const rules = [rule(0, [PK, PQ]), everyday(1)];
  const tr = TRUST(rules); tr.policyConfigs[1].budget = { dailyLimitUsd: 1e12, spentUsd: 0 };
  const p = authorizationProfile({ supported: true, scan: scanAccount(rules, 2, 1000, ACCT, tr), trust: tr });
  const c = p.find((x) => x.key === 'passkey-limited');
  assert.match(c.details[0], /1000000000000 USD/);
  assert.ok(!JSON.stringify(p).match(/\bsafe\b/i));
});
t('profile: unlimited classical, unverified and unsupported are their own categories', () => {
  const s1 = scan([rule(0, [PK])]);
  assert.ok(authorizationProfile({ supported: true, scan: s1, trust: TRUST([]) }).some((c) => c.key === 'unlimited-classical'));
  const s2 = scan([rule(0, [PK, PQ]), rule(1, [UNKNOWN], [], ['CallContract', XLM])]);
  assert.ok(authorizationProfile({ supported: true, scan: s2, trust: TRUST([]) }).some((c) => c.key === 'unverified'));
  assert.equal(authorizationProfile({ supported: false, reason: 'x' })[0].key, 'unsupported');
});
t('profile: agent rules are listed separately when the agent policy is known', () => {
  const AP = 'CAC3EH72MKQI3ITLCUHUOKK47XAREFVL4FPD3SP33D7LTAJLXZGNGT2U';
  const s = scan([rule(0, [PK, PQ]), rule(1, [['External', AP, 'k']], [AP], ['Default'], 5000)]);
  const p = authorizationProfile({ supported: true, scan: s, trust: TRUST([]) }, { agentPolicies: [AP] });
  assert.ok(p.some((c) => c.key === 'agent' && c.ruleIds.includes(1)));
  assert.ok(!p.some((c) => c.key === 'unverified' && c.ruleIds.includes(1)));
});
console.log(`\n${n} scanner tests passed`);

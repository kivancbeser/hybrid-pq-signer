// Unit tests for sdk/src/scanner.js: node scripts/test-scanner.mjs
import assert from 'node:assert/strict';
import { scanAccount, passkeyAloneCan, USD_POLICY } from '../sdk/src/scanner.js';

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
const scan = (rules, count = rules.length, ledger = 1000) => scanAccount(rules, count, ledger, ACCT);
let n = 0; const t = (name, fn) => { fn(); n++; console.log('ok  ', name); };

t('passkey-only wallet (before upgrade) is unprotected', () => {
  const s = scan([rule(0, [PK])]);
  assert.equal(s.status, 'unprotected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: true, largePayment: true, adminChange: true, upgradeCode: true });
});
t('after step 1 only (ML-DSA added, no everyday rule): protected, passkey alone can do nothing', () => {
  const s = scan([rule(0, [PK, PQ])]);
  assert.equal(s.status, 'protected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: false, largePayment: false, adminChange: false, upgradeCode: false });
});
t('wrong order: everyday rule added while rule 0 is still passkey-only -> unprotected', () => {
  assert.equal(scan([rule(0, [PK]), everyday()]).status, 'unprotected');
});
t('full upgrade: protected, passkey alone only small payments', () => {
  const s = scan([rule(0, [PK, PQ]), everyday()]);
  assert.equal(s.status, 'protected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: true, largePayment: false, adminChange: false, upgradeCode: false });
});
t('leftover passkey-only rule for another contract keeps it unprotected', () => {
  assert.equal(scan([rule(0, [PK, PQ]), everyday(), rule(2, [PK], [], ['CallContract', 'CDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDDD'])]).status, 'unprotected');
});
t('ML-DSA listed but an unknown policy decides -> review, not protected', () => {
  const s = scan([rule(0, [PK, PQ], [THRESHOLD])]);
  assert.equal(s.status, 'review');
  assert.equal(passkeyAloneCan(s, ACCT).adminChange, true);
});
t('our policy plus an unknown policy on the same rule -> review', () => {
  assert.equal(scan([rule(0, [PK, PQ]), rule(1, [PK], [USD_POLICY, THRESHOLD], ['CallContract', XLM])]).status, 'review');
});
t('delegated G-account signer alone is classical -> unprotected', () => {
  assert.equal(scan([rule(0, [G])]).status, 'unprotected');
});
t('unknown verifier without ML-DSA -> review', () => {
  assert.equal(scan([rule(0, [UNKNOWN])]).status, 'review');
});
t('Manatee verifier counts as ML-DSA', () => {
  assert.equal(scan([rule(0, [PK, MANATEE])]).status, 'protected');
});
t('rules that could not be read -> review, never protected', () => {
  assert.equal(scan([rule(0, [PK, PQ])], 2).status, 'review');
});
t('expired passkey-only rule is ignored', () => {
  assert.equal(scan([rule(0, [PK, PQ]), rule(3, [PK], [], ['Default'], 900)]).status, 'protected');
});
t('not-yet-expired passkey-only rule still counts', () => {
  assert.equal(scan([rule(0, [PK, PQ]), rule(3, [PK], [], ['Default'], 5000)]).status, 'unprotected');
});
t('only capped rules, no ML-DSA anywhere -> review', () => {
  assert.equal(scan([everyday(0)]).status, 'review');
});
t('add-test-tighten, mid-way: new hybrid rule added, old passkey-only Default rule still there -> unprotected', () => {
  assert.equal(scan([rule(0, [PK]), rule(1, [PK, PQ]), everyday(2)]).status, 'unprotected');
});
t('add-test-tighten, done: old rule removed (ids 1 and 2 remain) -> protected', () => {
  const s = scan([rule(1, [PK, PQ]), everyday(2)], 2);
  assert.equal(s.status, 'protected');
  assert.deepEqual(passkeyAloneCan(s, ACCT), { smallPayment: true, largePayment: false, adminChange: false, upgradeCode: false });
});
t('passkey-only rule for calls to the account itself is an admin bypass', () => {
  const s = scan([rule(0, [PK, PQ]), rule(1, [PK], [], ['CallContract', ACCT])]);
  assert.equal(s.status, 'unprotected');
  assert.equal(passkeyAloneCan(s, ACCT).adminChange, true);
});
t('only an expiring admin rule needs ML-DSA -> review (lockout / expiry risk)', () => {
  assert.equal(scan([rule(0, [PK, PQ], [], ['Default'], 5000)]).status, 'review');
});
t('ML-DSA only in a non-admin rule (e.g. one token) is not enough -> review', () => {
  assert.equal(scan([rule(0, [PK, PQ], [], ['CallContract', XLM])]).status, 'review');
});
console.log(`\n${n} scanner tests passed`);

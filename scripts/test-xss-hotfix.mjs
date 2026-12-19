// Regression test for the 2026-12-19 security hotfix: a scanned contract returning markup in a context
// rule's `id` (or other fields) must not reach the page. No network; fake RPC client; benign payload.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { xdr, scValToNative, Keypair } from '@stellar/stellar-sdk';
import { inspectAccount, validRuleShape } from '../sdk/src/account.js';

let pass = 0, fail = 0;
const t = async (n, f) => { try { await f(); pass++; console.log('ok  ', n); } catch (e) { fail++; console.log('FAIL', n, '\n     ', e.message); } };
const PAYLOAD = '<img src=x onerror="document.title=1">';
const sym = (s) => xdr.ScVal.scvSymbol(s), str = (s) => xdr.ScVal.scvString(s);
const e = (k, v) => new xdr.ScMapEntry({ key: sym(k), val: v });
const ruleWith = (idVal) => scValToNative(xdr.ScVal.scvMap([e('context_type', xdr.ScVal.scvVec([sym('Default')])), e('id', idVal), e('name', str('x')),
  e('policies', xdr.ScVal.scvVec([])), e('signers', xdr.ScVal.scvVec([])), e('valid_until', xdr.ScVal.scvVoid())]));
const client = (count, rule) => ({ async view(c, fn) { if (fn === 'get_context_rules_count') return count; if (fn === 'get_context_rule') return rule; throw new Error(fn); },
  server: { getLatestLedger: async () => ({ sequence: 1000 }), getLedgerEntries: async () => ({ entries: [] }) } });
const ACC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';

await t('markup in the rule id (ScString) makes the account unsupported', async () => {
  const i = await inspectAccount(client(1, ruleWith(str(PAYLOAD))), ACC);
  assert.equal(i.supported, false); assert.ok(!JSON.stringify(i).includes('<img'));
});
await t('an invalid rule count makes the account unsupported', async () => {
  for (const c of [PAYLOAD, -1, 1e9]) assert.equal((await inspectAccount(client(c, null), ACC)).supported, false);
});
await t('shape check accepts a real OZ rule and refuses odd fields', () => {
  const okRule = { id: 0, name: 'a', context_type: ['Default'], signers: [['Delegated', Keypair.random().publicKey()]], policies: [], valid_until: null };
  assert.equal(validRuleShape(okRule), true);
  for (const bad of [{ valid_until: PAYLOAD }, { context_type: ['CallContract', PAYLOAD] }, { policies: [PAYLOAD] }]) assert.equal(validRuleShape({ ...okRule, ...bad }), false);
});
await t('the web app escapes rule id and valid_until (static check)', () => {
  const src = readFileSync(new URL('../web/app.js', import.meta.url), 'utf8');
  assert.deepEqual(src.match(/\$\{x\.(id|valid_until)\}/g) ?? [], []);
});
console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);

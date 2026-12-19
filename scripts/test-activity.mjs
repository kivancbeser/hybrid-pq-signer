// Offline tests of the activity report (web/activity.js), replacing an agent, and reading an agent-policy v8 account.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { activityReport, fundsMoved, kindOf, totals } from '../web/activity.js';
import { AgentSession, readAgentState, agentCapacity, planAgentRemove, simulateAgentPayment } from '../sdk/src/index.js';

const H = 'a'.repeat(64), log = [
  { at: 1, title: 'paid', agent: 'R', by: 'agent', amount: '0.1', symbol: 'XLM', to: 'G1', outcome: 'confirmed', hash: H, ruleId: 2 },
  { at: 2, title: 'paid', agent: 'R', by: 'agent', amount: '0.2000001', symbol: 'XLM', to: 'G1', outcome: 'paid', hash: H, ruleId: 2 },
  { at: 3, title: 'owner', agent: 'R', by: 'owner', amount: '6', symbol: 'USDC', to: 'G1', outcome: 'confirmed', hash: H, ruleId: 0 },
  { at: 4, title: 'refused', agent: 'R', by: 'agent', amount: '9', to: 'G1', outcome: 'refused', name: 'PoolLimitExceeded', code: 5215, ruleId: 2 },
  { at: 5, title: 'lost', agent: 'R', by: 'agent', amount: '9', to: 'G1', outcome: 'error', why: 'network' },
  { at: 6, title: 'declined', agent: 'R', by: 'owner', amount: '9', to: 'G1', outcome: 'rejected' },
  { at: 7, title: 'suspended', outcome: 'confirmed', hash: H, ruleId: 1 }];
test('money counts as moved only with a confirmed transaction', () => {
  assert.deepEqual(log.map((d) => fundsMoved(d).state), ['yes', 'yes', 'yes', 'no', 'unknown', 'no', 'none']);
  assert.equal(fundsMoved({ amount: '1', outcome: 'confirmed' }).state, 'unknown');
  assert.equal(fundsMoved({ amount: '1', outcome: 'unverified-receipt', hash: H }).state, 'unknown');
  assert.deepEqual(totals(log), { agent: '0.3000001 XLM', owner: '6 USDC', agentCount: 2, ownerCount: 1 });
  assert.deepEqual(log.map(kindOf), ['agent', 'agent', 'owner', 'refused', 'other', 'owner', 'other']);
});
test('the report copies named fields only', () => {
  const x = activityReport({ account: 'C1', agents: [{ name: 'R', ruleId: 2, status: 'active', secret: 'SECRET-A', live: null }], pool: null, log: [{ ...log[0], secret: 'SECRET-B' }], waiting: [{ agent: 'R', amount: '1', symbol: 'XLM', to: 'G1', reason: 'r', mldsaSeed: 'SECRET-C' }], rules: { admin: 0, emergency: 1 } });
  assert.doesNotMatch(JSON.stringify(x), /SECRET/); assert.equal(x.decisions[0].transaction, H); assert.match(x.decisions[0].authorizedBy, /agent's own key/);
});
test('replacing an agent checks the new limits before it removes the old rule', async () => {
  const sent = [], session = new AgentSession({ client: { invokeAsAccount: async (o) => { sent.push(o.fn); return { hash: H }; } }, state: { account: 'CDIKYKPIVP3TK5AILOAGUJQEBKZRBF7TWOQANIP2AWO6LXMVXYWCVPIW', agents: [{ name: 'R', ruleId: 2 }] } });
  const good = { symbols: ['XLM'], maxPerTxUnits: 1, maxPerTxUsd: '0.1', dailyLimitUsd: '0.5', poolLimitUsd: '1', recipients: ['GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA'], lifetimeSeconds: 3600 };
  await assert.rejects(session.replaceAgent(2, 'a name that is far too long', good), /20 characters/);
  await assert.rejects(session.replaceAgent(2, 'R', { ...good, dailyLimitUsd: '0.01' }), /daily/);
  await assert.rejects(session.replaceAgent(9, 'R', good), /no agent/);
  assert.deepEqual(sent, []); assert.equal(session.state.agents.length, 1);
  assert.throws(() => planAgentRemove({ ruleId: -1 }));
});
test('an agent-policy v8 account is read through its own view', async () => {
  const now = BigInt(Math.floor(Date.now() / 1000)), T = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', spend = (age, rule, usd, units) => ({ timestamp: now - BigInt(age), context_rule_id: rule, token_index: 0, usd, units });
  const answers = { get_agent: { params: { oracle: T, max_price_age: 900n, expires_at: now + 99n, max_per_tx_usd: 1n, daily_limit_usd: 1n, recipients: [], tokens: [{ token: T, asset: ['Other', 'XLM'], decimals: 7, max_per_tx_units: 1n, daily_units: 1n, min_price_usd: 1n, max_price_usd: 1n }] } }, status: { suspended: false, revoked: false, spent_usd_24h: 5n }, get_pool: { limit: 9n, spent: 12n, agents: 2, history: [] }, decimals: 14, lastprice: null,
    get_spends: [spend(90_000, 2, 1n, 1n), spend(100, 2, 2n, 20n), spend(50, 2, 3n, 30n), spend(40, 4, 7n, 70n)] };
  const client = { view: async (_, fn) => answers[fn], server: { getContractData: async () => { throw new Error('not found'); } } };
  const st = await readAgentState(client, T, 'CDIKYKPIVP3TK5AILOAGUJQEBKZRBF7TWOQANIP2AWO6LXMVXYWCVPIW', 2);
  assert.equal(st.agent.historyLen, 2); assert.equal(st.agent.tokens[T].spentUnits24h, '0.0000050'); assert.equal(agentCapacity(st).agentLeft, 14);
  answers.status = { ...answers.status, history_available: false }; answers.lastprice = { price: 10n ** 13n, timestamp: now };
  Object.assign(answers.get_agent.params, { recipients: [T], max_per_tx_usd: 10n ** 8n, daily_limit_usd: 10n ** 9n }); Object.assign(answers.get_agent.params.tokens[0], { max_per_tx_units: 10n ** 9n, daily_units: 10n ** 10n, max_price_usd: 10n ** 9n });
  const lost = await readAgentState(client, T, 'CDIKYKPIVP3TK5AILOAGUJQEBKZRBF7TWOQANIP2AWO6LXMVXYWCVPIW', 2);
  assert.equal(lost.historyAvailable, false); assert.equal(simulateAgentPayment(lost, { token: T, to: T, amount: '1' }).error, 'HistoryUnavailable');
  answers.status = { suspended: false, revoked: false, spent_usd_24h: 5n }; answers.get_spends = null; const old = await readAgentState(client, T, 'CDIKYKPIVP3TK5AILOAGUJQEBKZRBF7TWOQANIP2AWO6LXMVXYWCVPIW', 2);
  assert.equal(old.agent.historyLen, null); assert.match(old.caveat, /could not be read/);
});

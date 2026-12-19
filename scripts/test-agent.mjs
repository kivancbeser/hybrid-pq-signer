// EXPERIMENTAL v0.3.0: unit tests for the agent simulator and planners (no network).
// The scenarios mirror contracts/agent-policy/src/test.rs so the simulator and the contract agree.
import assert from 'node:assert/strict';
import { Address } from '@stellar/stellar-sdk';
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { agentSignature, agentSigner, simulateAgentPayment, validateAgentConfig, planAgentDelegation, planAgentReplace, planEmergencyRule, boundAgentKeyData, parseBoundAgentKeyData, planEmergencyCall, planResumeAgents, agentUsdValue, AGENT_ERRORS, AGENT_AUTH_MATRIX, AGENT_LIMITS, agentCapacity, liveHistory } from '../sdk/src/index.js';
import { readFileSync } from 'node:fs';

let pass = 0, fail = 0;
const t = (name, fn) => { try { fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } };

const NOW = 1_797_504_000;
const BACCT = StrKey.encodeContract(Buffer.alloc(32, 8));
const BIND = { account: BACCT, ruleId: 4 };
const boundSigner = (verifier) => ({ verifier, keyData: boundAgentKeyData({ publicKey: new Uint8Array(32).fill(3), ruleId: 4, account: BACCT }) });
const XLM = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const USDC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const SHOP = Keypair.random().publicKey();
const OTHER = Keypair.random().publicKey();

const state = (o = {}) => ({
  now: NOW, suspended: false, maxPriceAge: 900, oracleDecimals: 14,
  agent: {
    revoked: false, expiresAt: NOW + 7 * 86_400, maxPerTxUsd: '5', dailyLimitUsd: '20', recipients: [SHOP], spentUsd24h: '0',
    tokens: {
      [XLM]: { symbol: 'XLM', decimals: 7, maxPerTxUnits: '50', dailyUnits: '200', priceBandUsd: ['0.01', '10'], spentUnits24h: '0' },
      [USDC]: { symbol: 'USDC', decimals: 7, maxPerTxUnits: '10', dailyUnits: '30', priceBandUsd: ['0.95', '1.05'], spentUnits24h: '0' },
    },
    ...o.agent,
  },
  pool: { limitUsd: '30', spentUsd24h: '0', ...o.pool },
  prices: { [XLM]: { price: '0.1', timestamp: NOW }, [USDC]: { price: '0.9998', timestamp: NOW }, ...o.prices },
  ...o.top,
});
const sim = (o, p) => simulateAgentPayment(state(o), { token: XLM, to: SHOP, ...p });

t('within limits: allow, 4 USD recorded', () => {
  const r = sim({}, { amount: '40' });
  assert.equal(r.decision, 'allow'); assert.equal(r.usd, 4); assert.equal(r.after.poolSpentUsd, 4); assert.equal(r.simulated, true);
});
t('per-tx units boundary: 50 passes, 50.0000001 needs human', () => {
  assert.equal(sim({}, { amount: '50' }).decision, 'allow');
  const r = sim({}, { amount: '50.0000001' });
  assert.equal(r.decision, 'needs-human'); assert.equal(r.error, 'PerTxUnitLimitExceeded'); assert.equal(r.code, 5224);
});
t('per-tx USD at 1 USD/XLM: 10 XLM refused', () => {
  assert.equal(sim({ prices: { [XLM]: { price: '1', timestamp: NOW } } }, { amount: '10' }).error, 'PerTxLimitExceeded');
});
t('daily units reached first after 4 x 50 XLM', () => {
  const r = sim({ agent: { spentUsd24h: '20', tokens: { [XLM]: { symbol: 'XLM', decimals: 7, maxPerTxUnits: '50', dailyUnits: '200', priceBandUsd: ['0.01', '10'], spentUnits24h: '200' } } } }, { amount: '0.0000001' });
  assert.equal(r.error, 'AgentUnitLimitExceeded');
});
t('agent USD limit across tokens (USDC after 15 USD of XLM)', () => {
  const o = { agent: { spentUsd24h: '19.999' } };
  assert.equal(sim(o, { token: USDC, amount: '1' }).error, 'AgentDailyLimitExceeded');
});
t('pool shared by agents', () => {
  assert.equal(sim({ pool: { spentUsd24h: '30' } }, { amount: '0.1' }).error, 'PoolLimitExceeded');
});
t('recipient and token allow-lists', () => {
  assert.equal(sim({}, { to: OTHER, amount: '1' }).error, 'RecipientNotAllowed');
  assert.equal(sim({}, { to: OTHER, amount: '0' }).error, 'RecipientNotAllowed');
  assert.equal(sim({}, { token: 'CAOTHER', amount: '1' }).error, 'TokenNotAllowed');
});
t('only plain transfers from the account', () => {
  for (const fn of ['approve', 'transfer_from', 'burn']) assert.equal(sim({}, { fn, amount: '1' }).decision, 'reject');
  assert.equal(sim({}, { from: OTHER, amount: '1' }).error, 'NotAllowed');
  assert.equal(sim({}, { amount: '-1' }).error, 'NegativeAmount');
});
t('prices fail closed (stale, future, missing, zero, out of band)', () => {
  assert.equal(sim({ prices: { [XLM]: { price: '0.1', timestamp: NOW - 901 } } }, { amount: '1' }).error, 'StalePrice');
  assert.equal(sim({ prices: { [XLM]: { price: '0.1', timestamp: NOW + 1 } } }, { amount: '1' }).error, 'StalePrice');
  assert.equal(sim({ prices: { [XLM]: undefined } }, { amount: '1' }).error, 'PriceUnavailable');
  assert.equal(sim({ prices: { [XLM]: { price: '0', timestamp: NOW } } }, { amount: '1' }).error, 'InvalidPrice');
  assert.equal(sim({ prices: { [XLM]: { price: '0.000001', timestamp: NOW } } }, { amount: '1' }).error, 'PriceOutOfBounds');
  assert.equal(sim({ prices: { [XLM]: { price: '0.1', timestamp: NOW - 900 } } }, { amount: '1' }).decision, 'allow');
});
t('suspended, revoked, expired are rejected (not escalated)', () => {
  assert.equal(sim({ top: { suspended: true } }, { amount: '1' }).error, 'Suspended');
  assert.equal(sim({ agent: { revoked: true } }, { amount: '1' }).error, 'Revoked');
  const r = sim({ agent: { expiresAt: NOW } }, { amount: '1' });
  assert.equal(r.error, 'Expired'); assert.equal(r.decision, 'reject');
});
t('first failing check wins, in contract order', () => {
  // Suspended and over the limit: the contract reports Suspended.
  assert.equal(sim({ top: { suspended: true } }, { amount: '1000' }).error, 'Suspended');
  // Wrong token and wrong sender: the contract checks the token first.
  assert.equal(sim({}, { token: 'CAOTHER', from: OTHER, amount: '1' }).error, 'TokenNotAllowed');
});
t('history full refuses', () => {
  assert.equal(sim({ pool: { historyLen: 64 } }, { amount: '1' }).error, 'HistoryFull');
});
t('USD rounding up matches the contract (1 stroop at 0.10 = 1 unit)', () => {
  assert.equal(agentUsdValue(1n, 7, 10n ** 13n, 14), 1n);
  assert.equal(agentUsdValue(50n * 10n ** 7n, 7, 10n ** 14n, 14), 50n * 10n ** 7n);
});
t('validateAgentConfig mirrors install validation', () => {
  const ok = { tokens: [{ token: XLM, maxPerTxUnits: 50, dailyUnits: 200, priceBandUsd: [0.01, 10] }], recipients: [SHOP], maxPerTxUsd: 5, dailyLimitUsd: 20, poolLimitUsd: 30, expiresAt: NOW + 86_400 };
  assert.deepEqual(validateAgentConfig(ok, NOW), []);
  assert.ok(validateAgentConfig({ ...ok, expiresAt: NOW + 31 * 86_400 }, NOW).length);
  assert.ok(validateAgentConfig({ ...ok, recipients: [SHOP, SHOP] }, NOW).length);
  assert.ok(validateAgentConfig({ ...ok, poolLimitUsd: 10 }, NOW).length);
  assert.ok(validateAgentConfig({ ...ok, recipients: Array.from({ length: 17 }, () => Keypair.random().publicKey()) }, NOW).length);
});
t('planAgentDelegation builds a Default rule with valid_until and refuses bad config', () => {
  const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
  const signer = boundSigner(contract);
  const config = { oracle: contract, tokens: [{ token: XLM, asset: 'XLM', maxPerTxUnits: 50, dailyUnits: 200, priceBandUsd: [0.01, 10] }], recipients: [SHOP], maxPerTxUsd: 5, dailyLimitUsd: 20, poolLimitUsd: 30, expiresAt: NOW + 86_400 };
  const p = planAgentDelegation({ agentPolicy: contract, agentSigner: signer, config, validUntilLedger: 123, now: NOW, ...BIND });
  assert.equal(p.steps[0].fn, 'add_context_rule'); assert.equal(p.steps[0].args[0].vec()[0].sym().toString(), 'Default');
  assert.equal(p.steps[0].args[2].u32(), 123); // Option<u32> (was wrongly a vec until the testnet run caught it) assert.equal(p.experimental, true);
  assert.throws(() => planAgentDelegation({ agentPolicy: contract, agentSigner: signer, config: { ...config, maxPerTxUsd: 50 }, validUntilLedger: 123, now: NOW, ...BIND }), /INVALID|invalid/);
  assert.throws(() => planAgentDelegation({ agentPolicy: contract, agentSigner: signer, config, now: NOW, ...BIND }), /validUntilLedger/);
  const brake = StrKey.encodeContract(Buffer.alloc(32, 11));
  const em = planEmergencyRule({ agentBrake: brake, passkeySigner: signer });
  assert.equal(em.steps[0].args[0].vec()[0].sym().toString(), 'CallContract');
  assert.equal(Address.fromScVal(em.steps[0].args[0].vec()[1]).toString(), brake, 'emergency rule targets agent-brake');
  assert.equal(em.steps[0].args[4].map().length, 0, 'no policy on the emergency rule');
  assert.throws(() => planEmergencyRule({ fnGuardPolicy: contract, agentPolicy: contract, passkeySigner: signer }), (e) => e.code === 'EMERGENCY_CONFIG_UNSUPPORTED');
});
t('error table and authorization matrix are complete', () => {
  assert.equal(Object.keys(AGENT_ERRORS).length, 29);
  assert.ok(AGENT_AUTH_MATRIX.every((r) => r.agent && r.passkey && r.hybrid && r.enforcedBy));
  assert.ok(AGENT_AUTH_MATRIX.find((r) => r.action.startsWith('Resume')).passkey.startsWith('no'));
});

t('review F5: contract order inside parse_transfer (negative before recipient; muxed refused)', () => {
  const r = sim({}, { to: OTHER, amount: '-1' });
  assert.equal(r.error, 'NegativeAmount'); assert.equal(r.decision, 'reject');
  const m = sim({}, { to: 'MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAGZFQ', amount: '1' });
  assert.equal(m.error, 'NotAllowed'); assert.equal(m.decision, 'reject');
});
t('review F3: 16 spends per agent per 24 h, then HistoryFull', () => {
  assert.equal(sim({ agent: { historyLen: 15 } }, { amount: '1' }).decision, 'allow');
  assert.equal(sim({ agent: { historyLen: 16 } }, { amount: '1' }).error, 'HistoryFull');
});
t('capacity: only spends of the last 24 h count, like evict() in the contract', () => {
  const now = 1_000_000, h = liveHistory([{ timestamp: now - 86_400, value: 5n }, { timestamp: now - 86_399, value: 7n }, { timestamp: BigInt(now), value: 1n }], now);
  assert.deepEqual([h.count, h.spent, h.nextFreeAt], [2, 8n, now + 1]);
  const cap = agentCapacity({ agent: { historyLen: 3, nextFreeAt: 50 }, pool: { historyLen: 60, nextFreeAt: 40 } });
  assert.deepEqual([cap.agentLeft, cap.poolLeft, cap.paymentsLeft, cap.nextFreeAt], [13, 4, 4, 40]);
  assert.equal(agentCapacity({ agent: { historyLen: null }, pool: { historyLen: 2 } }).agentLeft, null); // unknown is never shown as free
  const rust = readFileSync(new URL('../contracts/agent-policy/src/lib.rs', import.meta.url), 'utf8'), k = (n) => Number(rust.match(new RegExp(`pub const ${n}: u32 = (\\d+);`))[1]);
  assert.deepEqual([k('MAX_AGENT_SPENDS'), k('MAX_HISTORY'), k('MAX_AGENTS'), k('MAX_TOKENS'), k('MAX_RECIPIENTS')], [AGENT_LIMITS.maxAgentSpends, AGENT_LIMITS.maxHistory, AGENT_LIMITS.maxAgents, AGENT_LIMITS.maxTokens, AGENT_LIMITS.maxRecipients]);
});
t('review F2: planAgentReplace removes the whole rule first, never remove_policy', () => {
  const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
  const signer = boundSigner(contract);
  const config = { oracle: contract, tokens: [{ token: XLM, asset: 'XLM', maxPerTxUnits: 50, dailyUnits: 200, priceBandUsd: [0.01, 10] }], recipients: [SHOP], maxPerTxUsd: 5, dailyLimitUsd: 20, poolLimitUsd: 30, expiresAt: NOW + 86_400 };
  const p = planAgentReplace({ oldRuleId: 3, agentPolicy: contract, agentSigner: signer, config, validUntilLedger: 123, now: NOW, ...BIND });
  assert.deepEqual(p.steps.map((x) => x.fn), ['remove_context_rule', 'add_context_rule']);
  assert.ok(!p.steps.some((x) => x.fn === 'remove_policy'));
});
t('review F11: matrix does not claim deployed enforcement for the agent policy', () => {
  for (const r of AGENT_AUTH_MATRIX.filter((x) => /agent-policy|fn-guard/.test(x.enforcedBy))) assert.match(r.enforcedBy, /experimental testnet deployment, unaudited/);
});

t('bound agent key data round-trips and is 76 bytes for a contract account', () => {
  const account = StrKey.encodeContract(Buffer.alloc(32, 5));
  const kd = boundAgentKeyData({ publicKey: new Uint8Array(32).fill(9), ruleId: 258, account });
  assert.equal(kd.length, 76);
  const p = parseBoundAgentKeyData(kd);
  assert.equal(p.ruleId, 258); assert.equal(p.account, account); assert.equal(p.publicKey[0], 9);
  assert.throws(() => boundAgentKeyData({ publicKey: new Uint8Array(31), ruleId: 1, account }));
  assert.throws(() => boundAgentKeyData({ publicKey: new Uint8Array(32), ruleId: 1, account: 'GABC' }));
  assert.equal(parseBoundAgentKeyData(new Uint8Array(10)), null);
});
t('F10: emergency call is suspend/revoke only, passkey only, one rule', () => {
  const account = StrKey.encodeContract(Buffer.alloc(32, 5)), agentPolicy = StrKey.encodeContract(Buffer.alloc(32, 6)), agentBrake = StrKey.encodeContract(Buffer.alloc(32, 12));
  const s = planEmergencyCall({ agentBrake, agentPolicy, account, emergencyRuleId: 4, action: 'suspend' });
  assert.equal(s.contractId, agentBrake, 'emergency calls go to agent-brake');
  assert.throws(() => planEmergencyCall({ agentPolicy, account, emergencyRuleId: 4, action: 'suspend' }), (e) => e.code === 'EMERGENCY_CONFIG_UNSUPPORTED');
  assert.deepEqual([s.fn, s.ruleIds, s.signers], ['suspend', [4], ['passkey']]); assert.equal(s.args.length, 1);
  const r = planEmergencyCall({ agentBrake, agentPolicy, account, emergencyRuleId: 4, action: 'revoke', agentRuleId: 2 });
  assert.equal(r.fn, 'revoke'); assert.equal(r.args.length, 2); assert.match(r.confirm, /permanently/);
  for (const bad of ['resume', 'set_pool_limit', 'transfer', 'add_signer', 'upgrade']) assert.throws(() => planEmergencyCall({ agentBrake, agentPolicy, account, emergencyRuleId: 4, action: bad }), /suspend or revoke/);
  assert.throws(() => planEmergencyCall({ agentBrake, agentPolicy, account, emergencyRuleId: 4, action: 'revoke' }), /agentRuleId/);
  assert.deepEqual(planResumeAgents({ agentPolicy, account }).signers, ['passkey', 'ml-dsa']);
});

t('testnet regression: valid_until is encoded as Option<u32> (the u32 itself), not a vec', () => {
  const contract = StrKey.encodeContract(Buffer.alloc(32, 7));
  const config = { oracle: contract, tokens: [{ token: XLM, asset: 'XLM', maxPerTxUnits: 50, dailyUnits: 200, priceBandUsd: [0.01, 10] }], recipients: [SHOP], maxPerTxUsd: 5, dailyLimitUsd: 20, poolLimitUsd: 30, expiresAt: NOW + 86_400 };
  const p = planAgentDelegation({ agentPolicy: contract, agentSigner: boundSigner(contract), config, validUntilLedger: 123, now: NOW, ...BIND });
  assert.equal(p.steps[0].args[2].switch().name, 'scvU32'); assert.equal(p.steps[0].args[2].u32(), 123);
});

t('review N1: planAgentDelegation refuses a key not bound to (account, ruleId)', () => {
  const pol = StrKey.encodeContract(Buffer.alloc(32, 7)), account = StrKey.encodeContract(Buffer.alloc(32, 8));
  const config = { oracle: pol, tokens: [{ token: XLM, asset: 'XLM', maxPerTxUnits: 50, dailyUnits: 200, priceBandUsd: [0.01, 10] }], recipients: [SHOP], maxPerTxUsd: 5, dailyLimitUsd: 20, poolLimitUsd: 30, expiresAt: NOW + 86_400 };
  const kd = boundAgentKeyData({ publicKey: new Uint8Array(32).fill(1), ruleId: 4, account });
  assert.ok(planAgentDelegation({ agentPolicy: pol, agentSigner: { verifier: pol, keyData: kd }, config, validUntilLedger: 9, now: NOW, account, ruleId: 4 }));
  for (const bad of [{ ruleId: 3 }, { account: StrKey.encodeContract(Buffer.alloc(32, 9)) }]) assert.throws(() => planAgentDelegation({ agentPolicy: pol, agentSigner: { verifier: pol, keyData: kd }, config, validUntilLedger: 9, now: NOW, account, ruleId: 4, ...bad }), (e) => e.code === 'UNBOUND_AGENT_SIGNER');
  assert.throws(() => planAgentDelegation({ agentPolicy: pol, agentSigner: { verifier: StrKey.encodeContract(Buffer.alloc(32, 5)), keyData: kd }, config, validUntilLedger: 9, now: NOW, account, ruleId: 4 }), /bound/);
});

// ---- v6 agent signature format (contract: sig || payload || rule ids, all ids = bound rule)
const at = async (name, fn) => { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } };
t('agentSignature: layout is sig(64) || payload(32) || u32 BE rule ids', () => {
  const sig = new Uint8Array(64).fill(1), pl = new Uint8Array(32).fill(2);
  const out = agentSignature(sig, pl, [7, 258]);
  assert.equal(out.length, 104);
  assert.deepEqual([...out.slice(96)], [0, 0, 0, 7, 0, 0, 1, 2]);
  assert.throws(() => agentSignature(sig, pl, []), /1\.\.8/);
  assert.throws(() => agentSignature(sig, pl, new Array(9).fill(7)), /1\.\.8/);
  assert.throws(() => agentSignature(sig.slice(1), pl, [7]), /64/);
});
await at('agentSigner refuses to sign for any rule but its bound one', async () => {
  const s = agentSigner({ verifier: 'C', keyData: new Uint8Array(1), ruleId: 7, sign: () => new Uint8Array(64) });
  const pl = new Uint8Array(32);
  assert.equal((await s.sign(new Uint8Array(32), { signaturePayload: pl, ruleIds: [7] })).length, 100);
  await assert.rejects(() => s.sign(new Uint8Array(32), { signaturePayload: pl, ruleIds: [0] }), (e) => e.code === 'AGENT_WRONG_RULE');
  await assert.rejects(() => s.sign(new Uint8Array(32), { signaturePayload: pl, ruleIds: [7, 0] }), (e) => e.code === 'AGENT_WRONG_RULE');
  await assert.rejects(() => s.sign(new Uint8Array(32)), /payload/);
});

t('planAgentDelegation refuses a plan without (account, ruleId) binding', () => {
  const c = StrKey.encodeContract(Buffer.alloc(32, 7));
  assert.throws(() => planAgentDelegation({ agentPolicy: c, agentSigner: boundSigner(c), config: {}, validUntilLedger: 9, now: NOW }), (e) => e.code === 'AGENT_BINDING_REQUIRED');
});

{
  // Browsers have no global Buffer: a bare `Buffer.from` in the SDK made the agent-key binding check fail silently
  // in the playground (found before alpha.2). Only `globalThis.Buffer` with a fallback is allowed.
  const { readdirSync, readFileSync } = await import('node:fs');
  const dir = new URL('../sdk/src/', import.meta.url);
  t('SDK sources never use a bare Node Buffer', () => {
    const bad = readdirSync(dir).filter((f) => f.endsWith('.js') && /(?<!globalThis\.)\bBuffer\.(from|alloc|concat)/.test(readFileSync(new URL(f, dir), 'utf8')));
    if (bad.length) throw new Error(bad.join(', '));
  });
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

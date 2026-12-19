// Example 3 · AI-agent delegated spending (EXPERIMENTAL, offline).
//   node examples/agent-delegation.mjs
// Uses the experimental testnet deployment (agent-policy v7 + agent-brake, AGENT_TESTNET). Offline: builds the
// add_context_rule arguments an owner would sign with passkey + ML-DSA, and runs the read-only simulator on a few
// payments. No network, no owner keys. With a client, get the rule id from nextContextRuleId(client, account).
import { Keypair, StrKey } from '@stellar/stellar-sdk';
import { planAgentDelegation, planEmergencyRule, simulateAgentPayment, boundAgentKeyData, AGENT_AUTH_MATRIX, AGENT_TESTNET, TESTNET_CONTRACTS as C } from '../src/index.js';

const now = Math.floor(Date.now() / 1000);
const { agentPolicy, agentBrake } = AGENT_TESTNET;
const account = StrKey.encodeContract(Buffer.alloc(32, 0xac)); // stand-in smart account (offline example)
const ruleId = 5;                                               // online: await nextContextRuleId(client, account)
const shop = Keypair.random().publicKey(), stranger = Keypair.random().publicKey();
// The agent's own ed25519 public key, bound on-chain to (account, ruleId); agent-policy is its verifier.
const agentKey = { verifier: agentPolicy, keyData: boundAgentKeyData({ publicKey: Keypair.random().rawPublicKey(), ruleId, account }) };
const passkey = { verifier: C.webauthnVerifier, keyData: new Uint8Array(65).fill(4) };

const config = {
  oracle: C.reflector, maxPriceAge: 900,
  tokens: [{ token: C.xlm, asset: 'XLM', symbol: 'XLM', maxPerTxUnits: 50, dailyUnits: 200, priceBandUsd: [0.01, 10] }],
  recipients: [shop], maxPerTxUsd: 5, dailyLimitUsd: 20, poolLimitUsd: 30, expiresAt: now + 7 * 86_400,
};
const plan = planAgentDelegation({ agentPolicy, agentSigner: agentKey, config, validUntilLedger: 7_000_000, name: 'shopping-agent', now, account, ruleId });
console.log(`plan: ${plan.steps[0].fn} · authorized by ${plan.steps[0].authorizedBy} · args XDR ${plan.steps[0].args.map((x) => x.toXDR('base64').length).join('+')} bytes (base64)`);
const em = planEmergencyRule({ agentBrake, passkeySigner: passkey });
console.log(`emergency rule: ${em.steps[0].fn} CallContract(agent-brake), passkey only, no policy: it can only suspend or revoke`);

const state = {
  now, suspended: false, maxPriceAge: 900, oracleDecimals: 14,
  agent: { revoked: false, expiresAt: config.expiresAt, maxPerTxUsd: '5', dailyLimitUsd: '20', spentUsd24h: '17', recipients: [shop],
    tokens: { [C.xlm]: { symbol: 'XLM', decimals: 7, maxPerTxUnits: '50', dailyUnits: '200', priceBandUsd: ['0.01', '10'], spentUnits24h: '150' } } },
  pool: { limitUsd: '30', spentUsd24h: '25' },
  prices: { [C.xlm]: { price: '0.12', timestamp: now - 60 } },
};
for (const [label, p] of [
  ['10 XLM to the shop', { token: C.xlm, to: shop, amount: '10' }],
  ['30 XLM to the shop (agent 24 h USD)', { token: C.xlm, to: shop, amount: '30' }],
  ['60 XLM to the shop (per-payment cap)', { token: C.xlm, to: shop, amount: '60' }],
  ['1 XLM to a new address', { token: C.xlm, to: stranger, amount: '1' }],
  ['approve a spender', { token: C.xlm, to: shop, amount: '1', fn: 'approve' }],
]) {
  const r = simulateAgentPayment(state, p);
  console.log(`  ${label.padEnd(40)} → ${r.decision}${r.error ? ` (#${r.code} ${r.error})` : ''}`);
}
console.log('\nwho can do what:'); for (const r of AGENT_AUTH_MATRIX) console.log(`  ${r.action}: agent ${r.agent} · passkey ${r.passkey} · hybrid ${r.hybrid}`);
console.log('\nSIMULATED decisions (offline). The contracts are an experimental testnet deployment, unaudited.');

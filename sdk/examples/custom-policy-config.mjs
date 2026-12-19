// Example 5 · Custom policy configuration (offline).
//   node examples/custom-policy-config.mjs
// Builds install parameters for the deployed v2 dual-limit policy and the experimental agent policy,
// validates them off-chain, and prints the base64 XDR a wallet would pass to add_context_rule /
// add_policy. Combining both policies on one per-token rule makes agent spends count against the
// owner's everyday allowance too (tested in contracts/agent-policy). No network, no keys.
import { Keypair } from '@stellar/stellar-sdk';
import { dualLimitParams, agentParams, validateAgentConfig, TESTNET_CONTRACTS as C } from '../src/index.js';

const now = Math.floor(Date.now() / 1000);
const dual = dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: '25', dailyLimitUnits: '150', priceBandUsd: ['0.02', '5'], maxPriceAge: 900 });
console.log('dual-limit v2 (deployed on testnet) params:', dual.toXDR('base64').slice(0, 60) + '…');
const agentCfg = {
  oracle: C.reflector, tokens: [{ token: C.xlm, asset: 'XLM', symbol: 'XLM', maxPerTxUnits: '20', dailyUnits: '100', priceBandUsd: ['0.02', '5'] }],
  recipients: [Keypair.random().publicKey(), Keypair.random().publicKey()], maxPerTxUsd: '3', dailyLimitUsd: '10', poolLimitUsd: '15', expiresAt: now + 3 * 86_400,
};
const problems = validateAgentConfig(agentCfg, now);
console.log('agent config problems:', problems.length ? problems : 'none');
console.log('agent policy (experimental) params:', agentParams(agentCfg).toXDR('base64').slice(0, 60) + '…');
const bad = { ...agentCfg, maxPerTxUsd: '30', expiresAt: now + 40 * 86_400 };
console.log('a config the contract would refuse:', validateAgentConfig(bad, now));
console.log('\nComposition: rule CallContract(XLM), signer = agent key, policies = [agent policy, dual-limit v2] → the stricter limit wins.');

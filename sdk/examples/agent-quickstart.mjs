// Smallest complete agent integration, on Stellar TESTNET: an account, one limited agent, one payment, one refusal, one stop.
// Throwaway keys and Friendbot funds only.   E2E_TESTNET_WRITE=1 node sdk/examples/agent-quickstart.mjs
import { AgentSession, agentCapacity } from '../src/index.js';
if (process.env.E2E_TESTNET_WRITE !== '1') { console.error('This sends testnet transactions. Set E2E_TESTNET_WRITE=1.'); process.exit(2); }
const SHOP = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA', STRANGER = 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N';

const session = new AgentSession({ onStep: (t) => console.log('·', t) });
await session.create();          // smart account; the owner needs a first key AND an ML-DSA key (here: throwaway software keys)
await session.enableEmergency(); // the first key alone may stop agents, never pay
const agent = await session.addAgent('my agent', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '1', dailyLimitUsd: '2', poolLimitUsd: '5', recipients: [SHOP], lifetimeSeconds: 3600 });

const ok = await session.agentPay(agent.ruleId, { to: SHOP, amount: '0.5' });
console.log('allowed payment:', ok.outcome, ok.hash);
const no = await session.agentPay(agent.ruleId, { to: STRANGER, amount: '0.5' });
console.log('unknown recipient:', no.outcome, no.name);
console.log('payments left in this 24 h window:', agentCapacity(await session.readAgent(agent.ruleId)).paymentsLeft);
console.log('emergency stop:', (await session.suspend()).hash);
const late = await session.agentPay(agent.ruleId, { to: SHOP, amount: '0.5' });
console.log('after the stop:', late.outcome, late.name);
process.exit(ok.outcome === 'confirmed' && no.name === 'RecipientNotAllowed' && late.name === 'Suspended' ? 0 : 1);

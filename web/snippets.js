// The SDK examples shown on the Developers page. scripts/test-ui.mjs runs the ones marked `run` exactly as printed.
export const SNIPPETS = [
  { id: 'evaluate', for: 'agents', title: 'Ask before paying', text: 'Evaluates a payment against an agent\'s limits. Local, no network.', run: 'offline', demo: true, code: `import { simulateAgentPayment } from 'hybrid-pq-signer-sdk';

const now = Math.floor(Date.now() / 1000);
const usdc = { symbol: 'USDC', decimals: 7, maxPerTxUnits: '5', dailyUnits: '50',
  priceBandUsd: ['0.95', '1.05'] };
const state = {
  now, suspended: false,
  agent: { revoked: false, expiresAt: now + 3600, maxPerTxUsd: '5', dailyLimitUsd: '8',
    spentUsd24h: '3', recipients: ['data-shop'], tokens: { usdc } },
  pool: { limitUsd: '10', spentUsd24h: '5.5' },
  prices: { usdc: { price: '1', timestamp: now } },
};
const r = simulateAgentPayment(state, { token: 'usdc', to: 'data-shop', amount: '7.5' });
console.log(r.decision, r.error); // needs-human PerTxUnitLimitExceeded` },
  { id: 'x402', for: 'agents', title: 'Buy over x402 inside the limits', text: 'Creates a throwaway testnet treasury, adds one agent and buys. Sends real testnet transactions.', code: `import { AgentSession, payX402 } from 'hybrid-pq-signer-sdk';

const shop = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA';
const session = new AgentSession({});
await session.create({ ownerKind: 'software', startXlm: 50 });
const agent = await session.addAgent('buyer', { symbols: ['XLM'], maxPerTxUnits: 2,
  maxPerTxUsd: '0.5', dailyLimitUsd: '1', poolLimitUsd: '1.5',
  recipients: [shop], lifetimeSeconds: 86400 });

const url = 'https://hybrid-pq-signer-experimental.vercel.app/api/x402?item=sample';
const r = await payX402(session, url, { by: agent.ruleId });
console.log(r.outcome, r.hash); // paid | refused (nothing sent) | declined` },
  { id: 'inspect', for: 'wallets', title: 'Inspect a smart account', text: 'Reads every authorization rule and lists what one classical key can still do alone.', run: 'testnet-read', code: `import { createClient, inspectAccount } from 'hybrid-pq-signer-sdk';

const client = createClient({
  readSource: 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J' });
const account = await inspectAccount(client,
  'CDKZRRNAVLQPAQWT7HVRSJTQ75DH6MXLAONWU5B37MYPSEIW5CUDVZR5', { mode: 'quick' });
console.log(account.scan.authorization, account.passkeyAloneCan);` },
  { id: 'plan', for: 'wallets', title: 'Plan an upgrade, then run it step by step', text: 'Add, test, protect, tighten. The planner offers the next step only after the chain shows the previous one.', code: `import { inspectAccount, planUpgrade, assertPlanCurrent } from 'hybrid-pq-signer-sdk';

// passkey, mldsa: your two signers. token, policy, params: see the complete example.
const acct = await inspectAccount(client, account, { mode: 'quick' });
const [step] = planUpgrade(acct, { passkey, mldsa, token, policy, params,
  testEvidence, testRecipient });
if (step) {
  await assertPlanCurrent(client, account, step); // refuse if the rules changed meanwhile
  await client.invokeAsAccount({ feePayer, account, ...step,
    signers: step.signers.map((s) => (s === 'passkey' ? passkey : mldsa)) });
}` },
  { id: 'capacity', for: 'treasuries', title: 'Read what an agent may still spend', text: 'Limits, budgets and free payment slots, read from the contract.', run: 'testnet-read', code: `import { createClient, readAgentState, agentCapacity, AGENT_TESTNET } from 'hybrid-pq-signer-sdk';

const client = createClient({
  readSource: 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J' });
const state = await readAgentState(client, AGENT_TESTNET.agentPolicy,
  'CDIKYKPIVP3TK5AILOAGUJQEBKZRBF7TWOQANIP2AWO6LXMVXYWCVPIW', 2);
console.log(state.agent.dailyLimitUsd, state.agent.spentUsd24h, state.suspended);
console.log(agentCapacity(state).paymentsLeft);` },
  { id: 'stop', for: 'treasuries', title: 'Stop every agent with one key', text: 'The emergency rule can suspend or revoke. It can never pay.', code: `import { planEmergencyCall, planResumeAgents, AGENT_TESTNET } from 'hybrid-pq-signer-sdk';

const { agentPolicy, agentBrake } = AGENT_TESTNET;
const stop = planEmergencyCall({ agentBrake, account, emergencyRuleId, action: 'suspend' });
// sign \`stop\` with the owner's first key alone

const resume = planResumeAgents({ agentPolicy, account, adminRuleId: 0 });
// sign \`resume\` with both owner keys` },
];

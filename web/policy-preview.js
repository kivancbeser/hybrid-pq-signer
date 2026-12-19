// Example data for the interactive policy preview. The decision itself comes from the SDK's simulateAgentPayment,
// the same model the Playground and the MCP server use. Nothing here reads the network, signs or sends.
import { simulateAgentPayment } from '../sdk/src/agent.js';

const NOW = 1_800_000_000; // fixed clock: an example never expires while the page is open
export const ASSETS = { USDC: { price: '1', max: 8, step: 0.1 }, XLM: { price: '0.2', max: 40, step: 0.5 } }; // example prices
export const PAYEES = { shop: 'Data shop', ops: 'Network health service', unknown: 'Unknown address' };
const token = (symbol, maxPerTxUnits, band) => ({ symbol, decimals: 7, maxPerTxUnits, dailyUnits: '1000', priceBandUsd: band });
const agent = (maxUsd, day, spent, to) => ({ revoked: false, expiresAt: NOW + 86_400, maxPerTxUsd: String(maxUsd), dailyLimitUsd: String(day), recipients: [to], spentUsd24h: String(spent),
  tokens: { USDC: token('USDC', String(maxUsd), ['0.95', '1.05']), XLM: token('XLM', String(maxUsd * 5), ['0.05', '1']) } });

export const fresh = () => ({
  suspended: false,
  agents: { research: { name: 'Research agent', job: 'Buys market data', ...agent(5, 8, 3, 'shop') }, ops: { name: 'Operations agent', job: 'Pays for monitoring', ...agent(2, 4, 2.5, 'ops') } },
  pool: { limitUsd: '10', spentUsd24h: '5.5' },
});
export const SCENARIOS = {
  approved: { label: 'Approved purchase', agent: 'research', to: 'shop', amount: '3.5', asset: 'USDC' },
  recipient: { label: 'Unknown recipient', agent: 'research', to: 'unknown', amount: '3.5', asset: 'USDC' },
  budget: { label: 'Over budget', agent: 'ops', to: 'ops', amount: '1.8', asset: 'USDC' },
  suspended: { label: 'Suspended agent', agent: 'research', to: 'shop', amount: '3.5', asset: 'USDC', suspended: true },
  owner: { label: 'Owner approval', agent: 'research', to: 'shop', amount: '7.5', asset: 'USDC' },
};
// The five questions on screen, and the SDK checks each one stands for.
export const ROWS = [
  { key: 'active', label: 'Permission is active', checks: ['agent not revoked', 'account not suspended', 'delegation not expired'] },
  { key: 'recipient', label: 'Recipient is approved', checks: ['recipient allowed'] },
  { key: 'payment', label: 'Within the limit per payment', checks: ['per-transaction unit cap', 'per-transaction USD cap'] },
  { key: 'agent', label: 'Within this agent\'s budget', checks: ['agent 24 h units', 'agent 24 h USD'] },
  { key: 'pool', label: 'Within the shared budget', checks: ['shared pool 24 h USD'] },
];
/** Exact money text: at least two decimals, never rounds away a digit that decides. */
export const money = (v) => { const [i, f = ''] = (typeof v === 'number' ? v.toFixed(7) : String(v)).split('.'); return `${i}.${f.replace(/0+$/, '').padEnd(2, '0')}`; };
export const left = (limit, spent) => Math.max(0, Math.round((Number(limit) - Number(spent)) * 1e7) / 1e7);
export const validAmount = (s) => /^\d{1,6}(\.\d{1,7})?$/.test(s) && Number(s) > 0;

export function evaluate(state, { agent: key, to, amount, asset }) {
  const a = state.agents[key], prices = Object.fromEntries(Object.entries(ASSETS).map(([k, v]) => [k, { price: v.price, timestamp: NOW }]));
  const sim = simulateAgentPayment({ now: NOW, suspended: state.suspended, maxPriceAge: 900, agent: a, pool: state.pool, prices }, { token: asset, to, amount });
  const rows = ROWS.map((r) => { const c = sim.checks.filter((x) => r.checks.includes(x.check)); return { key: r.key, label: r.label, ok: c.length > 0 && c.every((x) => x.ok) }; });
  return { decision: sim.decision, error: sim.error, code: sim.code, usd: sim.usd ?? null, after: sim.after ?? null, rows, stopAt: sim.error ? rows.findIndex((r) => !r.ok) : -1 };
}
/** The state after an allowed payment of the preview. Owner-approved payments do not touch the agents' budgets. */
export function spend(state, key, after) {
  return { ...state, agents: { ...state.agents, [key]: { ...state.agents[key], spentUsd24h: after.agentSpentUsd } }, pool: { ...state.pool, spentUsd24h: after.poolSpentUsd } };
}

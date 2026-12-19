// End-to-end on Stellar TESTNET: an agent whose key is split across Fystack's mpcium cluster pays under on-chain
// limits set by a passkey + ML-DSA owner. Writes evidence.json. Needs the cluster (README) and Docker.
//   node demo.mjs            full run, including stopping nodes to prove the 2-of-3 threshold
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { AgentSession } from '../../sdk/src/index.js';
import { DATA_SHOP, UNLISTED_PAYEE } from '../../x402/merchant.mjs';
import { connectCluster } from './mpc-agent.mjs';

const docker = (...a) => execFileSync('docker', ['compose', ...a], { cwd: new URL('.', import.meta.url).pathname, stdio: 'pipe' });
const steps = [];
const rec = (name, expected, { name: error, ...r }) => { const ok = expected === r.outcome && (!r.expectCode || r.expectCode === r.code); steps.push({ name, expected, ...r, error, ok }); console.log(ok ? 'PASS' : 'FAIL', name, r.outcome, error ?? '', r.hash ?? ''); };
const cluster = await connectCluster();
const t0 = Date.now(); const key = await cluster.createKey(); const keygenMs = Date.now() - t0;
console.log('threshold key', key.publicKey.toString('hex'), keygenMs, 'ms');

const s = new AgentSession({ onStep: (x) => console.log('·', x) });
const acct = await s.create({ startXlm: 30 });
const em = await s.enableEmergency();
const signTimes = [];
const agent = await s.addAgent('mpc-agent', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '0.5', dailyLimitUsd: '1', poolLimitUsd: '1.5', recipients: [DATA_SHOP], lifetimeSeconds: 86_400 },
  { publicKey: key.publicKey, label: 'Fystack mpcium, 2-of-3', sign: async (d) => { const t = Date.now(); const x = await cluster.sign(key, d, { timeoutMs: 25_000 }); signTimes.push(Date.now() - t); return x; } });
const pay = async (to, amount) => { for (let i = 0; ; i++) { try { return await s.agentPay(agent.ruleId, { to, amount }); } catch (e) { if (e.code !== 'MPC_LEADING_ZERO' || i > 3) throw e; } } };

rec('agent pays 1 XLM to the allowed shop (threshold signature)', 'confirmed', await pay(DATA_SHOP, '1'));
rec('agent pays 1 XLM to an unlisted recipient', 'refused', { ...(await pay(UNLISTED_PAYEE, '1')), expectCode: 5212 });
rec('agent pays 3 XLM, above its 2 XLM cap', 'refused', { ...(await pay(DATA_SHOP, '3')), expectCode: 5224 });
docker('stop', 'node2');
// The cluster may first pick the stopped node; it takes a while to notice. Retry and record how long failover took.
{ const t = Date.now(); let r; for (let i = 0; i < 8; i++) { r = await pay(DATA_SHOP, '0.5').catch((e) => ({ outcome: 'no signature', message: String(e.message).slice(0, 160) })); if (r.outcome !== 'no signature') break; await new Promise((x) => setTimeout(x, 5000)); }
  rec('one MPC node offline: the other two still sign', 'confirmed', { ...r, failoverMs: Date.now() - t }); }
docker('stop', 'node1');
rec('two MPC nodes offline: one share cannot sign', 'no signature', await pay(DATA_SHOP, '0.5').then((r) => r, (e) => ({ outcome: 'no signature', message: String(e.message).slice(0, 160) })));
docker('start', 'node1', 'node2'); await new Promise((r) => setTimeout(r, 15_000));
rec('owner revokes the agent (first factor alone, agent-brake)', 'confirmed', await s.revoke(agent.ruleId));
rec('revoked agent tries again: the cluster signs, the chain refuses', 'refused', await pay(DATA_SHOP, '0.5'));
const out = { date: new Date().toISOString(), network: 'testnet', engine: 'github.com/fystack/mpcium 0.4.1 (Docker image), client @fystack/mpcium-ts 0.3.2', threshold: '2 of 3 nodes, all on one computer', ownerFirstFactor: 'software P-256 key (not Touch ID)',
  account: acct.account, deployHash: acct.deployHash, emergencyHash: em.hash, agentRule: agent.ruleId, agentRuleHash: agent.hash, agentPublicKey: key.publicKey.toString('hex'), agentPolicy: s.contracts.agentPolicy, keygenMs, signMs: signTimes, steps };
writeFileSync(new URL('./evidence.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');
await cluster.close();
const ok = steps.filter((x) => x.ok).length; console.log(`${ok}/${steps.length} as expected`); process.exit(ok === steps.length ? 0 : 1);

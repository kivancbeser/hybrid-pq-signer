#!/usr/bin/env node
// agent-policy v7 against the EXPERIMENTAL v8 on Stellar TESTNET: the same steps on fresh disposable accounts, in turns.
// v7 stays the default everywhere else. Throwaway keys and Friendbot funds only.
//   E2E_TESTNET_WRITE=1 node scripts/bench-v8-testnet.mjs [accounts-per-version=3] [payments=12]
//   V8_WASM=path/to/agent_policy_v8.wasm   deploys the v8 contract once, if deployments/testnet-v8-experiment.json does not exist
// Every fee is read back from the ledger after the transaction.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { AgentSession, SESSION_TESTNET, AGENT_TESTNET, createClient } from '../sdk/src/index.js';
import { buildInfo } from './version.mjs';
const { Keypair, Operation, Address, scValToNative } = createRequire(new URL('../sdk/package.json', import.meta.url))('@stellar/stellar-sdk');
if (process.env.E2E_TESTNET_WRITE !== '1') { console.error('This sends testnet transactions. Set E2E_TESTNET_WRITE=1.'); process.exit(2); }
const [ACCOUNTS, PAYMENTS] = [Number(process.argv[2] ?? 3), Number(process.argv[3] ?? 12)];
const SHOP = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA', STRANGER = 'GAEFCNIMNRUMSH462SVZGQHNEL44OGCZPJ6YC6PXA3Z3B7ZYEXWYDY3N';
const DEP = new URL('../deployments/testnet-v8-experiment.json', import.meta.url);

async function deploy() {
  const wasm = readFileSync(process.env.V8_WASM), hash = createHash('sha256').update(wasm).digest();
  const kp = Keypair.random(); // used once, never stored
  const fb = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`); if (!fb.ok) throw new Error(`friendbot ${fb.status}`);
  const c = createClient({ readSource: kp.publicKey() });
  const up = await c.sendOp(kp, Operation.uploadContractWasm({ wasm }));
  const dep = await c.sendOp(kp, Operation.createCustomContract({ address: new Address(kp.publicKey()), wasmHash: hash, salt: crypto.getRandomValues(new Uint8Array(32)), constructorArgs: [new Address(AGENT_TESTNET.agentBrake).toScVal()] }));
  const d = { network: 'testnet', status: 'EXPERIMENT for fee measurement only. Unaudited. Not used by the SDK defaults, the Playground or the demo; agent-policy v7 stays the default.', agentPolicyV8: { address: scValToNative(dep.result), wasmHash: hash.toString('hex'), wasmBytes: wasm.length, uploadTx: up.hash, deployTx: dep.hash, uploadFeeStroops: up.feeChargedStroops, deployFeeStroops: dep.feeChargedStroops, agentBrake: AGENT_TESTNET.agentBrake, source: 'contracts/agent-policy-v8', date: new Date().toISOString() } };
  writeFileSync(DEP, JSON.stringify(d, null, 2) + '\n'); return d;
}
const dep = existsSync(DEP) ? JSON.parse(readFileSync(DEP)) : await deploy();
const V8 = dep.agentPolicyV8.address; console.log('v8', V8);

const rows = [], checks = [], errors = [];
async function ledger(server, hash) {
  const r = await server.getTransaction(hash), res = r.envelopeXdr.v1().tx().ext().sorobanData().resources(), m = r.resultMetaXdr;
  const x = (m.switch() === 4 ? m.v4() : m.v3()).sorobanMeta().ext().v1();
  return { fee: Number(r.resultXdr.feeCharged()), rent: Number(x.rentFeeCharged()), nonRefundable: Number(x.totalNonRefundableResourceFeeCharged()), instructions: res.instructions(), writeBytes: res.writeBytes() };
}
async function one(version, i) {
  const contracts = { ...SESSION_TESTNET, ...AGENT_TESTNET, ...(version === 'v8' ? { agentPolicy: V8 } : {}) };
  const s = new AgentSession({ contracts }); await s.create({ startXlm: 30 }); const n = `${version} #${i + 1}`;
  const put = async (kind, r) => { if (!r.hash || (r.outcome && r.outcome !== 'confirmed')) throw new Error(`${n} ${kind}: ${r.outcome} ${r.name ?? r.message}`); rows.push({ version, kind, account: s.account, hash: r.hash, ...await ledger(s.client.server, r.hash) }); console.log(n, kind.padEnd(22), rows.at(-1).fee); };
  const check = (name, ok, detail) => { checks.push({ version, account: s.account, name, ok, detail }); if (!ok) console.log('FAIL', n, name, detail); };
  await s.enableEmergency();
  const lim = { symbols: ['XLM'], maxPerTxUnits: 1, maxPerTxUsd: '0.5', dailyLimitUsd: '5', poolLimitUsd: '10', recipients: [SHOP], lifetimeSeconds: 7200 };
  const a = await s.addAgent('bench-1', lim); await put('install-first-agent', a);
  const b = await s.addAgent('bench-2', lim); await put('install-second-agent', b);
  const pay = (id, o = {}) => s.agentPay(id, { to: SHOP, amount: '0.1', ...o });
  await put('first-payment', await pay(a.ruleId));
  for (let k = 1; k < PAYMENTS; k++) await put('later-payment', await pay(a.ruleId));
  await put('second-agent-first', await pay(b.ruleId));
  const st = await s.readAgent(a.ruleId), used = Number(st.pool.spentUsd24h), own = Number(st.agent.spentUsd24h);
  check('both agents count in the shared budget, one in its own', st.historyAvailable && used > own && own > 0, `own ${own} of shared ${used} USD`);
  for (const [name, o, want] of [['unlisted recipient', { to: STRANGER }, 'RecipientNotAllowed'], ['above the limit per payment', { amount: '1.1' }, 'PerTxUnitLimitExceeded']]) { const r = await pay(a.ruleId, o); check(`${name} is refused`, r.outcome === 'refused' && r.name === want, r.name); }
  await put('emergency-stop', await s.suspend()); let r = await pay(a.ruleId); check('a stopped agent is refused', r.name === 'Suspended', r.name);
  await put('owner-resume', await s.resume()); await put('payment-after-resume', await pay(a.ruleId));
  const rep = await s.replaceAgent(b.ruleId, 'bench-3', lim); await put('replace-agent-install', rep);
  const after = await s.readAgent(rep.ruleId); check('replacing an agent does not reset the shared budget', Number(after.pool.spentUsd24h) >= used, `${used} -> ${after.pool.spentUsd24h} USD`);
}
const started = new Date().toISOString();
for (let i = 0; i < ACCOUNTS; i++) for (const r of await Promise.allSettled([one('v7', i), one('v8', i)])) if (r.status === 'rejected') { errors.push(String(r.reason?.message ?? r.reason).slice(0, 240)); console.log('ERROR', errors.at(-1)); }
const med = (a) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const summary = {};
for (const kind of [...new Set(rows.map((r) => r.kind))]) { summary[kind] = {}; for (const v of ['v7', 'v8']) { const g = rows.filter((r) => r.kind === kind && r.version === v); if (g.length) summary[kind][v] = { n: g.length, accounts: new Set(g.map((x) => x.account)).size, feeMedian: med(g.map((x) => x.fee)), feeMin: Math.min(...g.map((x) => x.fee)), feeMax: Math.max(...g.map((x) => x.fee)), rentMedian: med(g.map((x) => x.rent)) }; } }
const bi = buildInfo();
writeFileSync(new URL('../docs/v030/bench-v8-testnet.json', import.meta.url), JSON.stringify({ started, finished: new Date().toISOString(), network: 'Stellar testnet', source: { version: bi.version, commit: bi.commit, modified: bi.modified }, unit: 'stroops charged, read back from the ledger', contracts: { v7: AGENT_TESTNET.agentPolicy, v8: V8, v8WasmHash: dep.agentPolicyV8.wasmHash }, amount: '0.1 XLM', ownerKeys: 'software P-256 + ML-DSA-44 (not Touch ID)', notMeasured: 'payments a day or more apart; mainnet', summary, checks, errors, rows }, null, 1) + '\n');
console.table(Object.fromEntries(Object.entries(summary).map(([k, x]) => [k, { n: x.v7?.n + '/' + x.v8?.n, v7: x.v7?.feeMedian, v8: x.v8?.feeMedian }])));
const bad = checks.filter((c) => !c.ok).length; console.log(`${checks.length - bad}/${checks.length} checks, ${errors.length} errors`); process.exit(bad || errors.length ? 1 : 0);

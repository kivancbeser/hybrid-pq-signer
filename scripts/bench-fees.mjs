#!/usr/bin/env node
// Cost and latency of real TESTNET payments, with the fee split into its parts. Uses the deployed contracts and throwaway
// Friendbot accounts; deploys no contract code.   E2E_TESTNET_WRITE=1 node scripts/bench-fees.mjs [accounts=3] [payments-per-agent=12]
// Every number is read back from the ledger: feeCharged, the Soroban fee breakdown in the transaction meta, declared resources.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { AgentSession, SESSION_TESTNET } from '../sdk/src/index.js';
import { buildInfo } from './version.mjs';
const { Operation, nativeToScVal, Address } = createRequire(new URL('../sdk/package.json', import.meta.url))('@stellar/stellar-sdk');
if (process.env.E2E_TESTNET_WRITE !== '1') { console.error('This sends testnet transactions. Set E2E_TESTNET_WRITE=1.'); process.exit(2); }
const [ACCOUNTS, PAYMENTS] = [Number(process.argv[2] ?? 3), Number(process.argv[3] ?? 12)];
const SHOP = 'GC3QXBHDHFUM4NSEPRFBXVHAPONA3YWY6VYWH5KW5LNWWSWBUNVSMDYA', XLM = SESSION_TESTNET.tokens.XLM.token, AMOUNT = 1_000_000n; // 0.1 XLM
const rows = [], errors = [];

async function ledger(server, hash) {
  const r = await server.getTransaction(hash), sd = r.envelopeXdr.v1().tx().ext().sorobanData(), res = sd.resources();
  const meta = r.resultMetaXdr, v = meta.switch(), sm = (v === 4 ? meta.v4() : meta.v3()).sorobanMeta(), x = sm.ext().v1();
  const fp = res.footprint();
  return { feeChargedStroops: Number(r.resultXdr.feeCharged()), nonRefundable: Number(x.totalNonRefundableResourceFeeCharged()), refundable: Number(x.totalRefundableResourceFeeCharged()), rent: Number(x.rentFeeCharged()),
    envelopeBytes: r.envelopeXdr.toXDR().length, instructions: res.instructions(), writeBytes: res.writeBytes(), readOnlyEntries: fp.readOnly().length, readWriteEntries: fp.readWrite().length };
}
async function measure(kind, account, server, prepare, submit) {
  try {
    const t0 = Date.now(), p = await prepare(), t1 = Date.now(), r = await submit(p), t2 = Date.now();
    rows.push({ kind, account, hash: r.hash, simulatedResourceFee: p.minResourceFee ?? null, prepareMs: t1 - t0, confirmMs: t2 - t1, ...await ledger(server, r.hash) });
    console.log(kind.padEnd(24), rows.at(-1).feeChargedStroops, r.hash.slice(0, 8));
  } catch (e) { errors.push({ kind, account, error: String(e.message).slice(0, 200) }); console.log(kind, 'ERROR', e.message.slice(0, 160)); }
}
async function one(i) {
  const s = new AgentSession({}); await s.create({ startXlm: 30 }); await s.enableEmergency();
  const lim = { symbols: ['XLM'], maxPerTxUnits: 1, maxPerTxUsd: '0.5', dailyLimitUsd: '5', poolLimitUsd: '10', recipients: [SHOP], lifetimeSeconds: 7200 };
  const a1 = await s.addAgent('bench-1', lim), a2 = await s.addAgent('bench-2', lim), c = s.client, n = `account ${i + 1}`;
  const args = s.transferArgs({ to: SHOP, amount: AMOUNT }), call = { feePayer: s.feePayer, account: s.account, contractId: XLM, fn: 'transfer', args };
  const agent = (kind, a) => measure(kind, n, c.server, () => c.prepareAccountCall({ ...call, signers: [s.agentSigner(a.ruleId)], ruleIds: [a.ruleId] }), (p) => c.submit(p.tx, s.feePayer));
  const payer = s.feePayer, plain = () => measure('plain-account', n, c.server, async () => ({}), () => c.sendOp(payer, Operation.invokeContractFunction({ contract: XLM, function: 'transfer', args: [new Address(payer.publicKey()).toScVal(), new Address(SHOP).toScVal(), nativeToScVal(AMOUNT, { type: 'i128' })] })));
  await agent('agent-first', a1);
  for (let k = 1; k < PAYMENTS; k++) await agent('agent-later', a1);
  await agent('second-agent-first', a2);
  for (let k = 0; k < 5; k++) await measure('owner-hybrid', n, c.server, () => c.prepareAccountCall({ ...call, signers: s.owner, ruleIds: [0] }), (p) => c.submit(p.tx, s.feePayer));
  for (let k = 0; k < 5; k++) await plain();
}
const started = new Date().toISOString();
for (const r of await Promise.allSettled(Array.from({ length: ACCOUNTS }, (_, i) => one(i)))) if (r.status === 'rejected') errors.push({ error: String(r.reason?.message ?? r.reason).slice(0, 200) });
const q = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.max(0, Math.ceil(p * s.length) - 1)] : null; };
const FIELDS = ['feeChargedStroops', 'nonRefundable', 'refundable', 'rent', 'simulatedResourceFee', 'envelopeBytes', 'instructions', 'writeBytes', 'readOnlyEntries', 'readWriteEntries', 'prepareMs', 'confirmMs'];
const summary = {};
for (const kind of [...new Set(rows.map((r) => r.kind))]) { const g = rows.filter((r) => r.kind === kind); summary[kind] = { n: g.length }; for (const f of FIELDS) { const v = g.map((r) => r[f]).filter((x) => x != null); if (v.length) summary[kind][f] = { min: q(v, 0), median: q(v, 0.5), ...(v.length >= 20 ? { p95: q(v, 0.95) } : {}), max: q(v, 1) }; } }
const b = buildInfo();
writeFileSync(new URL('../docs/v030/bench-fees.json', import.meta.url), JSON.stringify({ started, finished: new Date().toISOString(), network: 'Stellar testnet', source: { version: b.version, commit: b.commit, modified: b.modified }, accounts: ACCOUNTS, amount: '0.1 XLM', ownerFirstFactor: 'software P-256 key (not Touch ID)', agentPolicy: new AgentSession({}).contracts.agentPolicy,
  note: 'p95 only where n >= 20. feeCharged = inclusion fee + nonRefundable + refundable; rent is part of refundable. confirmMs polls once per second.', summary, errors, rows }, null, 1) + '\n');
console.log(JSON.stringify(summary, null, 1), errors.length, 'errors'); process.exit(errors.length ? 1 : 0);

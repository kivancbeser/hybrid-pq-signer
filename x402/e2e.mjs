// x402 end to end on Stellar TESTNET: real HTTP 402, real on-chain policy decisions, official @x402 verification
// and settlement. Writes evidence.json.   node x402/e2e.mjs
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { AgentSession, payX402 } from '../sdk/src/index.js';
import { handle, DATA_SHOP } from './merchant.mjs';
const srv = createServer(async (q, r) => { const res = await handle(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers })); r.writeHead(res.status, Object.fromEntries(res.headers)); r.end(await res.text()); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const url = (i) => `http://127.0.0.1:${srv.address().port}/api/x402?item=${i}`;
const steps = []; const rec = (name, ok, r) => { steps.push({ name, ok: !!ok, ...r }); console.log(ok ? 'PASS' : 'FAIL', name, JSON.stringify(r)); };
const brief = (r) => ({ outcome: r.outcome, code: r.code, error: r.name, hash: r.hash, facilitator: r.data?.payment?.facilitator, publicFacilitator: r.data?.payment?.publicFacilitator, rows: r.data?.rows?.length, receipt: r.check?.why, message: r.outcome === 'paid' ? undefined : r.message });
const s = new AgentSession({ onStep: (x) => console.log('·', x) });
const acct = await s.create({ startXlm: 40 }); await s.enableEmergency();
const a = await s.addAgent('research', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '0.5', dailyLimitUsd: '1', poolLimitUsd: '1.5', recipients: [DATA_SHOP], lifetimeSeconds: 86_400 });
const r0 = await fetch(url('sample')); rec('GET without payment answers HTTP 402', r0.status === 402 && r0.headers.get('PAYMENT-REQUIRED'), { status: r0.status });
let captured; const spy = (u, o) => { if (o?.headers?.['PAYMENT-SIGNATURE']) captured = o.headers; return fetch(u, o); };
const p1 = await payX402(s, url('sample'), { by: a.ruleId, fetchImpl: spy }); rec('agent buys the sample within its limits', p1.outcome === 'paid', brief(p1));
const rp = await fetch(url('sample'), { headers: captured }); rec('the same payment header cannot be used twice', rp.status === 402, { status: rp.status, message: (await rp.json()).error });
const p2 = await payX402(s, url('untrusted'), { by: a.ruleId }); rec('untrusted merchant names another payee: refused on-chain rules, nothing sent', p2.code === 5212, brief(p2));
const p3 = await payX402(s, url('premium'), { by: a.ruleId }); rec('premium price exceeds the agent cap: needs a human', p3.code === 5224, brief(p3));
const req = s.requestApproval({ ruleId: a.ruleId, to: p3.offer.requirement.payTo, amount: p3.offer.amount, reason: p3.name, x402: url('premium') });
const p4 = await payX402(s, url('premium'), { by: 'owner', approved: req }); rec('human approves exactly that purchase (P-256 + ML-DSA)', p4.outcome === 'paid', brief(p4));
const bad = { ...req, units: '1' }; let threw = ''; try { await payX402(s, url('premium'), { by: 'owner', approved: bad }); } catch (e) { threw = e.message; } rec('terms that differ from the approval are not signed', /differ/.test(threw), { message: threw });
const p5 = await payX402(s, url('premium'), { by: a.ruleId }); rec('the approval gave the agent nothing: it is still refused', p5.code === 5224, brief(p5));
const forged = JSON.parse(Buffer.from(captured['PAYMENT-SIGNATURE'], 'base64')); forged.accepted.amount = '1';
const f = await fetch(url('sample'), { headers: { 'PAYMENT-SIGNATURE': Buffer.from(JSON.stringify(forged)).toString('base64') } }); rec('altered price in the payment header is refused', f.status === 402, { status: f.status, message: (await f.json()).error });
const rev = await s.revoke(a.ruleId); const p6 = await payX402(s, url('sample'), { by: a.ruleId }); rec('revoked agent cannot buy', p6.outcome === 'refused', { ...brief(p6), revokeHash: rev.hash });
writeFileSync(new URL('./evidence.json', import.meta.url), JSON.stringify({ date: new Date().toISOString(), network: 'testnet', packages: { '@x402/core': '2.34.0', '@x402/stellar': '2.34.0' }, asset: 'XLM (Stellar Asset Contract)', ownerFirstFactor: 'software P-256 key (not Touch ID)', account: acct.account, agentRule: a.ruleId, agentPolicy: s.contracts.agentPolicy, payee: DATA_SHOP, steps }, null, 2) + '\n');
const ok = steps.filter((x) => x.ok).length; console.log(`${ok}/${steps.length} as expected`); process.exit(ok === steps.length ? 0 : 1);

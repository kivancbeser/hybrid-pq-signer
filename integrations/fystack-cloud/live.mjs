// Live sandbox check; needs YOUR sandbox API key (see README).   node live.mjs [wallet-id]
// Creates (or reuses) an MPC wallet, reads its Stellar address, buys the x402 sample with an agent so that the money
// lands in that wallet, then asks Fystack whether it saw the deposit. Prints facts only, no credentials.
import { createServer } from 'node:http';
import { writeFileSync } from 'node:fs';
import { FystackSandbox, credentials } from './client.mjs';
const api = new FystackSandbox(credentials());
let id = process.argv[2];
if (!id) { id = (await api.createTreasury('hpq-x402-treasury')).wallet_id; for (let i = 0; i < 60; i++) { const s = (await api.walletStatus(id)).status; if (s === 'success') break; if (s === 'error') throw new Error('wallet creation failed'); await new Promise((r) => setTimeout(r, 2000)); } }
const address = await api.stellarAddress(id); console.log('Fystack MPC wallet', id, address);
process.env.X402_PAY_TO = address;
const { handle } = await import('../../x402/merchant.mjs');
const { AgentSession, payX402 } = await import('../../sdk/src/index.js');
const s = new AgentSession({});
if (!(await fetch(`https://horizon-testnet.stellar.org/accounts/${address}`)).ok) await fetch(`https://friendbot.stellar.org/?addr=${address}`);
const before = await api.balance(id).catch(() => null);
const srv = createServer(async (q, r) => { const x = await handle(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers })); r.writeHead(x.status, Object.fromEntries(x.headers)); r.end(await x.text()); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
await s.create({ startXlm: 20 }); await s.enableEmergency();
const a = await s.addAgent('buyer', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '0.5', dailyLimitUsd: '1', poolLimitUsd: '1', recipients: [address], lifetimeSeconds: 3600 });
const p = await payX402(s, `http://127.0.0.1:${srv.address().port}/api/x402?item=sample`, { by: a.ruleId });
console.log('x402 purchase', p.outcome, p.hash);
let after = before, seen = false; for (let i = 0; i < 24 && !seen; i++) { await new Promise((r) => setTimeout(r, 5000)); after = await api.balance(id).catch(() => null); seen = after !== null && after !== before; }
const out = { date: new Date().toISOString(), environment: 'Fystack sandbox, Stellar testnet', walletId: id, address, purchase: { outcome: p.outcome, hash: p.hash }, balanceBefore: before, balanceAfter: after, fystackSawDeposit: seen };
writeFileSync(new URL('./evidence.json', import.meta.url), JSON.stringify(out, null, 2) + '\n'); console.log(out); process.exit(p.outcome === 'paid' && seen ? 0 : 1);

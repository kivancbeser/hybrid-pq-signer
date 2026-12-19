// Live sandbox check; needs YOUR sandbox API key (see README).   node live.mjs <workspace-id> <wallet-id>
// Agent buys the x402 sample -> shop account -> classic payment (memo = the sale's hash) -> Fystack MPC treasury.
// Then asks Fystack for that exact deposit and opens a payout REQUEST. A person approves it in the dashboard.
// Why the shop account: Fystack did not list a deposit made by a contract call (checked 2026-12-19, see README).
import { createServer } from 'node:http';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { FystackSandbox, STELLAR_TESTNET, credentials } from './client.mjs';
import { buildSettlement, findDeposit } from './settlement.mjs';
const { Keypair, Horizon } = createRequire(new URL('../../sdk/package.json', import.meta.url))('@stellar/stellar-sdk');
const [workspace, walletId] = process.argv.slice(2), file = new URL('./evidence.json', import.meta.url);
// One open payout at a time: a second run must not add another request while a person still has to decide about the first.
const open = existsSync(file) && JSON.parse(readFileSync(file)).payout;
if (open && !['SUCCESS', 'FAILED', 'CANCELLED', 'REJECTED'].includes(open.status)) { console.error(`The payout of the last run is still ${open.status}. Decide about it first, then run payout.mjs <wallet-id>.`); process.exit(2); }
const api = new FystackSandbox(credentials()), address = await api.stellarAddress(walletId);
const wait = (ms) => new Promise((r) => setTimeout(r, ms)), hz = new Horizon.Server('https://horizon-testnet.stellar.org');
const fund = async (a) => { if (!(await fetch(`https://horizon-testnet.stellar.org/accounts/${a}`)).ok) await fetch(`https://friendbot.stellar.org/?addr=${a}`); };
const shop = Keypair.random(); // in memory only
await fund(address); await fund(shop.publicKey());
process.env.X402_PAY_TO = shop.publicKey();
const { handle, DATA_SHOP } = await import('../../x402/merchant.mjs');
const { AgentSession, payX402 } = await import('../../sdk/src/index.js');
const srv = createServer(async (q, r) => { const x = await handle(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers })); r.writeHead(x.status, Object.fromEntries(x.headers)); r.end(await x.text()); });
await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
const s = new AgentSession({}); await s.create({ startXlm: 20 }); await s.enableEmergency();
const a = await s.addAgent('buyer', { symbols: ['XLM'], maxPerTxUnits: 2, maxPerTxUsd: '0.5', dailyLimitUsd: '1', poolLimitUsd: '1', recipients: [shop.publicKey()], lifetimeSeconds: 3600 });
const sale = await payX402(s, `http://127.0.0.1:${srv.address().port}/api/x402?item=sample`, { by: a.ruleId });
console.log('1 agent purchase', sale.outcome, sale.hash); if (sale.outcome !== 'paid') process.exit(1);
const tx = buildSettlement(await hz.loadAccount(shop.publicKey()), { treasury: address, amount: '0.5', saleHash: sale.hash });
tx.sign(shop); const forward = (await hz.submitTransaction(tx)).hash; console.log('2 forwarded to Fystack', forward);
let seen = null;
for (let i = 0; i < 36 && seen?.status !== 'confirmed'; i++) { await wait(5000); seen = findDeposit(await api.call('GET', `/workspaces/${workspace}/transactions`, { query: '?limit=20' }), { hash: forward, walletId, assetId: STELLAR_TESTNET.assets.XLM, amount: '0.5' }); }
console.log('3 Fystack lists the deposit', seen?.status ?? 'no');
const payout = seen ? await api.requestPayout(walletId, { amount: '0.25', to: DATA_SHOP, reference: `sale:${sale.hash}` }).then(async () => { // the live answer has no id, so read it back
  const w = (await api.call('GET', `/wallets/${walletId}/withdrawals`, { query: '?limit=1' }))[0]; return { status: w.status, amount: `${w.amount} XLM`, to: w.recipient_address, requestedBy: 'API key (Proposer role)', approvals: '0 of 1 required', hash: null, onLedger: false }; }, (e) => ({ error: e.message })) : null;
console.log('4 payout request', payout);
writeFileSync(file, JSON.stringify({ date: new Date().toISOString(), environment: 'Fystack sandbox, Stellar testnet', walletType: 'mpc', treasury: address, account: s.account, ownerFirstFactor: 'software P-256 key (not Touch ID)',
  agentPurchase: { hash: sale.hash, amount: '0.5 XLM', paidTo: shop.publicKey() }, forwarded: { hash: forward, amount: '0.5 XLM', memo: 'hash of the purchase' }, fystackDeposit: seen && { status: seen.status, txHash: seen.tx_hash, amount: seen.amount }, payout,
  directContractDeposit: { hash: '5650f494a4df4820b69a33fa007eced7d272156500cc4d466c8bfe54d4f809fc', onLedger: true, listedByFystack: false } }, null, 2) + '\n');
process.exit(seen && payout?.status ? 0 : 1);

// After a person decides in the Fystack dashboard: reads the newest payout, checks it on the ledger, updates evidence.json.
//   node payout.mjs <wallet-id>      Read-only. Nothing here can approve a payout. Internal Fystack ids are not written.
import { readFileSync, writeFileSync } from 'node:fs';
import { FystackSandbox, credentials } from './client.mjs';
import { ledgerPayment } from './settlement.mjs';
const api = new FystackSandbox(credentials()), wallet = process.argv[2], file = new URL('./evidence.json', import.meta.url);
const ev = JSON.parse(readFileSync(file)), last = (await api.call('GET', `/wallets/${wallet}/withdrawals`, { query: '?limit=1' }))[0];
const w = await api.call('GET', `/wallets/${wallet}/withdrawals/${last.id}`), hash = w.transaction?.tx_hash ?? null;
const onLedger = hash ? await ledgerPayment(hash, { from: ev.treasury, to: w.recipient_address, amount: w.amount }) : false;
ev.payout = { status: w.status, amount: `${w.amount} XLM`, to: w.recipient_address, requestedBy: 'API key (Proposer role)', approvals: `${w.withdrawal_approvals.filter((a) => a.status === 'APPROVED').length} of ${w.approval_threshold} required`, hash, onLedger };
writeFileSync(file, JSON.stringify(ev, null, 2) + '\n'); console.log(ev.payout); process.exit(w.status === 'SUCCESS' && onLedger ? 0 : 1);

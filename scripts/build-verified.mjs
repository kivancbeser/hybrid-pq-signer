// Builds web/verified.json, the "Verified on Stellar" list of the web app, from the recorded evidence files.
//   node scripts/build-verified.mjs            # offline: uses the stored ledger facts (docs/v030/ledger-facts.json)
//   node scripts/build-verified.mjs --check    # offline: fails if web/verified.json is not exactly what the sources give
//   node scripts/build-verified.mjs --refresh  # reads every transaction again from Horizon testnet (read-only)
// The amount in the evidence file must equal the transfer on the ledger, otherwise nothing is written.
import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
const ROOT = new URL('..', import.meta.url).pathname, FACTS = 'docs/v030/ledger-facts.json', OUT = 'web/verified.json';
const read = (f) => JSON.parse(readFileSync(ROOT + f, 'utf8'));
const num = (s) => s.match(/\d+(?:\.\d+)?/)[0];

export function entries() {
  const model = read('docs/v030/agent-desk-model-run.json'), usdc = read('docs/v030/usdc-testnet.json'), mpc = read('integrations/fystack-mpc/evidence.json'), fy = read('integrations/fystack-cloud/evidence.json');
  const bought = (i) => model.payments.find((p) => p.item === i), step = (re) => usdc.steps.find((s) => re.test(s.what)), mp = mpc.steps[0];
  const M = 'docs/v030/agent-desk-model-run.json', U = 'docs/v030/usdc-testnet.json';
  const agentKey = 'The agent\'s own key (not post-quantum)', both = 'Both owner keys: first factor + ML-DSA', inside = 'Inside every limit, so the agent could pay alone.';
  const once = 'Above the agent\'s limit, so the owner approved this one payment. It did not use the agent\'s budget.';
  return [
    { id: 'model-hour', title: 'Claude bought hourly market data', who: 'Research agent, planned by an AI model', authorization: agentKey, decision: inside, hash: bought('market-hour').hash, amount: num(bought('market-hour').amount), asset: 'XLM', toName: 'Data shop (x402)', source: M, note: 'Recorded run. The model chose what to buy and never held a key.' },
    { id: 'model-day', title: 'Owner keys approved the daily data', who: 'Owner, at the agent\'s request', authorization: both, decision: once, hash: bought('market-day').hash, amount: num(bought('market-day').amount), asset: 'XLM', toName: 'Data shop (x402)', source: M, note: 'In this recorded run a script stood in for the owner. No person decided.' },
    { id: 'usdc-agent', title: 'Agent paid a supplier in USDC', who: 'Agent with a 1 USDC limit per payment', authorization: agentKey, decision: inside, hash: step(/^agent paid 0\.7/).hash, amount: num(step(/^agent paid 0\.7/).what), asset: 'USDC', toName: 'Network health service', source: U, note: 'Circle\'s testnet USDC. It has no value.' },
    { id: 'usdc-x402', title: 'Agent bought a network report', who: 'Agent with a 1 USDC limit per payment', authorization: agentKey, decision: inside, hash: step(/over x402/).hash, amount: num(step(/over x402/).what.split(' for ')[1]), asset: 'USDC', toName: 'Network health service (x402)', source: U, note: 'The report was delivered after the payment settled.' },
    { id: 'usdc-owner', title: 'Owner keys approved a larger USDC payment', who: 'Owner, at the agent\'s request', authorization: both, decision: once, hash: step(/^owner approved/).hash, amount: num(step(/^owner approved/).what), asset: 'USDC', toName: 'Network health service', source: U, note: 'Scripted run with disposable software keys, not a passkey.' },
    { id: 'mpc', title: 'Agent paid with a key split over three nodes', who: 'Agent with a threshold (MPC) key', authorization: 'Two of three key shares, signing as the agent (not post-quantum)', decision: inside, hash: mp.hash, amount: num(mp.name), asset: 'XLM', toName: 'Data shop', source: 'integrations/fystack-mpc/evidence.json', note: 'Fystack\'s open-source engine (mpcium), run by us on one computer.' },
    { id: 'fystack', title: 'Shop moved a sale to its Fystack wallet', who: 'The shop', authorization: 'The shop\'s own key. The agent policy is not involved.', decision: 'An ordinary payment by the shop, after the agent had paid it.', hash: fy.forwarded.hash, amount: num(fy.forwarded.amount), asset: 'XLM', toName: 'Fystack Cloud sandbox wallet', source: 'integrations/fystack-cloud/evidence.json', note: 'Fystack\'s sandbox listed the deposit as confirmed.' },
    { id: 'fystack-out', title: 'Withdrawal from the Fystack wallet', who: 'The shop\'s API key asked for it', authorization: `Waiting for a person in Fystack (${fy.payout.approvals})`, decision: 'Requested, not approved.', hash: fy.payout.hash, status: fy.payout.hash ? 'confirmed' : 'pending', amount: num(fy.payout.amount), asset: 'XLM', toName: 'Data shop', to: fy.payout.to, source: 'integrations/fystack-cloud/evidence.json', note: 'No transaction exists for this withdrawal.' },
  ];
}
export function build(facts) {
  const out = entries().map((e) => {
    if (!e.hash) return e;
    const f = facts.transactions[e.hash];
    if (!f?.successful) throw new Error(`${e.id}: no successful transaction ${e.hash} in ${FACTS}`);
    if (Number(f.amount) !== Number(e.amount) || f.asset !== e.asset) throw new Error(`${e.id}: evidence says ${e.amount} ${e.asset}, the ledger ${f.amount} ${f.asset}`);
    return { ...e, status: 'confirmed', from: f.from, to: f.to, time: f.time, ledger: f.ledger, feeStroops: f.feeStroops };
  });
  return { network: 'Stellar testnet', readFromLedger: facts.readAt, entries: out };
}
async function refresh() {
  const transactions = {};
  for (const { hash } of entries().filter((e) => e.hash)) {
    const u = `https://horizon-testnet.stellar.org/transactions/${hash}`, get = async (x) => { const r = await fetch(x); if (!r.ok) throw new Error(`${x}: ${r.status}`); return r.json(); };
    const t = await get(u), op = (await get(`${u}/operations`))._embedded.records[0], c = op.type === 'payment' ? op : op.asset_balance_changes[0];
    transactions[hash] = { successful: t.successful, time: t.created_at, ledger: t.ledger, feeStroops: Number(t.fee_charged), from: c.from, to: c.to, amount: c.amount, asset: c.asset_type === 'native' ? 'XLM' : c.asset_code };
  }
  return { source: 'Horizon, Stellar testnet (read-only)', readAt: new Date().toISOString(), transactions };
}
if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  if (process.argv.includes('--refresh')) writeFileSync(ROOT + FACTS, JSON.stringify(await refresh(), null, 2) + '\n');
  const text = JSON.stringify(build(read(FACTS)), null, 2) + '\n';
  if (process.argv.includes('--check')) { if (readFileSync(ROOT + OUT, 'utf8') !== text) { console.error(`${OUT} differs from its sources: run node scripts/build-verified.mjs`); process.exit(1); } console.log(`${OUT} matches its sources`); }
  else { writeFileSync(ROOT + OUT, text); console.log(`wrote ${OUT}`); }
}

// EXPERIMENTAL x402 v2 client for agent sessions (scheme "exact" on Stellar testnet). The agent signs only a Soroban
// auth entry for the exact transfer; agent-policy decides on-chain whether that signature is enough. Nothing here
// trusts the merchant: its payment instructions are data, checked against the policy before and during signing.
import { scValToNative } from '@stellar/stellar-sdk';
import { formatAmount } from './agent-session.js';

const NETWORK = 'stellar:testnet';
const b64 = { enc: (s) => { const u = new TextEncoder().encode(s); let r = ''; for (const c of u) r += String.fromCharCode(c); return btoa(r); }, dec: (s) => new TextDecoder().decode(Uint8Array.from(atob(s), (c) => c.charCodeAt(0))) };

/** Parses a 402 answer and returns one supported, well-formed requirement. Throws on anything else. */
export async function readPaymentRequired(res, { tokens }) {
  if (res.status !== 402) throw new Error(`expected HTTP 402, got ${res.status}`);
  const h = res.headers.get('PAYMENT-REQUIRED');
  if (!h) throw new Error('402 without a PAYMENT-REQUIRED header (x402 v2)');
  const pr = JSON.parse(b64.dec(h));
  if (pr.x402Version !== 2 || !Array.isArray(pr.accepts)) throw new Error('unsupported x402 version');
  const req = pr.accepts.find((a) => a.scheme === 'exact' && a.network === NETWORK && Object.values(tokens).some((t) => t.token === a.asset) && a.extra?.areFeesSponsored === true);
  if (!req) throw new Error('no supported payment option (exact, stellar:testnet, a known token)');
  if (!/^[1-9]\d{0,18}$/.test(String(req.amount)) || !/^[GC][A-Z2-7]{55}$/.test(req.payTo) || !(req.maxTimeoutSeconds > 0)) throw new Error('malformed payment requirement');
  const [symbol, t] = Object.entries(tokens).find(([, x]) => x.token === req.asset);
  return { resource: pr.resource, requirement: req, error: pr.error, symbol, amount: formatAmount(req.amount, t.decimals) };
}

/** Independent check of the receipt: the transaction on the ledger is exactly the transfer that was agreed. */
export async function verifyReceipt(session, hash, requirement) {
  if (!/^[0-9a-f]{64}$/.test(hash ?? '')) return { ok: false, why: 'no transaction hash' };
  let t;
  for (let i = 0; i < 15; i++) { t = await session.client.server.getTransaction(hash); if (t.status !== 'NOT_FOUND') break; await new Promise((r) => setTimeout(r, 1000)); }
  if (t.status !== 'SUCCESS') return { ok: false, why: `transaction ${t.status}` };
  let env = t.envelopeXdr;
  if (env.switch().name === 'envelopeTypeTxFeeBump') env = env.feeBump().tx().innerTx();
  const call = env.v1().tx().operations()[0].body().invokeHostFunctionOp().hostFunction().invokeContract();
  const [from, to, amount] = call.args().map(scValToNative);
  const { Address } = await import('@stellar/stellar-sdk');
  const ok = Address.fromScAddress(call.contractAddress()).toString() === requirement.asset && call.functionName().toString() === 'transfer'
    && from === session.account && to === requirement.payTo && String(amount) === String(requirement.amount);
  return { ok, ledger: t.ledger, why: ok ? 'the ledger shows exactly this transfer' : 'the ledger shows a different call' };
}

/**
 * One x402 purchase. `by` = agent rule id, or 'owner' (human approval of an exact request).
 * Returns { outcome: 'paid'|'refused'|'declined', ... }. A policy refusal happens before anything is sent to the merchant.
 */
export async function payX402(session, url, { by, approved = null, fetchImpl = globalThis.fetch.bind(globalThis), onStep = () => {} }) {
  onStep('request', 'GET without payment');
  const first = await fetchImpl(url, { cache: 'no-store' });
  const offer = await readPaymentRequired(first, session.contracts);
  const { requirement: req } = offer;
  onStep('402', `${offer.amount} ${offer.symbol} to ${req.payTo}`, offer);
  if (by === 'owner') {
    // The human approved one exact payment; a merchant that changes its price or payee afterwards gets nothing.
    if (!approved || approved.to !== req.payTo || approved.units !== String(req.amount) || approved.token !== req.asset || approved.x402 !== String(url)) throw new Error('The merchant\'s terms differ from the payment you approved. Nothing was signed.');
  }
  let signed;
  try { signed = await session.signedTransferXdr({ token: req.asset, to: req.payTo, units: req.amount, by, ledgers: Math.max(4, Math.min(10, Math.floor(req.maxTimeoutSeconds / 6))) }); }
  catch (e) { const r = session.refusal(e, by); onStep('refused', r.name); return { ...r, offer }; }
  onStep('signed', 'auth entry signed; the contracts accepted it in simulation');
  const header = b64.enc(JSON.stringify({ x402Version: 2, resource: offer.resource, accepted: req, payload: { transaction: signed.xdr } }));
  const res = await fetchImpl(url, { cache: 'no-store', headers: { 'PAYMENT-SIGNATURE': header } });
  const body = await res.json().catch(() => ({}));
  if (res.status !== 200) { onStep('declined', body.error); return { outcome: 'declined', status: res.status, message: body.error, offer }; }
  const receipt = JSON.parse(b64.dec(res.headers.get('PAYMENT-RESPONSE') ?? b64.enc('{}')));
  onStep('settled', receipt.transaction);
  const check = await verifyReceipt(session, receipt.transaction, req);
  onStep('receipt', check.why);
  return { outcome: check.ok ? 'paid' : 'unverified-receipt', hash: receipt.transaction, receipt, check, data: body, offer, ruleId: by === 'owner' ? session.state.adminRuleId : by };
}

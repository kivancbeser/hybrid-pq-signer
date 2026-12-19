// Example 2 · Treasury spending controls (read-only, Stellar testnet, v0.2 dual-limit policy).
//   node examples/treasury-controls.mjs <C… account> [amount XLM ...]
// Reads the account's shared USD allowance and per-token caps and decides, for each planned payment,
// whether the everyday passkey can make it alone or it needs passkey + ML-DSA (treasury approval).
// Signs nothing, sends nothing. The decision uses the policy's own on-chain quote (quote_usd).
import { Address, xdr } from '@stellar/stellar-sdk';
import { createClient, TESTNET_CONTRACTS as C, inspectAccount } from '../src/index.js';

const READER = 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J'; // public testnet account, simulation source only
const [account = 'CAGGML3PIOGGS43ACXGWCQWNDJT3QVBQKRO6LXM3X3V2UUDRY4YIUIPQ', ...amounts] = process.argv.slice(2);
const client = createClient({ readSource: READER });
const a = new Address(account).toScVal();

const i = await inspectAccount(client, account, { token: C.xlm, mode: 'quick' });
if (!i.supported) { console.log(`unsupported: ${i.reason}`); process.exit(0); }
const rule = i.scan.results.find((r) => r.level === 'capped' && r.rule.context_type[0] === 'CallContract' && r.rule.context_type[1] === C.xlm && r.rule.policies.includes(C.dualLimitPolicy));
if (!rule) { console.log('No dual-limit (v2) XLM rule on this account: every payment needs passkey + ML-DSA.'); process.exit(0); }
const usd = (x) => Number(x) / 1e7;
const [budget, units, price] = await Promise.all([
  client.view(C.dualLimitPolicy, 'get_budget', [a]),
  client.view(C.dualLimitPolicy, 'get_unit_budget', [a, new Address(C.xlm).toScVal()]),
  client.view(C.reflector, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])]),
]);
const age = Math.floor(Date.now() / 1000) - Number(price.timestamp);
console.log(`account ${account} · scan: ${i.scan.status} (rules ${i.scan.authorization})`);
console.log(`shared USD allowance: $${usd(budget.spent)} of $${usd(budget.limit)} used · XLM cap: ${usd(units.spent)} of ${usd(units.limit)} XLM used`);
console.log(`Reflector XLM: $${Number(price.price) / 1e14} (${age} s old)`);
let leftUsd = budget.limit - budget.spent, leftUnits = units.limit - units.spent;
for (const amt of (amounts.length ? amounts : ['1', '5', '50'])) {
  const u = BigInt(Math.round(Number(amt) * 1e7));
  let q;
  try { q = await client.view(C.dualLimitPolicy, 'quote_usd', [a, xdr.ScVal.scvU32(rule.rule.id), xdr.ScVal.scvI128(new xdr.Int128Parts({ hi: xdr.Int64.fromString('0'), lo: xdr.Uint64.fromString(u.toString()) }))]); }
  catch (e) { console.log(`  ${amt} XLM → needs passkey + ML-DSA (price check failed: ${String(e.message).slice(0, 60)})`); continue; }
  const fits = q <= leftUsd && u <= leftUnits;
  console.log(`  ${amt} XLM ≈ $${usd(q)} → ${fits ? 'passkey alone (within both limits)' : `needs passkey + ML-DSA (${q > leftUsd ? 'USD allowance' : 'XLM cap'} would be exceeded)`}`);
  if (fits) { leftUsd -= q; leftUnits -= u; }
}
console.log('(model of the on-chain checks at this moment; the contract decides when the payment is submitted)');

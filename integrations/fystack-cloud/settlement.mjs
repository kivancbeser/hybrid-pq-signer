// Merchant settlement: moves x402 revenue from the shop's own Stellar account into the Fystack MPC treasury.
// Needed because the sandbox did not list a deposit made by a contract call (README, "What we found"). The forwarding
// payment is a classic one, and its memo is the hash of the sale, so every deposit can be traced to one purchase.
import { createRequire } from 'node:module';
const { TransactionBuilder, Operation, Asset, Memo, Networks, StrKey } = createRequire(new URL('../../sdk/package.json', import.meta.url))('@stellar/stellar-sdk');
export const units = (v) => { if (!/^\d+(\.\d{1,7})?$/.test(String(v))) throw new Error('not a Stellar amount'); const [i, f = ''] = String(v).split('.'); return BigInt(i) * 10_000_000n + BigInt(f.padEnd(7, '0')); };

/** Unsigned classic payment shop -> treasury for exactly one sale. `account` is the shop account loaded from Horizon. */
export function buildSettlement(account, { treasury, amount, saleHash }) {
  if (!StrKey.isValidEd25519PublicKey(treasury)) throw new Error('treasury must be a Stellar G-address');
  if (!/^[0-9a-f]{64}$/.test(saleHash ?? '')) throw new Error('saleHash must be a transaction hash');
  if (units(amount) <= 0n) throw new Error('amount must be positive');
  return new TransactionBuilder(account, { fee: '1000', networkPassphrase: Networks.TESTNET })
    .addOperation(Operation.payment({ destination: treasury, asset: Asset.native(), amount: String(amount) })).addMemo(Memo.hash(saleHash)).setTimeout(120).build();
}
/** The one Fystack deposit that matches our transaction exactly, or null. Never matches on amount alone. */
export const findDeposit = (list, { hash, walletId, assetId, amount }) =>
  list.find((t) => t.tx_hash === hash && t.wallet_id === walletId && t.asset_id === assetId && t.direction === 'in' && units(t.amount) === units(amount)) ?? null;
/** Checks one classic XLM payment on the ledger itself (Horizon), independent of what Fystack reports. */
export async function ledgerPayment(hash, { from, to, amount }, fetchImpl = fetch) {
  if (!/^[0-9a-f]{64}$/.test(hash ?? '')) return false;
  const r = await fetchImpl(`https://horizon-testnet.stellar.org/transactions/${hash}/operations`); if (!r.ok) return false;
  const ops = (await r.json())._embedded.records;
  return ops.length === 1 && ops[0].type === 'payment' && ops[0].transaction_successful === true && ops[0].asset_type === 'native' && ops[0].from === from && ops[0].to === to && units(ops[0].amount) === units(amount);
}

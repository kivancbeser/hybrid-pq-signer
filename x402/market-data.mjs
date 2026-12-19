// What the shop sells besides synthetic rows: real readings, taken from the Stellar TESTNET at the time of the sale.
// Prices come from Reflector's testnet oracle, which keeps about 24 hours of five-minute prices.
import { rpc, xdr, Account, TransactionBuilder, Operation, scValToNative, nativeToScVal } from '@stellar/stellar-sdk';

const REFLECTOR = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63', READER = 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J';
export const MARKET_ASSETS = ['XLM', 'BTC', 'ETH', 'SOL'];
const server = new rpc.Server('https://soroban-testnet.stellar.org');
const asset = (s) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(s)]);
async function view(fn, args) {
  const tx = new TransactionBuilder(new Account(READER, '0'), { fee: '100', networkPassphrase: 'Test SDF Network ; September 2015' }).addOperation(Operation.invokeContractFunction({ contract: REFLECTOR, function: fn, args })).setTimeout(60).build();
  for (let i = 0; ; i++) {
    const r = await server.simulateTransaction(tx).catch((e) => ({ error: String(e.message ?? e) }));
    if (!r.error) return scValToNative(r.result.retval);
    if (i === 3) throw new Error(`oracle not readable: ${r.error.slice(0, 120)}`);
    await new Promise((ok) => setTimeout(ok, 400 * 2 ** i));
  }
}
const row = (p) => ({ time: new Date(Number(p.timestamp) * 1000).toISOString(), usd: Number((Number(p.price) / 1e14).toPrecision(8)) });
const source = `Reflector oracle on Stellar testnet (${REFLECTOR})`;
const perAsset = async (f) => Object.fromEntries(await Promise.all(MARKET_ASSETS.map(async (s) => [s, await f(s)])));

export const marketSpot = async () => ({ title: 'Latest prices', source, synthetic: false, prices: await perAsset(async (s) => row(await view('lastprice', [asset(s)]))) });
/** Thirteen five-minute prices: the last hour. */
export const marketHour = async () => ({ title: 'Five-minute prices, last hour', source, synthetic: false, prices: await perAsset(async (s) => (await view('prices', [asset(s), nativeToScVal(12, { type: 'u32' })])).map(row).reverse()) });
/** Eleven two-hourly prices: the last 20 hours, which the oracle still holds. A missing reading is left out, never filled in. */
export const marketDay = async () => {
  const now = Number((await view('lastprice', [asset('XLM')])).timestamp); // the newest reading all series end at
  const out = await perAsset(async (s) => { const v = []; for (let h = 20; h >= 0; h -= 2) { const p = await view('price', [asset(s), nativeToScVal(now - h * 3600, { type: 'u64' })]); if (p) v.push(row(p)); } return v; });
  return { title: 'Two-hourly prices, last 20 hours', source, synthetic: false, prices: out };
};
/** An operational service: is the network healthy enough to pay now? */
export const networkHealth = async () => {
  const [h, fees, l] = await Promise.all([server.getHealth(), server.getFeeStats(), server.getLatestLedger()]);
  const { ledgers } = await server.getLedgers({ startLedger: l.sequence - 60, pagination: { limit: 60 } });
  const t = ledgers.map((x) => Number(x.ledgerCloseTime)), avg = (t.at(-1) - t[0]) / (t.length - 1);
  return { title: 'Stellar testnet health report', source: 'public Stellar testnet RPC', synthetic: false, status: h.status, latestLedger: l.sequence, averageLedgerSeconds: Number(avg.toFixed(2)), ledgersSampled: t.length, sorobanInclusionFeeP50: fees.sorobanInclusionFee.p50, time: new Date(t.at(-1) * 1000).toISOString() };
};

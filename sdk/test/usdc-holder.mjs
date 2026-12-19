// Testnet USDC holder (G account with a Circle testnet USDC trustline) for multi-asset tests.
//   node test/usdc-holder.mjs setup   -> creates it once (Friendbot + trustline), key in macOS Keychain only
//   node test/usdc-holder.mjs buy     -> buys 20 testnet USDC with the holder's own test XLM on the testnet exchange
//   node test/usdc-holder.mjs status  -> prints its public address and USDC balance
// The secret is written to and read from the macOS Keychain via stdin (never argv, never files).
import { execFileSync } from 'node:child_process';
import { Keypair, Asset, Operation, TransactionBuilder, Networks, Horizon } from '@stellar/stellar-sdk';

const SVC = 'hybrid-pq-signer-testnet-usdc-holder', ACC = 'testnet';
export const USDC = new Asset('USDC', 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5');
const horizon = new Horizon.Server('https://horizon-testnet.stellar.org');
export function loadHolder() {
  try { return Keypair.fromSecret(execFileSync('security', ['find-generic-password', '-s', SVC, '-a', ACC, '-w'], { encoding: 'utf8' }).trim()); } catch { return null; }
}
export async function usdcBalance(pub) {
  const a = await horizon.loadAccount(pub);
  return a.balances.find((b) => b.asset_code === 'USDC' && b.asset_issuer === USDC.getIssuer())?.balance ?? null;
}
if (import.meta.url === `file://${process.argv[1]}`) {
  const cmd = process.argv[2] ?? 'status';
  let kp = loadHolder();
  if (cmd === 'setup' && !kp) {
    kp = Keypair.random();
    execFileSync('security', ['-i'], { input: `add-generic-password -U -s ${SVC} -a ${ACC} -w ${kp.secret()}\n` });
    if (!(await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`)).ok) throw new Error('Friendbot failed');
    const acct = await horizon.loadAccount(kp.publicKey());
    const tx = new TransactionBuilder(acct, { fee: '1000', networkPassphrase: Networks.TESTNET }).addOperation(Operation.changeTrust({ asset: USDC })).setTimeout(60).build();
    tx.sign(kp); const r = await horizon.submitTransaction(tx);
    console.log('trustline tx', r.hash);
  }
  if (!kp) { console.log('no holder yet: run with "setup"'); process.exit(1); }
  if (cmd === 'buy') {
    const tx = new TransactionBuilder(await horizon.loadAccount(kp.publicKey()), { fee: '100000', networkPassphrase: Networks.TESTNET })
      .addOperation(Operation.pathPaymentStrictReceive({ sendAsset: Asset.native(), sendMax: '1000', destination: kp.publicKey(), destAsset: USDC, destAmount: '20', path: [] })).setTimeout(60).build();
    tx.sign(kp); console.log('bought 20 testnet USDC', (await horizon.submitTransaction(tx)).hash);
  }
  console.log('holder', kp.publicKey(), 'USDC balance', await usdcBalance(kp.publicKey()));
}

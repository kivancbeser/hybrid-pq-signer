// A self-hosted TESTNET x402 facilitator: the official @x402/stellar `exact` scheme, unmodified.
// The only setting changed is the operator's fee ceiling (`maxTransactionFeeStroops`), which the Stellar x402
// specification leaves to the operator (default 50,000 stroops). Agent payments cost more because agent-policy
// writes three budget entries. Every verification rule of the official package stays on.
// The fee payer is a disposable Friendbot account created in memory: there is no stored secret.
import { Keypair } from '@stellar/stellar-sdk';
import { createEd25519Signer } from '@x402/stellar';
import { ExactStellarScheme } from '@x402/stellar/exact/facilitator';

export const FEE_CEILING_STROOPS = 10_000_000; // 1 test XLM

export async function createFacilitator({ maxFee = FEE_CEILING_STROOPS } = {}) {
  const kp = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error('Friendbot did not fund the facilitator');
  return new ExactStellarScheme([createEd25519Signer(kp.secret(), 'stellar:testnet')], { maxTransactionFeeStroops: maxFee });
}

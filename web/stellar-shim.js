// Lets the SDK's `import ... from '@stellar/stellar-sdk'` use the browser UMD bundle (window.StellarSdk).
const S = window.StellarSdk;
export default S;
export const { xdr, Address, Account, Keypair, TransactionBuilder, Operation, rpc, hash, scValToNative, nativeToScVal } = S;

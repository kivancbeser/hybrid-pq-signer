// Browser glue for the demo: a real WebAuthn passkey plus the shared SDK (../sdk/src), which holds
// the OZ auth digest, payload, signing and transaction logic used by the scripts and examples too.
import {
  createClient, TESTNET, webauthnSigner, mldsa44Signer, signerScVal, struct, hex, unhex, derToCompactLowS, TxError,
} from '../sdk/src/index.js';

export const NET = TESTNET;
const client = createClient({});
export const server = client.server;
export { signerScVal, struct, hex, unhex, derToCompactLowS, TxError, client };

/** Creates a platform passkey (Touch ID / Windows Hello); returns its id and 65-byte public key. */
export async function createPasskey() {
  const cred = await navigator.credentials.create({ publicKey: {
    challenge: crypto.getRandomValues(new Uint8Array(32)),
    rp: { name: 'Hybrid PQ Signer (testnet)', id: location.hostname },
    user: { id: crypto.getRandomValues(new Uint8Array(16)), name: `pq-demo-${Date.now()}`, displayName: 'PQ demo (testnet)' },
    pubKeyCredParams: [{ type: 'public-key', alg: -7 }], // ES256 = P-256
    authenticatorSelection: { userVerification: 'required', residentKey: 'preferred' },
    attestation: 'none',
  } });
  const spki = new Uint8Array(cred.response.getPublicKey());
  const publicKey = spki.slice(spki.length - 65); // uncompressed 0x04||x||y at the end of the SPKI
  if (publicKey[0] !== 4) throw new Error('unexpected passkey public key format');
  return { credentialId: hex(new Uint8Array(cred.rawId)), publicKey: hex(publicKey) };
}

/** Passkey signer: one navigator.credentials.get per signature, challenge = OZ auth digest. */
export function passkeySigner(stored, verifier) {
  return webauthnSigner({ verifier, publicKey: unhex(stored.publicKey), kind: 'passkey',
    async getAssertion(digest) {
      const a = await navigator.credentials.get({ publicKey: {
        challenge: digest, rpId: location.hostname, userVerification: 'required',
        allowCredentials: [{ type: 'public-key', id: unhex(stored.credentialId) }],
      } });
      return { authenticatorData: new Uint8Array(a.response.authenticatorData), clientDataJSON: new Uint8Array(a.response.clientDataJSON), signature: new Uint8Array(a.response.signature) };
    } });
}

/** Demo-only custody: the seed lives in this browser's storage. */
export const mldsaSigner = (seedHex, verifier) => mldsa44Signer(seedHex, verifier);

export const sendOp = (feePayer, op) => client.sendOp(feePayer, op);
export const invokeAsAccount = (o) => client.invokeAsAccount(o);
export const prepareAccountCall = (o) => client.prepareAccountCall(o);
export const view = (source, contractId, fn, args = []) => client.view(contractId, fn, args, source.publicKey());

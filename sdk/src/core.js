// Encoding, signers and OZ stellar-accounts 0.8 authorization (environment-neutral: Node 20+ and browsers).
import { sha256 } from '@noble/hashes/sha2.js';
import { p256 } from '@noble/curves/nist.js';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { xdr, Address } from '@stellar/stellar-sdk';

const B = globalThis.Buffer;
/** stellar-sdk wants Buffers in Node; in the browser bundle a Uint8Array works. */
export const buf = (u8) => (B ? B.from(u8) : u8);
export const hex = (u8) => [...u8].map((b) => b.toString(16).padStart(2, '0')).join('');
export const unhex = (h) => Uint8Array.from(h.match(/../g).map((x) => parseInt(x, 16)));
export const concat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const cmp = (a, b) => { for (let i = 0; i < Math.min(a.length, b.length); i++) if (a[i] !== b[i]) return a[i] - b[i]; return a.length - b.length; };

export const sym = (s) => xdr.ScVal.scvSymbol(s);
export const bytes = (b) => xdr.ScVal.scvBytes(buf(b));
export const u32 = (n) => xdr.ScVal.scvU32(n);
export const addr = (a) => new Address(a).toScVal();
/** Soroban #[contracttype] struct: a map with keys sorted by name. */
export const struct = (obj) => xdr.ScVal.scvMap(Object.keys(obj).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: obj[k] })));

// ------------------------------------------------------------------ signers
// A signer is { kind, verifier, keyData, sign(digest32) -> Promise<Uint8Array sig_data> }.

/** Manatee-compatible ML-DSA context string; key_data = sha256(pk), sig_data = pk || sig. */
export const MLDSA_CONTEXT = new TextEncoder().encode('manatee-wallet/v1');

/** ML-DSA-44 signer from a 32-byte seed (hex). The caller is responsible for custody of the seed. */
export function mldsa44Signer(seedHex, verifier) {
  const { publicKey, secretKey } = ml_dsa44.keygen(unhex(seedHex));
  return {
    kind: 'ml-dsa-44', verifier, publicKey, keyData: sha256(publicKey),
    async sign(digest) { return concat(publicKey, ml_dsa44.sign(digest, secretKey, { context: MLDSA_CONTEXT })); },
  };
}

/** DER ECDSA signature -> 64-byte r||s with low S (Soroban's secp256r1 check requires low S). */
export function derToCompactLowS(der) {
  let i = 2; if (der[1] & 0x80) i += der[1] & 0x7f;
  const read = () => { if (der[i++] !== 2) throw new Error('bad DER'); const len = der[i++]; const v = der.slice(i, i + len); i += len; return v; };
  const toBig = (u8) => BigInt('0x' + (hex(u8) || '0'));
  const r = toBig(read()); let s = toBig(read());
  const n = p256.Point.CURVE().n;
  if (s > n / 2n) s = n - s;
  const out = (x) => unhex(x.toString(16).padStart(64, '0'));
  return concat(out(r), out(s));
}

/**
 * WebAuthn (passkey) signer for OpenZeppelin's WebAuthn verifier.
 * getAssertion(challenge32) must return { authenticatorData, clientDataJSON, signature(DER) } as Uint8Arrays,
 * e.g. from navigator.credentials.get with challenge = digest and userVerification 'required'.
 */
export function webauthnSigner({ publicKey, verifier, getAssertion, kind = 'passkey' }) {
  return {
    kind, verifier, keyData: publicKey, // 65-byte uncompressed P-256 key
    async sign(digest) {
      const a = await getAssertion(digest);
      return struct({ authenticator_data: bytes(a.authenticatorData), client_data: bytes(a.clientDataJSON), signature: bytes(derToCompactLowS(a.signature)) }).toXDR();
    },
  };
}

/** OZ Signer::External(verifier, key_data) */
export const signerScVal = (s) => xdr.ScVal.scvVec([sym('External'), addr(s.verifier), bytes(s.keyData)]);

// ------------------------------------------------------------------ OZ digest + payload

/** sha256(XDR(AuthDigestPreimage{account, context_rule_ids, signature_payload})) — equals the account's auth_digest view. */
export function authDigest(account, signaturePayload, ruleIds) {
  return sha256(new Uint8Array(struct({
    account: addr(account), context_rule_ids: xdr.ScVal.scvVec(ruleIds.map(u32)), signature_payload: bytes(signaturePayload),
  }).toXDR()));
}

/** AuthPayload{context_rule_ids, signers: Map<Signer, Bytes>} with map keys in Soroban order. */
export function authPayload(ruleIds, signed) {
  const key = (s) => new Uint8Array(new Address(s.verifier).toBuffer());
  const entries = [...signed].sort((a, b) => cmp(key(a.signer), key(b.signer)) || cmp(a.signer.keyData, b.signer.keyData));
  return struct({
    context_rule_ids: xdr.ScVal.scvVec(ruleIds.map(u32)),
    signers: xdr.ScVal.scvMap(entries.map((x) => new xdr.ScMapEntry({ key: signerScVal(x.signer), val: bytes(x.sigData) }))),
  });
}

/** Refuse to sign anything but the requested call (an RPC could substitute another invocation). */
export function assertInvocation(entry, contractId, fn, args) {
  const inv = entry.rootInvocation();
  const f = inv.function();
  if (f.switch().name !== 'sorobanAuthorizedFunctionTypeContractFn') throw new Error('refusing to sign: not a contract call');
  const c = f.contractFn();
  const same = Address.fromScAddress(c.contractAddress()).toString() === contractId
    && c.functionName().toString() === fn
    && c.args().length === args.length
    && c.args().every((a, i) => a.toXDR('base64') === args[i].toXDR('base64'))
    && inv.subInvocations().length === 0;
  if (!same) throw new Error('refusing to sign: simulated invocation differs from the requested call');
}

/** Inner contract error codes from diagnostic events (the outer error is a generic Auth error). */
export function contractErrors(events = []) {
  const out = [];
  const walk = (v) => {
    if (!v || typeof v.switch !== 'function') return;
    const n = v.switch().name;
    if (n === 'scvError' && v.error().switch().name === 'sceContract') out.push(Number(v.error().contractCode()));
    else if (n === 'scvVec') (v.vec() ?? []).forEach(walk);
  };
  for (const ev of events) {
    try { const e = typeof ev === 'string' ? xdr.DiagnosticEvent.fromXDR(ev, 'base64') : ev; const b = e.event().body().v0(); b.topics().forEach(walk); walk(b.data()); } catch { /* skip */ }
  }
  return [...new Set(out)];
}

/** stage: 'simulation' (never submitted, no fee) or 'submitted' (on-chain, has hash). */
export class TxError extends Error {
  constructor(msg, codes = [], stage = 'simulation', hash) { super(msg); this.codes = codes; this.stage = stage; this.hash = hash; }
}

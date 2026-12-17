// Generates deterministic ML-DSA test vectors with @noble/post-quantum for the verifier tests and the
// testnet cross-verification script. Format = Manatee Wallet spec/formats.md:
//   context  = "manatee-wallet/v1"
//   key_data = sha256(public_key)            (Manatee allows extra bytes after it; they are ignored)
//   sig_data = public_key || signature
// Run: cd scripts && npm ci && node gen-vectors.mjs
// Test-only seeds: never use these keys for anything real.
import { ml_dsa44, ml_dsa65, ml_dsa87 } from '@noble/post-quantum/ml-dsa.js';
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';

export const CONTEXT = new TextEncoder().encode('manatee-wallet/v1');
const hex = (u8) => Buffer.from(u8).toString('hex');
const sha256 = (u8) => createHash('sha256').update(u8).digest();

// 32 bytes, the size of an OZ auth digest
const message = sha256(Buffer.from('hybrid-pq-signer test auth digest'));

const out = { library: '@noble/post-quantum@0.7.1', context: 'manatee-wallet/v1', message: hex(message), sets: {} };
for (const [name, alg] of [['ml_dsa_44', ml_dsa44], ['ml_dsa_65', ml_dsa65], ['ml_dsa_87', ml_dsa87]]) {
  const { publicKey, secretKey } = alg.keygen(new Uint8Array(32).fill(7));
  const sig = alg.sign(message, secretKey, { context: CONTEXT, extraEntropy: false });
  if (!alg.verify(sig, message, publicKey, { context: CONTEXT })) throw new Error(`noble self-check failed: ${name}`);
  const other = alg.keygen(new Uint8Array(32).fill(9));
  out.sets[name] = {
    public_key: hex(publicKey),
    key_data: hex(sha256(publicKey)),
    signature: hex(sig),
    // negative vectors
    signature_empty_context: hex(alg.sign(message, secretKey, { extraEntropy: false })),
    other_public_key: hex(other.publicKey),
  };
  console.log(name, 'pk', publicKey.length, 'sig', sig.length);
}
writeFileSync(new URL('../contracts/ml-dsa-verifier/test_vectors/mldsa.json', import.meta.url), JSON.stringify(out, null, 2) + '\n');

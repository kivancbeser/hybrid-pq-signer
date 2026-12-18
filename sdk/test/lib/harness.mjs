// Shared testnet harness for SDK integration tests: throwaway Friendbot fee payer, in-memory software
// passkey (real WebAuthn assertion format, NOT a device) and ML-DSA-44 key, passkey-only account deploy.
import { Keypair, Operation, Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { createClient, TESTNET, TESTNET_CONTRACTS as C, mldsa44Signer, webauthnSigner, signerScVal, hex, TxError } from '../../src/index.js';

export const ACCOUNT_WASM = '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c';
export const XLM = 10_000_000n;

export async function friendbot(...addrs) {
  for (const a of addrs) { const r = await fetch(`${TESTNET.friendbot}?addr=${a}`); if (!r.ok) throw new Error(`Friendbot failed for ${a}`); }
}

export function softwarePasskey(kind = 'passkey (software)') {
  const secret = p256.utils.randomSecretKey();
  const b64url = (u8) => Buffer.from(u8).toString('base64url');
  return webauthnSigner({ verifier: C.webauthnVerifier, publicKey: p256.getPublicKey(secret, false), kind,
    async getAssertion(challenge) {
      const authenticatorData = new Uint8Array([...sha256(new TextEncoder().encode('localhost')), 0x05, 0, 0, 0, 0]);
      const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: b64url(challenge), origin: 'http://localhost' }));
      const signature = p256.sign(new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]), secret, { format: 'der', lowS: false });
      return { authenticatorData, clientDataJSON, signature };
    } });
}
export const randomMldsa = () => mldsa44Signer(hex(crypto.getRandomValues(new Uint8Array(32))), C.mldsaVerifier);

export async function setup() {
  const feePayer = Keypair.random();
  await friendbot(feePayer.publicKey());
  const client = createClient({ readSource: feePayer.publicKey() });
  return { feePayer, client };
}

/** Deploys an OZ 0.8 account whose only rule (0, Default) is `signers`, funds it with `xlm` test XLM. */
export async function deployAccount(client, feePayer, signers, xlm = 100n) {
  const dep = await client.sendOp(feePayer, Operation.createCustomContract({ address: new Address(feePayer.publicKey()), wasmHash: Buffer.from(ACCOUNT_WASM, 'hex'),
    salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), constructorArgs: [xdr.ScVal.scvVec(signers.map(signerScVal)), xdr.ScVal.scvMap([])] }));
  const account = scValToNative(dep.result);
  await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer',
    args: [new Address(feePayer.publicKey()).toScVal(), new Address(account).toScVal(), nativeToScVal(xlm * XLM, { type: 'i128' })] }));
  return { account, deployHash: dep.hash };
}

/** Records expected/actual outcomes; expect = 'success' | 'rejected' | '#code'. */
export function recorder(report) {
  return async function run(label, fn, expect = 'success') {
    try {
      const r = await fn();
      const pass = expect === 'success';
      report.steps.push({ label, expect, outcome: 'success', hash: r?.hash, feeChargedStroops: r?.feeChargedStroops, envelopeBytes: r?.envelopeBytes, pass });
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}${r?.hash ? `: tx ${r.hash}` : ''}`);
      return r;
    } catch (e) {
      const codes = e instanceof TxError ? e.codes : [];
      const got = codes.length ? `#${codes.join(',#')}` : String(e.message).slice(0, 120);
      const pass = expect === 'rejected' || (expect !== 'success' && got.includes(expect));
      report.steps.push({ label, expect, outcome: 'rejected', error: got, stage: e.stage, pass });
      console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}: rejected ${got}${e.stage === 'simulation' ? ' (signed simulation, not submitted)' : ''}`);
      return null;
    }
  };
}

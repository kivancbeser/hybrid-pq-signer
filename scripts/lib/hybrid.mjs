// Client-side signing for an OpenZeppelin stellar-accounts 0.8 smart account with two External
// signers: a WebAuthn/P-256 passkey and an ML-DSA key (Manatee format). Used by the testnet e2e
// script; the browser demo uses the same payload code with a real passkey.
import { execFileSync } from 'node:child_process';
import { sha256 } from '@noble/hashes/sha2.js';
import { p256 } from '@noble/curves/nist.js';
import { ml_dsa44 } from '@noble/post-quantum/ml-dsa.js';
import { Account, Address, TransactionBuilder, Operation, rpc, xdr, hash, nativeToScVal } from '@stellar/stellar-sdk';

export const NET = {
  rpcUrl: 'https://soroban-testnet.stellar.org',
  passphrase: 'Test SDF Network ; September 2015',
};
export const server = new rpc.Server(NET.rpcUrl);
export const MLDSA_CONTEXT = new TextEncoder().encode('manatee-wallet/v1');

const sym = (s) => xdr.ScVal.scvSymbol(s);
const bytes = (b) => xdr.ScVal.scvBytes(Buffer.from(b));
const u32 = (n) => xdr.ScVal.scvU32(n);
const map = (obj) => // contracttype struct: keys sorted
  xdr.ScVal.scvMap(Object.keys(obj).sort().map((k) => new xdr.ScMapEntry({ key: sym(k), val: obj[k] })));
const b64url = (u8) => Buffer.from(u8).toString('base64url');
const cmp = (a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b));

// ------------------------------------------------------------------ keys (testnet only)
// Test keys live in the macOS Keychain, never in the repository. On other systems, or with HPQ_EPHEMERAL_KEYS=1,
// they exist only in this process: enough for the runs that create a fresh account each time.
const memoryKeys = new Map();
function keychain(name, make) {
  if (process.platform !== 'darwin' || process.env.HPQ_EPHEMERAL_KEYS === '1') {
    if (!memoryKeys.has(name)) memoryKeys.set(name, Buffer.from(make()));
    return memoryKeys.get(name);
  }
  try {
    return Buffer.from(execFileSync('security', ['find-generic-password', '-a', 'hybrid-pq-signer', '-s', name, '-w']).toString().trim(), 'hex');
  } catch {
    const v = Buffer.from(make());
    // via `security -i` on stdin so the secret never appears in a process argument list
    execFileSync('security', ['-i'], { input: `add-generic-password -a hybrid-pq-signer -s ${name} -w ${v.toString('hex')}\n` });
    return v;
  }
}

/** Fee payer. Its key stays in the Keychain: transactions are signed by the stellar CLI. */
export function deployer(alias = 'pq-deployer') {
  const pub = execFileSync('stellar', ['keys', 'address', alias]).toString().trim();
  return {
    publicKey: () => pub,
    sign: (tx) => TransactionBuilder.fromXDR(
      execFileSync('stellar', ['tx', 'sign', '--sign-with-key', alias, '--network', 'testnet'], { input: tx.toXDR() }).toString().trim(),
      NET.passphrase),
  };
}

/** Software stand-in for a passkey: a P-256 key that produces real WebAuthn assertions. */
export function softPasskey(name, verifier) {
  const sk = keychain(`${name}-p256`, () => p256.utils.randomSecretKey());
  const pk = p256.getPublicKey(sk, false); // 65 bytes, uncompressed
  return {
    kind: 'passkey', verifier, keyData: pk,
    sign(digest) {
      const authenticatorData = Buffer.concat([Buffer.from(sha256(Buffer.from('localhost'))), Buffer.from([0x05]), Buffer.alloc(4)]); // UP|UV
      const clientData = Buffer.from(JSON.stringify({ type: 'webauthn.get', challenge: b64url(digest), origin: 'http://localhost' }));
      const msg = Buffer.concat([authenticatorData, Buffer.from(sha256(clientData))]);
      const signature = p256.sign(msg, sk, { lowS: true }); // sha256 prehash, 64-byte r||s
      return webauthnSigData(authenticatorData, clientData, signature);
    },
  };
}

/** WebAuthnSigData as the OZ verifier expects it: the XDR of the contracttype struct. */
export function webauthnSigData(authenticatorData, clientData, signature) {
  return map({ authenticator_data: bytes(authenticatorData), client_data: bytes(clientData), signature: bytes(signature) }).toXDR();
}

export function mldsaKey(name, verifier) {
  const seed = keychain(`${name}-mldsa44-seed`, () => crypto.getRandomValues(new Uint8Array(32)));
  const { publicKey, secretKey } = ml_dsa44.keygen(seed);
  return {
    kind: 'ml-dsa-44', verifier, publicKey, keyData: sha256(publicKey),
    sign(digest) {
      const sig = ml_dsa44.sign(digest, secretKey, { context: MLDSA_CONTEXT });
      return Buffer.concat([Buffer.from(publicKey), Buffer.from(sig)]);
    },
  };
}

export const signerScVal = (s) => xdr.ScVal.scvVec([sym('External'), new Address(s.verifier).toScVal(), bytes(s.keyData)]);
export const signerJson = (s) => ({ External: [s.verifier, Buffer.from(s.keyData).toString('hex')] });


/** Refuse to sign anything but the call we asked for (an RPC could substitute another invocation). */
function assertInvocation(entry, contractId, fn, args) {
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

// ------------------------------------------------------------------ OZ auth digest + payload

/** sha256(AuthDigestPreimage{account, context_rule_ids, signature_payload}.to_xdr()) */
export function authDigest(account, signaturePayload, ruleIds) {
  const pre = map({
    account: new Address(account).toScVal(),
    context_rule_ids: xdr.ScVal.scvVec(ruleIds.map(u32)),
    signature_payload: bytes(signaturePayload),
  });
  return sha256(pre.toXDR());
}

/** AuthPayload{context_rule_ids, signers: Map<Signer, Bytes>} with map keys in Soroban order. */
export function authPayload(ruleIds, signed) {
  const entries = [...signed].sort((a, b) =>
    cmp(new Address(a.signer.verifier).toBuffer(), new Address(b.signer.verifier).toBuffer()) || cmp(a.signer.keyData, b.signer.keyData));
  return map({
    context_rule_ids: xdr.ScVal.scvVec(ruleIds.map(u32)),
    signers: xdr.ScVal.scvMap(entries.map((x) => new xdr.ScMapEntry({ key: signerScVal(x.signer), val: bytes(x.sigData) }))),
  });
}

// ------------------------------------------------------------------ invoke as the smart account

/**
 * Calls `contractId.fn(args)` from a fee-paying source; every auth entry of `account` is signed
 * by `signers` and declares `ruleIds` (one per auth context, pre-order).
 * Returns {hash, status, result} or throws with the simulation/submit error.
 */
export async function invoke({ source, contractId, fn, args, account, signers, ruleIds, send = true, presignedAuth }) {
  const acct = await server.getAccount(source.publicKey());
  const seq = acct.sequenceNumber();
  const build = (ops) => new TransactionBuilder(new Account(source.publicKey(), seq), { fee: '10000000', networkPassphrase: NET.passphrase }).addOperation(ops).setTimeout(120).build();
  const op = Operation.invokeContractFunction({ contract: contractId, function: fn, args });
  let tx = build(op);

  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`simulate: ${sim.error}`);
  const { sequence } = await server.getLatestLedger();
  const exp = sequence + 100;
  const networkId = hash(Buffer.from(NET.passphrase));

  const rawAuth = sim.result?.auth ?? [];
  const auth = presignedAuth ?? await Promise.all(rawAuth.map((e) => typeof e === "string" ? xdr.SorobanAuthorizationEntry.fromXDR(e, "base64") : e).map(async (entry) => {
    const creds = entry.credentials();
    if (creds.switch().name !== 'sorobanCredentialsAddress') return entry;
    const ac = creds.address();
    if (Address.fromScAddress(ac.address()).toString() !== account) return entry;
    assertInvocation(entry, contractId, fn, args);
    ac.signatureExpirationLedger(exp);
    const pre = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization({
      networkId, nonce: ac.nonce(), signatureExpirationLedger: exp, invocation: entry.rootInvocation(),
    }));
    const payload = hash(pre.toXDR());
    const digest = authDigest(account, payload, ruleIds);
    // agent-policy v6 signers also need the payload and the rule ids they cover
    // Review round 4: signers may be async (agentSigner); await every signature.
    const signed = await Promise.all(signers.map(async (s) => ({ signer: s, sigData: await s.sign(digest, { signaturePayload: payload, ruleIds }) })));
    ac.signature(authPayload(ruleIds, signed));
    return entry;
  }));

  // Simulate again with the signatures in place: the first simulation did not run __check_auth,
  // so its resources (ML-DSA verify, policy storage) are too low.
  const op2 = Operation.invokeContractFunction({ contract: contractId, function: fn, args, auth });
  tx = build(op2);
  const sim2 = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim2)) {
    const inner = contractErrors(sim2.events).map((c) => `Error(Contract, #${c})`).join(' ');
    throw new Error(`simulate(signed): ${inner} ${sim2.error}`);
  }
  const cost = { cpuInsns: Number(sim2.transactionData?.build().resources().instructions() ?? 0), minResourceFee: sim2.minResourceFee };
  if (!send) return { simulated: true, cost, auth };
  tx = source.sign(rpc.assembleTransaction(tx, sim2).build());
  return submit(tx, { cost, auth });
}

/** Contract error codes found in diagnostic events (innermost first as emitted). */
export function contractErrors(events = []) {
  const out = [];
  const walk = (v) => {
    if (!v || typeof v.switch !== 'function') return;
    const n = v.switch().name;
    if (n === 'scvError' && v.error().switch().name === 'sceContract') out.push(Number(v.error().contractCode()));
    else if (n === 'scvVec') (v.vec() ?? []).forEach(walk);
  };
  for (const ev of events) {
    try {
      const e = typeof ev === 'string' ? xdr.DiagnosticEvent.fromXDR(ev, 'base64') : ev;
      const body = e.event().body().v0();
      body.topics().forEach(walk);
      walk(body.data());
    } catch { /* not a contract event */ }
  }
  return [...new Set(out)];
}

export async function submit(tx, extra = {}) {
  const sent = await server.sendTransaction(tx);
  if (sent.status === 'ERROR') throw new Error(`send: ${sent.errorResult?.result().switch().name}`);
  for (let i = 0; i < 30; i++) {
    const r = await server.getTransaction(sent.hash);
    if (r.status === 'SUCCESS') return { hash: sent.hash, status: r.status, result: r.returnValue, ...extra };
    if (r.status === 'FAILED') throw Object.assign(new Error(`tx failed ${sent.hash}`), { hash: sent.hash });
    await new Promise((res) => setTimeout(res, 1000));
  }
  throw new Error(`timeout ${sent.hash}`);
}

/** Read-only call (simulation) with no auth. */
export async function view(source, contractId, fn, args = []) {
  const src = await server.getAccount(source.publicKey());
  const tx = new TransactionBuilder(src, { fee: '100', networkPassphrase: NET.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: contractId, function: fn, args })).setTimeout(60).build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(`view ${fn}: ${sim.error}`);
  return sim.result.retval;
}

export { nativeToScVal, Address, xdr };

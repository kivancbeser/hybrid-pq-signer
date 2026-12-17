// Nested authorization against the USD tier policy, on Stellar testnet (test XLM only, no keys needed):
//   cd sdk && node test/nested-testnet.mjs        [REPORT=path.json]
// A test-fixture contract (contracts/test-forwarder) moves the account's XLM from inside its own call.
// The SDK's own signer refuses to sign anything but the requested direct call, so this test builds and
// signs the authorization entries itself — as an attacker or a third-party dApp could.
// Software P-256 passkey (real WebAuthn assertion format, not a device); keys in memory only.
import { readFileSync, writeFileSync } from 'node:fs';
import { Keypair, Operation, Address, nativeToScVal, scValToNative, xdr, hash } from '@stellar/stellar-sdk';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { createClient, TESTNET, TESTNET_CONTRACTS as C, usdPolicyParams, getAllowance, mldsa44Signer, webauthnSigner,
  signerScVal, authDigest, authPayload, contractErrors, hex, TxError } from '../src/index.js';
import { rpc } from '@stellar/stellar-sdk';

const WASM = new URL('../../contracts/test-forwarder/target/wasm32v1-none/release/test_forwarder.wasm', import.meta.url);
const ACCOUNT_WASM = '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c';
const XLM = 10_000_000n;
const results = [];
const fund = async (a) => { const r = await fetch(`${TESTNET.friendbot}?addr=${a}`); if (!r.ok) throw new Error('Friendbot failed'); };
const feePayer = Keypair.random(); await fund(feePayer.publicKey());
const recipient = Keypair.random().publicKey(); await fund(recipient);
const client = createClient({ readSource: feePayer.publicKey() });
const { server, passphrase } = client;

const sk = p256.utils.randomSecretKey();
const passkey = webauthnSigner({ verifier: C.webauthnVerifier, publicKey: p256.getPublicKey(sk, false), kind: 'passkey (software)',
  async getAssertion(ch) {
    const authenticatorData = new Uint8Array([...sha256(new TextEncoder().encode('localhost')), 0x05, 0, 0, 0, 0]);
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(ch).toString('base64url'), origin: 'http://localhost' }));
    return { authenticatorData, clientDataJSON, signature: p256.sign(new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]), sk, { format: 'der', lowS: false }) };
  } });
const mldsa = mldsa44Signer(hex(crypto.getRandomValues(new Uint8Array(32))), C.mldsaVerifier);
const A = (x) => new Address(x).toScVal();
const i128 = (n) => nativeToScVal(n, { type: 'i128' });

// --- setup: forwarder fixture + upgraded account (hybrid Default rule 0, passkey-only allowance rule 1, $2/24h)
const up = await client.sendOp(feePayer, Operation.uploadContractWasm({ wasm: readFileSync(WASM) }));
const fwdHash = Buffer.from(scValToNative(up.result));
const fwd = scValToNative((await client.sendOp(feePayer, Operation.createCustomContract({ address: new Address(feePayer.publicKey()), wasmHash: fwdHash,
  salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))) }))).result);
const ctor = [xdr.ScVal.scvVec([signerScVal(passkey), signerScVal(mldsa)]), xdr.ScVal.scvMap([])];
const account = scValToNative((await client.sendOp(feePayer, Operation.createCustomContract({ address: new Address(feePayer.publicKey()),
  wasmHash: Buffer.from(ACCOUNT_WASM, 'hex'), salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), constructorArgs: ctor }))).result);
await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer', args: [A(feePayer.publicKey()), A(account), i128(50n * XLM)] }));
await client.invokeAsAccount({ feePayer, account, contractId: account, fn: 'add_context_rule', signers: [passkey, mldsa], ruleIds: [0],
  args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), A(C.xlm)]), xdr.ScVal.scvString('everyday'), xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVec([signerScVal(passkey)]), xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: A(C.usdTierPolicy), val: usdPolicyParams({ oracle: C.reflector, token: C.xlm, dailyLimitUsd: 2 }) })])] });
console.log(`forwarder fixture ${fwd}\naccount ${account} (rule 0 passkey + ML-DSA, rule 1 passkey + $2 allowance)`);

const price = Number((await client.view(C.reflector, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])])).price) / 1e14;
const xlmFor = (usd) => BigInt(Math.floor((usd / price) * 1e7));

// --- a call to the forwarder with a hand-built authorization entry for the account
const contractFn = (contract, fn, args) => xdr.SorobanAuthorizedFunction.sorobanAuthorizedFunctionTypeContractFn(
  new xdr.InvokeContractArgs({ contractAddress: new Address(contract).toScAddress(), functionName: fn, args }));
async function viaForwarder({ fn, amount, signers, ruleIds }) {
  const tArgs = [A(account), A(recipient), i128(amount)];
  const fArgs = [A(C.xlm), A(account), A(recipient), i128(amount)];
  const transferInv = new xdr.SorobanAuthorizedInvocation({ function: contractFn(C.xlm, 'transfer', tArgs), subInvocations: [] });
  // forward: the account's authorization is rooted at the nested transfer; forward_authed: tree forward_authed -> transfer.
  const root = fn === 'forward' ? transferInv : new xdr.SorobanAuthorizedInvocation({ function: contractFn(fwd, fn, fArgs), subInvocations: [transferInv] });
  const exp = (await server.getLatestLedger()).sequence + 100;
  const nonce = xdr.Int64.fromString(String(BigInt.asIntN(64, BigInt('0x' + hex(crypto.getRandomValues(new Uint8Array(8)))))));
  const pre = xdr.HashIdPreimage.envelopeTypeSorobanAuthorization(new xdr.HashIdPreimageSorobanAuthorization({
    networkId: hash(Buffer.from(passphrase)), nonce, signatureExpirationLedger: exp, invocation: root }));
  const digest = authDigest(account, new Uint8Array(hash(pre.toXDR())), ruleIds);
  const signed = []; for (const s of signers) signed.push({ signer: s, sigData: await s.sign(digest) });
  const entry = new xdr.SorobanAuthorizationEntry({ rootInvocation: root, credentials: xdr.SorobanCredentials.sorobanCredentialsAddress(
    new xdr.SorobanAddressCredentials({ address: new Address(account).toScAddress(), nonce, signatureExpirationLedger: exp, signature: authPayload(ruleIds, signed) })) });
  const src = await server.getAccount(feePayer.publicKey());
  const { TransactionBuilder } = await import('@stellar/stellar-sdk');
  const tx = new TransactionBuilder(src, { fee: '10000000', networkPassphrase: passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: fwd, function: fn, args: fArgs, auth: [entry] })).setTimeout(120).build();
  const sim = await server.simulateTransaction(tx); // enforcing mode: the provided entry is verified, incl. the account's __check_auth
  if (rpc.Api.isSimulationError(sim)) throw new TxError(sim.error, contractErrors(sim.events));
  return client.submit(rpc.assembleTransaction(tx, sim).build(), feePayer);
}

async function run(name, o, expect) {
  const before = await getAllowance(client, C.usdTierPolicy, account);
  let outcome;
  try { const r = await viaForwarder(o); outcome = `success ${r.hash}`; }
  catch (e) { outcome = `refused ${e instanceof TxError && e.codes.length ? '#' + e.codes.join(',#') : String(e.message).slice(0, 80)}`; }
  const after = await getAllowance(client, C.usdTierPolicy, account);
  const pass = outcome.startsWith(expect.outcome) && (expect.counted === undefined || (after.spends.length > before.spends.length) === expect.counted);
  const rec = { name, amount_xlm: Number(o.amount) / 1e7, amount_usd: +(Number(o.amount) / 1e7 * price).toFixed(4), signers: o.signers.map((s) => s.kind), ruleIds: o.ruleIds,
    expected: expect, outcome, spentUsdBefore: before.spentUsd, spentUsdAfter: after.spentUsd, pass };
  results.push(rec);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}\n      ${outcome} · allowance used $${before.spentUsd} -> $${after.spentUsd} of $${after.limitUsd}`);
}

// 1. Payment made inside another contract, within the allowance: allowed, and it is priced and counted.
await run('nested transfer (auth rooted at transfer), passkey only, within allowance', { fn: 'forward', amount: xlmFor(0.5), signers: [passkey], ruleIds: [1] }, { outcome: 'success', counted: true });
// 2. Same path above the remaining allowance: refused by the policy.
{ const { remainingUsd } = await getAllowance(client, C.usdTierPolicy, account);
  await run('nested transfer (auth rooted at transfer), passkey only, above remaining allowance', { fn: 'forward', amount: xlmFor(remainingUsd + 0.5), signers: [passkey], ruleIds: [1] }, { outcome: 'refused #5110', counted: false }); }
// 3. The account authorizes the outer contract call too: that context matches no passkey-only rule.
await run('nested tree forward_authed -> transfer, passkey only, everyday rule for both contexts', { fn: 'forward_authed', amount: xlmFor(0.1), signers: [passkey], ruleIds: [1, 1] }, { outcome: 'refused', counted: false });
await run('nested tree forward_authed -> transfer, passkey only, admin rule for the outer call', { fn: 'forward_authed', amount: xlmFor(0.1), signers: [passkey], ruleIds: [0, 1] }, { outcome: 'refused', counted: false });
// 4. With passkey + ML-DSA on the admin rule the nested call works (like any large hybrid payment, not counted).
await run('nested tree forward_authed -> transfer, passkey + ML-DSA, admin rule', { fn: 'forward_authed', amount: xlmFor(3), signers: [passkey, mldsa], ruleIds: [0, 0] }, { outcome: 'success', counted: false });

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} as expected`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify({ date: new Date().toISOString(), network: 'testnet', signer: 'software P-256 passkey (in-memory)',
  forwarder_fixture: fwd, forwarder_wasm_sha256: hex(fwdHash), account, xlm_usd: price, results }, null, 2) + '\n');
process.exit(failed ? 1 : 0);

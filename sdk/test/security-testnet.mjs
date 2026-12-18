// Adversarial account configurations on Stellar testnet (test XLM only, no keys needed):
//   cd sdk && node test/security-testnet.mjs        [REPORT=path.json]
// Each case builds a real OZ v0.8.0 account, shows on-chain whether the passkey ALONE can act, and checks
// that the scanner never calls such an account protected. Plus: concurrent spending against one allowance.
// Software P-256 passkey (real WebAuthn assertion format, not a device); keys in memory only.
import { writeFileSync } from 'node:fs';
import { Keypair, Operation, Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { createClient, TESTNET, TESTNET_CONTRACTS as C, inspectAccount, usdPolicyParams, allowanceRuleArgs, getAllowance,
  mldsa44Signer, webauthnSigner, signerScVal, struct, hex, TxError } from '../src/index.js';

const THRESHOLD_POLICY = 'CD7GZSQVJ4LDDAFU2NFX6ROFW4MCQW35MSJ3PWVWWTJXWLNUUNWDEG7V'; // OZ v0.8.0 threshold-policy example (test fixture)
const ACCOUNT_WASM = '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c';
const XLM = 10_000_000n;
const results = [];
const fund = async (a) => { const r = await fetch(`${TESTNET.friendbot}?addr=${a}`); if (!r.ok) throw new Error('Friendbot failed'); };
const feePayer = Keypair.random(); await fund(feePayer.publicKey());
const recipient = Keypair.random().publicKey(); await fund(recipient);
const client = createClient({ readSource: feePayer.publicKey() });

const sk = p256.utils.randomSecretKey();
const passkey = webauthnSigner({ verifier: C.webauthnVerifier, publicKey: p256.getPublicKey(sk, false), kind: 'passkey (software)',
  async getAssertion(ch) {
    const authenticatorData = new Uint8Array([...sha256(new TextEncoder().encode('localhost')), 0x05, 0, 0, 0, 0]);
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: Buffer.from(ch).toString('base64url'), origin: 'http://localhost' }));
    return { authenticatorData, clientDataJSON, signature: p256.sign(new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]), sk, { format: 'der', lowS: false }) };
  } });
const mldsa = mldsa44Signer(hex(crypto.getRandomValues(new Uint8Array(32))), C.mldsaVerifier);
const Default = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]);
const callTo = (c) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), new Address(c).toScVal()]);
const signers = (...s) => xdr.ScVal.scvVec(s.map(signerScVal));
const policies = (m = []) => xdr.ScVal.scvMap(m.map(([k, v]) => new xdr.ScMapEntry({ key: new Address(k).toScVal(), val: v })));

async function deploy(ctorSigners, ctorPolicies = policies()) {
  const r = await client.sendOp(feePayer, Operation.createCustomContract({ address: new Address(feePayer.publicKey()), wasmHash: Buffer.from(ACCOUNT_WASM, 'hex'),
    salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), constructorArgs: [ctorSigners, ctorPolicies] }));
  const a = scValToNative(r.result);
  await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer', args: [new Address(feePayer.publicKey()).toScVal(), new Address(a).toScVal(), nativeToScVal(50n * XLM, { type: 'i128' })] }));
  return a;
}
const asAcct = (account, o) => client.invokeAsAccount({ feePayer, account, ...o });
const addRule = (account, ctx, name, sig, pol, auth, ruleIds) => asAcct(account, { contractId: account, fn: 'add_context_rule', signers: auth, ruleIds, args: [ctx, xdr.ScVal.scvString(name), xdr.ScVal.scvVoid(), sig, pol] });
const pay = (account, amount, s, ruleIds) => asAcct(account, { contractId: C.xlm, fn: 'transfer', signers: s, ruleIds, args: [new Address(account).toScVal(), new Address(recipient).toScVal(), nativeToScVal(amount, { type: 'i128' })] });

async function check(name, account, attack, expectAttack, expectScan) {
  const i = await inspectAccount(client, account); // scan the configuration before the attack changes it
  let attackOutcome;
  try { const r = await attack(); attackOutcome = `succeeded (tx ${r.hash})`; } catch (e) { attackOutcome = `refused ${e instanceof TxError && e.codes.length ? '#' + e.codes.join(',#') : String(e.message).slice(0, 60)}`; }
  const pass = attackOutcome.startsWith(expectAttack) && i.scan.authorization === expectScan;
  results.push({ name, account, attack: attackOutcome, scanner: i.scan.authorization, overall: i.scan.status, issues: i.scan.issues, passkeyAloneCan: i.passkeyAloneCan, pass });
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}\n      passkey-alone attack: ${attackOutcome}\n      scanner: ${i.scan.status} — ${i.scan.issues.join(' ') || 'no issues'}`);
}

// 1. Threshold policy: ML-DSA is listed, but a 1-of-2 threshold lets the passkey act alone.
{
  const a = await deploy(signers(passkey, mldsa), policies([[THRESHOLD_POLICY, struct({ threshold: xdr.ScVal.scvU32(1) })]]));
  await check('threshold policy 1-of-2 on a rule listing passkey + ML-DSA', a, () => pay(a, 1n * XLM, [passkey], [0]), 'succeeded', 'review');
}
// 2. Overlapping admin rules / persistent admin access: hybrid Default rule plus a leftover passkey-only Default rule.
{
  const a = await deploy(signers(passkey, mldsa));
  await addRule(a, Default, 'leftover-admin', signers(passkey), policies(), [passkey, mldsa], [0]);
  await check('leftover passkey-only Default rule next to the hybrid rule', a, () => asAcct(a, { contractId: a, fn: 'remove_context_rule', args: [xdr.ScVal.scvU32(0)], signers: [passkey], ruleIds: [1] }), 'succeeded', 'unprotected');
}
// 3. Persistent admin through a CallContract(account itself) rule.
{
  const a = await deploy(signers(passkey, mldsa));
  await addRule(a, callTo(a), 'self-admin', signers(passkey), policies(), [passkey, mldsa], [0]);
  await check('passkey-only rule scoped to the account itself (admin calls)', a, () => addRule(a, Default, 'backdoor', signers(passkey), policies(), [passkey], [1]), 'succeeded', 'unprotected');
}
// 4. Control: correctly upgraded account; the same attacks are refused.
let protectedAcct;
{
  const a = await deploy(signers(passkey, mldsa));
  await addRule(a, callTo(C.xlm), 'everyday', signers(passkey), policies([[C.usdTierPolicy, usdPolicyParams({ oracle: C.reflector, token: C.xlm, dailyLimitUsd: 2 })]]), [passkey, mldsa], [0]);
  await check('control: hybrid admin rule + allowance rule only', a, () => addRule(a, Default, 'backdoor', signers(passkey), policies(), [passkey], [1]), 'refused', 'protected');
  protectedAcct = a;
}
// 5. Concurrent spending: two passkey-only payments, each within the remaining allowance but not together,
//    prepared against the same state and submitted at the same time from two fee payers.
{
  const a = protectedAcct;
  const { remainingUsd } = await getAllowance(client, C.usdTierPolicy, a);
  const price = Number(await client.view(C.reflector, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])]).then((p) => p.price)) / 1e14;
  const each = BigInt(Math.floor((remainingUsd * 0.6 / price) * 1e7));
  const fp2 = Keypair.random(); await fund(fp2.publicKey());
  const prep = (fp) => client.prepareAccountCall({ feePayer: fp, account: a, contractId: C.xlm, fn: 'transfer', signers: [passkey], ruleIds: [1],
    args: [new Address(a).toScVal(), new Address(recipient).toScVal(), nativeToScVal(each, { type: 'i128' })] });
  const [p1, p2] = [await prep(feePayer), await prep(fp2)]; // both simulate fine: each fits alone
  const outs = await Promise.allSettled([client.submit(p1.tx, feePayer), client.submit(p2.tx, fp2)]);
  const ok = outs.filter((o) => o.status === 'fulfilled').length;
  const after = await getAllowance(client, C.usdTierPolicy, a);
  const pass = ok === 1 && after.spentUsd <= after.limitUsd && after.spends.length === 1;
  const rec = { name: 'concurrent passkey-only payments, each 60% of the remaining allowance', each_xlm: Number(each) / 1e7,
    outcomes: outs.map((o) => o.status === 'fulfilled' ? `success ${o.value.hash}` : `failed on-chain ${o.reason.hash ?? ''} (${o.reason.message.slice(0, 40)})`),
    spentUsdAfter: after.spentUsd, limitUsd: after.limitUsd, recordedSpends: after.spends.length, pass };
  results.push(rec);
  console.log(`${pass ? 'PASS' : 'FAIL'}  ${rec.name}: ${rec.outcomes.join(' | ')} · spent $${after.spentUsd} of $${after.limitUsd}, ${after.spends.length} spend recorded`);
}

const failed = results.filter((r) => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} as expected`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify({ date: new Date().toISOString(), network: 'testnet', signer: 'software P-256 passkey (in-memory)', threshold_policy_fixture: THRESHOLD_POLICY, results }, null, 2) + '\n');
process.exit(failed ? 1 : 0);

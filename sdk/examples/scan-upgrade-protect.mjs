// Runnable integration example (Stellar testnet, test XLM only, no keys needed):
//   cd sdk && npm ci --ignore-scripts && node examples/scan-upgrade-protect.mjs
//
// It plays a wallet that already has a passkey-only OpenZeppelin smart account, then:
//   Scan    – inspect the account's authorization rules
//   Upgrade – add → test → protect → tighten (Stellar's "add first, test, then tighten")
//   Protect – passkey-only payments within a USD allowance, priced by Reflector
// The passkey here is a SOFTWARE P-256 key that produces real WebAuthn assertions; it is not a device.
// All keys live in memory for this run only. REPORT=path.json writes the results.
import { writeFileSync } from 'node:fs';
import { Keypair, Operation, Address, nativeToScVal, scValToNative, xdr } from '@stellar/stellar-sdk';
import { p256 } from '@noble/curves/nist.js';
import { sha256 } from '@noble/hashes/sha2.js';
import {
  createClient, TESTNET, TESTNET_CONTRACTS as C, inspectAccount, planUpgrade, usdPolicyParams, getAllowance, testEvidence, verifyTestEvidence, assertPlanCurrent,
  mldsa44Signer, webauthnSigner, corruptSigner, signerScVal, hex, unhex, TxError,
} from '../src/index.js';

const ACCOUNT_WASM = '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c';
const XLM = 10_000_000n;
const log = (...a) => console.log(...a);
const report = { date: new Date().toISOString(), network: 'testnet', signer: 'software P-256 passkey (in-memory)', steps: [], scans: [], measurements: [] };

// ---- throwaway fee payer and recipient (Friendbot)
const feePayer = Keypair.random();
const recipient = process.env.RECIPIENT ?? Keypair.random().publicKey();
for (const a of [feePayer.publicKey(), ...(process.env.RECIPIENT ? [] : [recipient])]) {
  const r = await fetch(`${TESTNET.friendbot}?addr=${a}`); if (!r.ok) throw new Error('Friendbot failed');
}
const client = createClient({ readSource: feePayer.publicKey() });

// ---- software passkey (WebAuthn assertion format) and ML-DSA-44 key, in memory only
const pkSecret = p256.utils.randomSecretKey();
const b64url = (u8) => Buffer.from(u8).toString('base64url');
const passkey = webauthnSigner({ verifier: C.webauthnVerifier, publicKey: p256.getPublicKey(pkSecret, false), kind: 'passkey (software)',
  async getAssertion(challenge) {
    const authenticatorData = new Uint8Array([...sha256(new TextEncoder().encode('localhost')), 0x05, 0, 0, 0, 0]); // UP|UV
    const clientDataJSON = new TextEncoder().encode(JSON.stringify({ type: 'webauthn.get', challenge: b64url(challenge), origin: 'http://localhost' }));
    const signature = p256.sign(new Uint8Array([...authenticatorData, ...sha256(clientDataJSON)]), pkSecret, { format: 'der', lowS: false });
    return { authenticatorData, clientDataJSON, signature };
  } });
const mldsa = mldsa44Signer(hex(crypto.getRandomValues(new Uint8Array(32))), C.mldsaVerifier);
const pick = (names) => names.map((n) => (n === 'passkey' ? passkey : mldsa));

async function run(label, o, expect = 'success') {
  try {
    const r = await client.invokeAsAccount({ feePayer, ...o });
    report.steps.push({ label, expect, outcome: 'success', hash: r.hash, pass: expect === 'success' });
    report.measurements.push({ label, signers: o.signers.map((s) => s.kind), envelopeBytes: r.envelopeBytes, feeChargedStroops: r.feeChargedStroops, cpuInsns: r.cpuInsns });
    log(`${expect === 'success' ? 'PASS' : 'FAIL'}  ${label}: tx ${r.hash} · ${r.envelopeBytes} B · fee ${r.feeChargedStroops} stroops`);
    return r;
  } catch (e) {
    const codes = e instanceof TxError ? e.codes : [];
    const got = codes.length ? `#${codes.join(',#')}` : String(e.message).slice(0, 80);
    const pass = expect === 'rejected' ? true : expect !== 'success' && got.includes(expect);
    report.steps.push({ label, expect, outcome: 'rejected', error: got, stage: e.stage, pass });
    log(`${pass ? 'PASS' : 'FAIL'}  ${label}: rejected ${got}${e.stage === 'simulation' ? ' (signed simulation, not submitted)' : ''}`);
  }
}
async function scan(label, expectStatus) {
  const i = await inspectAccount(client, account, { token: C.xlm });
  const pass = i.scan.authorization === expectStatus && i.account === account;
  report.scans.push({ label, account: i.account, compatibility: i.compatibility, status: i.scan.status, authorization: i.scan.authorization, approvalCoverage: i.scan.approvals.coverage, issues: i.scan.issues, caveats: i.scan.caveats, passkeyAloneCan: i.passkeyAloneCan, rules: i.rules.map((r) => r.id), balanceXlm: Number(i.balance) / 1e7, pass });
  log(`${pass ? 'PASS' : 'FAIL'}  scan [${label}]: rules ${i.scan.authorization} · overall ${i.scan.status} (expected ${expectStatus}) · ${i.compatibility} · rules ${i.rules.map((r) => r.id).join(',')} · ${Number(i.balance) / 1e7} XLM`);
  return i;
}

// ---- "existing" passkey-only wallet
const dep = await client.sendOp(feePayer, Operation.createCustomContract({ address: new Address(feePayer.publicKey()), wasmHash: Buffer.from(ACCOUNT_WASM, 'hex'),
  salt: Buffer.from(crypto.getRandomValues(new Uint8Array(32))), constructorArgs: [xdr.ScVal.scvVec([signerScVal(passkey)]), xdr.ScVal.scvMap([])] }));
const account = scValToNative(dep.result);
await client.sendOp(feePayer, Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer',
  args: [new Address(feePayer.publicKey()).toScVal(), new Address(account).toScVal(), nativeToScVal(100n * XLM, { type: 'i128' })] }));
report.account = account; report.recipient = recipient;
log('existing passkey-only account:', account);

const pay = (amount, signers, ruleIds) => ({ account, contractId: C.xlm, fn: 'transfer', signers, ruleIds,
  args: [new Address(account).toScVal(), new Address(recipient).toScVal(), nativeToScVal(amount, { type: 'i128' })] });
const opts = { passkey, mldsa, token: C.xlm, policy: C.usdTierPolicy, testRecipient: recipient,
  params: usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', tokenDecimals: 7, dailyLimitUsd: 2 }) };

// ---- Scan
let insp = await scan('before', 'unprotected');
await run('before: 20 XLM with the passkey alone', pay(20n * XLM, [passkey], [0]));

// ---- Upgrade: add
for (const s of planUpgrade(insp, opts)) await run(`add: ${s.note}`, { account, ...s, signers: pick(s.signers) });
insp = await scan('after add (old passkey-only rule still active)', 'unprotected');

// ---- Upgrade: test (positive and negative) before anything is removed
let evidence;
for (const s of planUpgrade(insp, opts).filter((x) => x.step === 'test')) {
  const ok = await run('test: 1 stroop through the new rule with passkey + ML-DSA', { account, ...s, signers: pick(s.signers) });
  await run('test: same call with one flipped ML-DSA signature byte', { account, ...s, signers: [passkey, corruptSigner(mldsa)] }, 'rejected');
  await run('test: same call with a different ML-DSA key', { account, ...s, signers: [passkey, mldsa44Signer(hex(crypto.getRandomValues(new Uint8Array(32))), C.mldsaVerifier)] }, '#3002');
  // Evidence is bound to this account, this rule and these keys, and checked against the chain.
  if (ok) { evidence = testEvidence({ account, ruleId: s.ruleIds[0], signers: [passkey, mldsa], hash: ok.hash }); await verifyTestEvidence(client, evidence); }
}
if (!evidence) throw new Error('ML-DSA test failed: not tightening');

// ---- Protect, then tighten: one step at a time, re-planned from the chain; re-inspect right before sending
for (let i = 0; i < 4; i++) {
  insp = await inspectAccount(client, account, { token: C.xlm });
  const [s] = planUpgrade(insp, { ...opts, testEvidence: evidence });
  if (!s) break;
  await assertPlanCurrent(client, account, s);
  if (!(await run(`${s.step}: ${s.note}`, { account, ...s, signers: pick(s.signers) }))) break;
}
insp = await scan('upgraded', 'protected');
const hybridRule = insp.rules.find((r) => r.name === 'hybrid-admin').id;
const everydayRule = insp.rules.find((r) => r.name === 'everyday').id;

// ---- Protect: adaptive payments
log('allowance:', await getAllowance(client, C.usdTierPolicy, account));
await run('small 5 XLM, passkey alone (everyday rule)', pay(5n * XLM, [passkey], [everydayRule]));
await run('large 20 XLM, passkey alone (everyday rule) -> over allowance', pay(20n * XLM, [passkey], [everydayRule]), '#5110');
await run('large 20 XLM, passkey alone (hybrid rule) -> ML-DSA missing', pay(20n * XLM, [passkey], [hybridRule]), '#3002');
await run('large 20 XLM, passkey + ML-DSA', pay(20n * XLM, [passkey, mldsa], [hybridRule]));
await run('re-add a passkey-only admin rule with the passkey alone -> refused', { account, contractId: account, fn: 'add_context_rule', signers: [passkey], ruleIds: [everydayRule],
  args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('backdoor'), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([signerScVal(passkey)]), xdr.ScVal.scvMap([])] }, '#3002');
log('allowance:', await getAllowance(client, C.usdTierPolicy, account));
await scan('final', 'protected');

const all = [...report.steps, ...report.scans];
const failed = all.filter((x) => !x.pass).length;
log(`\n${all.length - failed}/${all.length} as expected · account ${account} kept its address`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
process.exit(failed ? 1 : 0);

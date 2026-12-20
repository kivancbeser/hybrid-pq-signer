// Reproduction (Stellar testnet, isolated throwaway accounts): does a SEP-41 token allowance granted
// while the account was passkey-only survive the add → test → protect → tighten upgrade?
//   node test/approvals-testnet.mjs        REPORT=path.json to save
import { writeFileSync } from 'node:fs';
import { Keypair, Address, nativeToScVal, Operation } from '@stellar/stellar-sdk';
import { TESTNET_CONTRACTS as C, inspectAccount, planUpgrade, usdPolicyParams, corruptSigner, getAllowance, testEvidence, verifyTestEvidence, assertPlanCurrent, discoverApprovals, revokeApprovalStep } from '../src/index.js';
import { setup, softwarePasskey, randomMldsa, deployAccount, recorder, friendbot, XLM } from './lib/harness.mjs';

const report = { date: new Date().toISOString(), network: 'testnet', signer: 'software P-256 passkey (in-memory)', steps: [], observations: {} };
const run = recorder(report);
const { feePayer, client } = await setup();
const spender = Keypair.random();            // stands for a dApp or an attacker the old key approved
await friendbot(spender.publicKey());
const passkey = softwarePasskey(), mldsa = randomMldsa();
const pick = (n) => n.map((x) => (x === 'passkey' ? passkey : mldsa));
const { account } = await deployAccount(client, feePayer, [passkey], 100n);
report.account = account; report.spender = spender.publicKey();
console.log('passkey-only account', account, 'spender', spender.publicKey());

const asAccount = (o) => client.invokeAsAccount({ feePayer, account, ...o });
const { sequence } = await client.server.getLatestLedger();
const allowanceOf = async () => BigInt(await client.view(C.xlm, 'allowance', [new Address(account).toScVal(), new Address(spender.publicKey()).toScVal()]));

// 1. while passkey-only: approve 40 XLM to the spender (passkey alone, rule 0)
await run('approve 40 XLM to spender with the passkey alone (before upgrade)', () => asAccount({ contractId: C.xlm, fn: 'approve', signers: [passkey], ruleIds: [0],
  args: [new Address(account).toScVal(), new Address(spender.publicKey()).toScVal(), nativeToScVal(40n * XLM, { type: 'i128' }), nativeToScVal(sequence + 100000, { type: 'u32' })] }));
report.observations.allowanceBefore = String(await allowanceOf());

// 2. upgrade in place (add → test → protect → tighten)
const opts = { passkey, mldsa, token: C.xlm, policy: C.usdTierPolicy, testRecipient: feePayer.publicKey(),
  params: usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', tokenDecimals: 7, dailyLimitUsd: 2 }) };
let insp = await inspectAccount(client, account, { token: C.xlm });
for (const s of planUpgrade(insp, opts)) await run(`upgrade ${s.step}`, () => asAccount({ ...s, signers: pick(s.signers) }));
insp = await inspectAccount(client, account, { token: C.xlm });
let evidence;
for (const s of planUpgrade(insp, opts).filter((x) => x.step === 'test')) {
  await run('test: corrupted ML-DSA signature refused', () => asAccount({ ...s, signers: [passkey, corruptSigner(mldsa)] }), 'rejected');
  const ok = await run('test: 1 stroop with passkey + ML-DSA', () => asAccount({ ...s, signers: pick(s.signers) }));
  if (ok) { evidence = testEvidence({ account, ruleId: s.ruleIds[0], signers: [passkey, mldsa], hash: ok.hash }); await verifyTestEvidence(client, evidence); }
}
for (let i = 0; i < 4; i++) {
  insp = await inspectAccount(client, account, { token: C.xlm });
  const [s] = planUpgrade(insp, { ...opts, testEvidence: evidence });
  if (!s) break;
  await assertPlanCurrent(client, account, s);
  if (!(await run(`upgrade ${s.step}`, () => asAccount({ ...s, signers: pick(s.signers) })))) break;
}
insp = await inspectAccount(client, account, { token: C.xlm });
report.observations.scanAfterUpgrade = insp.scan.status;
report.observations.approvalsFound = insp.approvals;
report.steps.push({ label: 'scanner: rules protected, overall review because of the surviving approval', pass: insp.scan.status === 'review' && insp.scan.authorization === 'protected' && insp.approvals?.active?.some((a) => a.spender === spender.publicKey()) });
console.log(`${report.steps.at(-1).pass ? 'PASS' : 'FAIL'}  scanner: ${insp.scan.status} · approvals found: ${insp.approvals?.active?.length} (${insp.approvals?.assessed})`);
report.observations.allowanceAfterUpgrade = String(await allowanceOf());
console.log('scanner after upgrade:', insp.scan.status, '· allowance still', Number(await allowanceOf()) / 1e7, 'XLM');
const hybridRule = insp.rules.find((r) => r.name === 'hybrid-admin').id;

// 3. the spender pulls 30 XLM with transfer_from: only the SPENDER signs; the account's rules, ML-DSA and the USD cap never run
const pull = (amount) => client.sendOp(spender, Operation.invokeContractFunction({ contract: C.xlm, function: 'transfer_from',
  args: [new Address(spender.publicKey()).toScVal(), new Address(account).toScVal(), new Address(spender.publicKey()).toScVal(), nativeToScVal(amount, { type: 'i128' })] }));
const pulled = await run('FINDING: spender pulls 30 XLM via the pre-upgrade allowance (no passkey, no ML-DSA, no USD cap)', () => pull(30n * XLM));
report.observations.bypassConfirmed = !!pulled;
report.observations.budgetAfterPull = await getAllowance(client, C.usdTierPolicy, account).catch((e) => String(e.message));

// 4. revoke: approve(spender, 0) is an approve call, so it needs the hybrid rule (passkey + ML-DSA)
const { sequence: now } = await client.server.getLatestLedger();
const revoke = revokeApprovalStep({ account, token: C.xlm, spender: spender.publicKey(), hybridRuleId: hybridRule, ledger: now });
const revokeArgs = revoke.args;
await run('revoke with the passkey alone (hybrid rule) is refused', () => asAccount({ contractId: C.xlm, fn: 'approve', signers: [passkey], ruleIds: [hybridRule], args: revokeArgs }), '#3002');
const everydayRule = insp.rules.find((r) => r.name === 'everyday').id;
await run('revoke with the passkey alone through the everyday (allowance) rule is refused', () => asAccount({ contractId: C.xlm, fn: 'approve', signers: [passkey], ruleIds: [everydayRule], args: revokeArgs }), 'rejected');
await run('revoke with passkey + ML-DSA (approve amount 0)', () => asAccount({ contractId: C.xlm, fn: 'approve', signers: [passkey, mldsa], ruleIds: [hybridRule], args: revokeArgs }));
report.observations.allowanceAfterRevoke = String(await allowanceOf());
await run('spender pull after revoke is refused', () => pull(1n * XLM), 'rejected');
const finalInsp = await inspectAccount(client, account, { token: C.xlm });
report.observations.scanAfterRevoke = finalInsp.scan.status;
report.observations.caveatsAfterRevoke = finalInsp.scan.caveats;
report.steps.push({ label: 'after revoke: rules protected, overall partial (approval history only partly searched), never protected', pass: finalInsp.scan.authorization === 'protected' && finalInsp.scan.status === 'partial' && finalInsp.scan.caveats.some((c) => /partly searched/.test(c)) });
console.log(`${report.steps.at(-1).pass ? 'PASS' : 'FAIL'}  scanner after revoke: ${finalInsp.scan.status}`);

const failed = report.steps.filter((x) => !x.pass).length;
console.log(`\n${report.steps.length - failed}/${report.steps.length} as expected`, report.observations);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
process.exit(failed ? 1 : 0);

// Testnet: configuration changes between upgrade stages and misuse of test evidence must be refused.
//   node test/stages-testnet.mjs      REPORT=path.json to save
import { writeFileSync } from 'node:fs';
import { xdr, Address } from '@stellar/stellar-sdk';
import { TESTNET_CONTRACTS as C, inspectAccount, planUpgrade, usdPolicyParams, testEvidence, verifyTestEvidence, assertPlanCurrent, signerScVal, u32 } from '../src/index.js';
import { setup, softwarePasskey, randomMldsa, deployAccount, recorder } from './lib/harness.mjs';

const report = { date: new Date().toISOString(), network: 'testnet', signer: 'software P-256 passkey (in-memory)', steps: [] };
const run = recorder(report);
const check = (label, cond, detail = '') => { report.steps.push({ label, pass: !!cond, detail }); console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}${detail ? `: ${detail}` : ''}`); };
const throwsLike = async (label, fn, re) => { try { await fn(); check(label, false, 'did not throw'); } catch (e) { check(label, re.test(e.message), e.message.slice(0, 140)); } };

const { feePayer, client } = await setup();
const passkey = softwarePasskey(), mldsa = randomMldsa();
const pick = (n) => n.map((x) => (x === 'passkey' ? passkey : mldsa));
const { account } = await deployAccount(client, feePayer, [passkey], 50n);
report.account = account; console.log('account', account);
const as = (o) => client.invokeAsAccount({ feePayer, account, ...o });
const opts = { passkey, mldsa, token: C.xlm, policy: C.usdTierPolicy, testRecipient: feePayer.publicKey(),
  params: usdPolicyParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', tokenDecimals: 7, dailyLimitUsd: 2 }) };
const quick = () => inspectAccount(client, account, { token: C.xlm, approvals: false });

// 1. plan "add", then change the account before sending it
let insp = await quick();
const [add] = planUpgrade(insp, opts);
await run('config change between stages: passkey alone adds a passkey-only rule for the XLM token', () => as({
  contractId: account, fn: 'add_context_rule', signers: [passkey], ruleIds: [0],
  args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), new Address(C.xlm).toScVal()]), xdr.ScVal.scvString('sneaky'), xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVec([signerScVal(passkey)]), xdr.ScVal.scvMap([])] }));
await throwsLike('assertPlanCurrent refuses the stale "add" step', () => assertPlanCurrent(client, account, add, { approvals: false }), /changed since/);
insp = await quick();
await throwsLike('re-planning refuses while the extra passkey-only path exists', async () => planUpgrade(insp, opts), /would remain/);

// 2. remove it (passkey alone still can, before the upgrade), then upgrade normally
const sneakyId = insp.rules.find((r) => r.name === 'sneaky').id;
await run('remove the extra rule', () => as({ contractId: account, fn: 'remove_context_rule', signers: [passkey], ruleIds: [0], args: [u32(sneakyId)] }));
insp = await quick();
for (const s of planUpgrade(insp, opts)) { await assertPlanCurrent(client, account, s, { approvals: false }); await run(`upgrade ${s.step}`, () => as({ ...s, signers: pick(s.signers) })); }
insp = await quick();
const test = planUpgrade(insp, opts).find((s) => s.step === 'test');
const ok = await run('test through the hybrid rule', () => as({ ...test, signers: pick(test.signers) }));
const ev = testEvidence({ account, ruleId: test.ruleIds[0], signers: [passkey, mldsa], hash: ok.hash });
check('verifyTestEvidence accepts the real evidence', await verifyTestEvidence(client, ev).catch(() => false));

// 3. evidence misuse
await throwsLike('evidence naming another account is refused on-chain', () => verifyTestEvidence(client, { ...ev, account: C.usdTierPolicy }), /not authorized by this account/);
await throwsLike('evidence naming another rule id is refused on-chain', () => verifyTestEvidence(client, { ...ev, ruleId: ev.ruleId + 7 }), /used rule/);
await throwsLike('evidence with another key is refused on-chain', () => verifyTestEvidence(client, testEvidence({ account, ruleId: ev.ruleId, signers: [passkey, randomMldsa()], hash: ok.hash })), /different keys/);
await throwsLike('planUpgrade refuses evidence for another rule id', async () => planUpgrade(insp, { ...opts, testEvidence: { ...ev, ruleId: 9 } }), /does not match/);
const steps = planUpgrade(insp, { ...opts, testEvidence: ev }).map((s) => s.step);
check('with matching evidence the plan is protect then tighten', steps.join(',') === 'protect,tighten', steps.join(','));

const failed = report.steps.filter((x) => !x.pass).length;
console.log(`\n${report.steps.length - failed}/${report.steps.length} as expected`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
process.exit(failed ? 1 : 0);

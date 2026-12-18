// Interop proof of concept (testnet, read + write to throwaway accounts only): upgrade an OZ account using
// MANATEE's public testnet ML-DSA verifier (CANJ3PIM…) instead of this project's, then scan it.
// Nothing in Manatee's repositories or contracts is modified; their deployed verifier is only called.
//   node examples/interop-manatee-verifier.mjs     REPORT=path.json to save
import { writeFileSync } from 'node:fs';
import { TESTNET_CONTRACTS as C, inspectAccount, planUpgrade, testEvidence, verifyTestEvidence, dualLimitParams, V2_ASSETS, mldsa44Signer, hex, corruptSigner, wasmHash, KNOWN_WASM } from '../src/index.js';
import { setup, softwarePasskey, deployAccount } from '../test/lib/harness.mjs';

const MANATEE_VERIFIER = 'CANJ3PIMAOBUEIJRQN7FZ2MHUISKQH7PDXHU4L5HLRMK6HSUSFTB6J43';
const report = { date: new Date().toISOString(), network: 'testnet', verifier: MANATEE_VERIFIER, steps: [] };
const { feePayer, client } = await setup();
const h = await wasmHash(client, MANATEE_VERIFIER);
report.verifierWasm = h; console.log('Manatee verifier Wasm', h, h === KNOWN_WASM[MANATEE_VERIFIER] ? '(matches reviewed hash)' : '(CHANGED)');
const passkey = softwarePasskey(), mldsa = mldsa44Signer(hex(crypto.getRandomValues(new Uint8Array(32))), MANATEE_VERIFIER);
const { account } = await deployAccount(client, feePayer, [passkey], 20n);
report.account = account; console.log('account', account);
const params = dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: 2, dailyLimitUnits: 10, priceBandUsd: V2_ASSETS.XLM.band });
let evidence;
for (;;) {
  const insp = await inspectAccount(client, account, { mode: 'quick' });
  const [step] = planUpgrade(insp, { passkey, mldsa, token: C.xlm, policy: C.dualLimitPolicy, params, testEvidence: evidence, testRecipient: feePayer.publicKey() });
  if (!step) break;
  const signers = step.signers.map((s) => (s === 'passkey' ? passkey : mldsa));
  if (step.step === 'test') {
    try { await client.prepareAccountCall({ feePayer, account, ...step, signers: [passkey, corruptSigner(mldsa)] }); report.steps.push({ step: 'corrupted ML-DSA via Manatee verifier', pass: false }); }
    catch (e) { report.steps.push({ step: 'corrupted ML-DSA via Manatee verifier refused', pass: true, error: String(e.message).slice(0, 80) }); console.log('corrupted ML-DSA signature refused by the Manatee verifier'); }
  }
  const r = await client.invokeAsAccount({ feePayer, account, ...step, signers });
  report.steps.push({ step: step.step, hash: r.hash, feeChargedStroops: r.feeChargedStroops, envelopeBytes: r.envelopeBytes, pass: true });
  console.log(step.step.padEnd(8), r.hash, `${r.envelopeBytes} B`, `${r.feeChargedStroops} stroops`);
  if (step.step === 'test') { evidence = testEvidence({ account, ruleId: step.ruleIds[0], signers: [passkey, mldsa], hash: r.hash }); await verifyTestEvidence(client, evidence); }
}
const insp = await inspectAccount(client, account, { mode: 'quick' });
const hy = insp.scan.results.find((r) => r.rule.name === 'hybrid-admin');
report.scan = { authorization: insp.scan.authorization, hybridRule: hy.level, reason: hy.reason };
const pass = insp.scan.authorization === 'protected' && hy.level === 'protected';
report.steps.push({ step: 'scanner recognizes the Manatee verifier as post-quantum: rules protected', pass });
console.log(`${pass ? 'PASS' : 'FAIL'}  scan: rules ${insp.scan.authorization} · hybrid rule ${hy.level}: ${hy.reason}`);
if (process.env.REPORT) writeFileSync(process.env.REPORT, JSON.stringify(report, null, 2) + '\n');
process.exit(report.steps.every((s) => s.pass) ? 0 : 1);

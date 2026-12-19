// Rolling-window verification for the dual-limit policy v2 on testnet: a REAL passkey-only payment after 24 h.
// Test keys (software passkey secret + ML-DSA seed, testnet only) live in the macOS Keychain, never in files.
//
//   node test/v2-rolling-window.mjs prepare   # today: account, v2 rule (cap 5 XLM), spend 4.5 XLM, prove 1 more is refused
//   node test/v2-rolling-window.mjs status    # when it becomes eligible (UTC and Malta time)
//   node test/v2-rolling-window.mjs verify    # after the eligibility time: resumable, appends results, never edits earlier evidence
//
// verify passes only if (1) the policy view reports nothing spent, (2) a passkey-only 4.5 XLM payment SUCCEEDS
// (it would be refused with #5114 if the old 4.5 XLM still counted: 4.5 + 4.5 > 5), and (3) a further 1 XLM is refused
// with #5114 (the new window is enforced). Before the eligibility time it changes nothing and exits 2.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { Address, nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { p256 } from '@noble/curves/nist.js';
import { POLICY_VERSIONS, TESTNET_CONTRACTS as C, V2_ASSETS, dualLimitParams, allowanceRuleArgs, getUnitAllowance, getAllowance, mldsa44Signer, hex, TxError } from '../src/index.js';
import { setup, deployAccount, softwarePasskey, XLM } from './lib/harness.mjs';

const SVC = 'hybrid-pq-signer-testnet-rolling-window', FILE = new URL('../../docs/v2-rolling-window-2026-12-18.json', import.meta.url).pathname;
const POLICY = POLICY_VERSIONS[2].address;
const kc = { get: (a) => { try { return execFileSync('security', ['find-generic-password', '-s', SVC, '-a', a, '-w'], { encoding: 'utf8' }).trim(); } catch { return null; } },
  set: (a, v) => execFileSync('security', ['-i'], { input: `add-generic-password -U -s ${SVC} -a ${a} -w ${v}\n` }) };
const malta = (iso) => new Date(iso).toLocaleString('en-GB', { timeZone: 'Europe/Malta', dateStyle: 'medium', timeStyle: 'short' });
const load = () => (existsSync(FILE) ? JSON.parse(readFileSync(FILE, 'utf8')) : null);
const save = (d) => writeFileSync(FILE, JSON.stringify(d, null, 1) + '\n');
const signers = () => {
  const pk = kc.get('passkey'), seed = kc.get('mldsa');
  if (!pk || !seed) throw new Error(`test keys not found in Keychain service ${SVC}: run prepare first`);
  return { passkey: softwarePasskey('passkey (software, Keychain test key)', Uint8Array.from(Buffer.from(pk, 'hex'))), mldsa: mldsa44Signer(seed, C.mldsaVerifier) };
};
const pay = (client, feePayer, account, signer, ruleId, units) => client.invokeAsAccount({ feePayer, account, contractId: C.xlm, fn: 'transfer', ruleIds: [ruleId], signers: [signer],
  args: [new Address(account).toScVal(), new Address(feePayer.publicKey()).toScVal(), nativeToScVal(units, { type: 'i128' })] });
const code = (e) => (e instanceof TxError ? e.codes : []).find((c) => c >= 3000);

const cmd = process.argv[2] ?? 'status';
if (cmd === 'prepare') {
  if (load()?.prepare) { console.log(`already prepared: ${load().prepare.account}; eligible after ${load().prepare.checkAfter} (${malta(load().prepare.checkAfter)} Malta)`); process.exit(0); }
  const secret = p256.utils.randomSecretKey(), seed = hex(crypto.getRandomValues(new Uint8Array(32)));
  kc.set('passkey', hex(secret)); kc.set('mldsa', seed);
  const { passkey, mldsa } = signers();
  const { client, feePayer } = await setup();
  const { account, deployHash } = await deployAccount(client, feePayer, [passkey, mldsa], 50n);
  const params = dualLimitParams({ oracle: C.reflector, token: C.xlm, asset: 'XLM', dailyLimitUsd: '5', dailyLimitUnits: '5', priceBandUsd: V2_ASSETS.XLM.band });
  const add = await client.invokeAsAccount({ feePayer, account, contractId: account, fn: 'add_context_rule', ruleIds: [0], signers: [passkey, mldsa], args: allowanceRuleArgs({ token: C.xlm, everydaySigner: passkey, policy: POLICY, params }) });
  const ruleId = Number(scValToNative(add.result).id);
  const spend = await pay(client, feePayer, account, passkey, ruleId, 45n * XLM / 10n);
  const u = await getUnitAllowance(client, POLICY, account, C.xlm);
  let refused = null; try { await pay(client, feePayer, account, passkey, ruleId, XLM); } catch (e) { refused = code(e); }
  const ts = Math.max(...u.spends.map((s) => s.timestamp));
  const d = { prepare: { date: new Date().toISOString(), network: 'testnet', signer: 'software P-256 passkey (Keychain test key), not a device', account, ruleId, policy: POLICY,
    limits: { usd: 5, xlmUnits: 5 }, deployHash, addRuleHash: add.hash, spendHash: spend.hash, spentUnits: u.spent, spendTimestamp: ts,
    withinWindowRefusal: refused, checkAfter: new Date((ts + 86_400 + 60) * 1000).toISOString() } };
  if (refused !== 5114) { console.log(`FAIL  1 XLM more within the window was ${refused ? `refused #${refused}` : 'accepted'}, expected #5114`); save(d); process.exit(1); }
  save(d);
  console.log(`PASS  prepared ${account}: 4.5/5 XLM spent (tx ${spend.hash}); 1 XLM more refused #5114 now.\n      eligible after ${d.prepare.checkAfter} = ${malta(d.prepare.checkAfter)} Malta time.`);
} else if (cmd === 'status') {
  const d = load(); if (!d?.prepare) { console.log('not prepared'); process.exit(1); }
  const left = Date.parse(d.prepare.checkAfter) - Date.now();
  console.log(`${d.prepare.account}: eligible after ${d.prepare.checkAfter} (${malta(d.prepare.checkAfter)} Malta) · ${left > 0 ? `${Math.ceil(left / 60_000)} min to go` : 'ELIGIBLE NOW'} · verification: ${d.verify?.result ?? 'not run'}`);
} else if (cmd === 'verify') {
  const d = load(); if (!d?.prepare) { console.log('not prepared'); process.exit(1); }
  if (d.verify?.result === 'PASS') { console.log(`already verified PASS at ${d.verify.date}`); process.exit(0); }
  if (Date.now() < Date.parse(d.prepare.checkAfter)) { console.log(`too early: nothing done. Run after ${d.prepare.checkAfter} (${malta(d.prepare.checkAfter)} Malta).`); process.exit(2); }
  const { passkey } = signers();
  const { client, feePayer } = await setup();
  const v = d.verify ?? { attempts: [] }; const a = { date: new Date().toISOString(), steps: [] }; v.attempts.push(a);
  const log = (label, pass, detail) => { a.steps.push({ label, pass, detail }); console.log(`${pass ? 'PASS' : 'FAIL'}  ${label}: ${detail}`); };
  const [usd, units] = await Promise.all([getAllowance(client, POLICY, d.prepare.account), getUnitAllowance(client, POLICY, d.prepare.account, C.xlm)]);
  log('view: spends older than 24 h no longer count', usd.spentUsd === 0 && units.spent === 0, `spent ${usd.spentUsd} USD, ${units.spent} XLM`);
  let r = null, c = null; try { r = await pay(client, feePayer, d.prepare.account, passkey, d.prepare.ruleId, 45n * XLM / 10n); } catch (e) { c = code(e) ?? String(e.message).slice(0, 120); }
  log('on-chain: 4.5 XLM passkey-only accepted again (impossible if the old 4.5 XLM still counted)', !!r, r ? `tx ${r.hash}` : `refused ${c}`);
  if (r) { let c2 = null; try { await pay(client, feePayer, d.prepare.account, passkey, d.prepare.ruleId, XLM); } catch (e) { c2 = code(e); } log('on-chain: the new window is enforced (1 XLM more refused #5114)', c2 === 5114, `${c2 ? '#' + c2 : 'accepted'}`); }
  a.result = a.steps.every((x) => x.pass) ? 'PASS' : 'FAIL'; v.result = a.result; v.date = a.date; d.verify = v; save(d);
  console.log(`\nrolling window: ${a.result}`); process.exit(a.result === 'PASS' ? 0 : 1);
} else { console.log('usage: prepare | status | verify'); process.exit(1); }

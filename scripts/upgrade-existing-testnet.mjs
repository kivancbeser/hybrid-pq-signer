// Upgrading an EXISTING passkey-only smart account in place, including failure paths
// (Stellar testnet, test XLM only). node upgrade-existing-testnet.mjs   [RECIPIENT=G...]
//
// before   : an OpenZeppelin stellar-accounts 0.8 account whose only rule is a passkey (as a passkey
//            wallet creates it). The passkey alone moves any amount.
// stage 1  : add_signer(0, ML-DSA-44), authorized by the existing passkey.
// pause    : upgrade interrupted after stage 1. Safe but degraded: nothing moves without ML-DSA.
// stage 2  : failed attempts first (invalid params, passkey-only auth), state must be unchanged; then
//            the USD-allowance rule with passkey + ML-DSA.
// after    : adaptive payments; the passkey alone can neither exceed the allowance nor remove ML-DSA.
// lockout  : a different ML-DSA key cannot stand in; rotating the ML-DSA key (old + new + passkey).
// Each phase re-scans the account on-chain (sdk/src/scanner.js) and checks the address and balance.
// Writes docs/upgrade-existing-<date>.json.
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { scValToNative, Keypair } from '@stellar/stellar-sdk';
import { deployer, softPasskey, mldsaKey, signerJson, signerScVal, invoke, view, server, xdr, Address, nativeToScVal } from './lib/hybrid.mjs';
import { scanAccount, passkeyAloneCan } from '../sdk/src/scanner.js';

const ROOT = new URL('..', import.meta.url).pathname;
const dep = JSON.parse(readFileSync(`${ROOT}deployments/testnet.json`, 'utf8'));
const XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const REFLECTOR = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63';
const P256 = 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6';
const XLM = 10_000_000n;
const cli = (...a) => execFileSync('stellar', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop();
const src = deployer();
const passkey = softPasskey('upgrade-passkey', P256);
const pq = mldsaKey('upgrade-mldsa', dep.mldsa_verifier);
const pqNew = mldsaKey('upgrade-mldsa-rotated', dep.mldsa_verifier);
const pqWrong = mldsaKey('upgrade-mldsa-wrong', dep.mldsa_verifier);
const RECIPIENT = process.env.RECIPIENT ?? Keypair.random().publicKey();
if (!process.env.RECIPIENT) await fetch(`https://friendbot.stellar.org?addr=${RECIPIENT}`);

const addr = (a) => new Address(a).toScVal();
const i128 = (n) => nativeToScVal(n, { type: 'i128' });
const u32 = (n) => xdr.ScVal.scvU32(n);
const results = [], scans = [];
let sent = 0n;
const code = (m) => { const s = String(m); const c = [...s.matchAll(/Error\(Contract, #(\d+)\)/g)].map((x) => +x[1]).find((x) => x >= 3000);
  return c ? `Error(Contract, #${c})` : /Error\(Auth, \w+\)/.test(s) ? s.match(/Error\(Auth, \w+\)/)[0] : s.slice(0, 100); };
async function step(phase, name, expect, fn, amount = 0n) {
  let r;
  try { const o = await fn(); r = { phase, name, expect, outcome: 'success', hash: o.hash }; sent += amount; }
  catch (e) { r = { phase, name, expect, outcome: 'rejected', error: code(e.message) }; }
  r.pass = expect === 'success' ? r.outcome === 'success' : r.error === expect;
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  [${phase}] ${name}: ${r.outcome}${r.error ? ' ' + r.error : ''}${r.hash ? ' tx ' + r.hash : ''}`);
  return r;
}

const FUNDED = 100n * XLM;
let account;
const native = async (fn, args = []) => scValToNative(await view(src, account, fn, args));
async function scan(phase, expectStatus) {
  const count = Number(await native('get_context_rules_count'));
  const rules = [];
  for (let id = 0, miss = 0; rules.length < count && miss < 32; id++) { try { rules.push(await native('get_context_rule', [u32(id)])); miss = 0; } catch { miss++; } }
  const s = scanAccount(rules, count, (await server.getLatestLedger()).sequence, account);
  const balance = BigInt(scValToNative(await view(src, XLM_SAC, 'balance', [addr(account)])));
  const entry = { phase, account, status: s.status, passkeyAlone: passkeyAloneCan(s, account), rules: count, balance_xlm: Number(balance) / 1e7,
    balance_consistent: balance === FUNDED - sent, expectStatus, pass: s.status === expectStatus && balance === FUNDED - sent };
  scans.push(entry);
  console.log(`${entry.pass ? 'PASS' : 'FAIL'}  [${phase}] scan of ${account}: ${s.status} (expected ${expectStatus}), ${count} rule(s), balance ${entry.balance_xlm} XLM ${entry.balance_consistent ? '= funded − sent' : 'MISMATCH'}`);
  return entry;
}

// ---------------------------------------------------------------- before: a passkey-only wallet
account = cli('contract', 'deploy', '--wasm-hash', '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c',
  '--source', 'pq-deployer', '--network', 'testnet', '--', '--signers', JSON.stringify([signerJson(passkey)]), '--policies', '{}');
console.log('existing passkey-only account:', account);
cli('contract', 'invoke', '--id', XLM_SAC, '--source', 'pq-deployer', '--network', 'testnet', '--', 'transfer', '--from', src.publicKey(), '--to', account, '--amount', String(FUNDED));
const as = (o) => invoke({ source: src, account, ...o });
const pay = (amount, signers, ruleIds) => as({ contractId: XLM_SAC, fn: 'transfer', args: [addr(account), addr(RECIPIENT), i128(amount)], signers, ruleIds });

await scan('before', 'unprotected');
await step('before', 'large payment 20 XLM with the passkey alone (no protection yet)', 'success', () => pay(20n * XLM, [passkey], [0]), 20n * XLM);

// ---------------------------------------------------------------- stage 1, then an interruption
await step('stage 1', 'add_signer(rule 0, ML-DSA-44) signed by the existing passkey', 'success', () =>
  as({ contractId: account, fn: 'add_signer', args: [u32(0), signerScVal(pq)], signers: [passkey], ruleIds: [0] }));
await scan('interrupted after stage 1', 'protected');
await step('interrupted', 'retrying stage 1 after a lost confirmation (passkey + ML-DSA) -> DuplicateSigner, nothing added twice', 'Error(Contract, #3007)', () =>
  as({ contractId: account, fn: 'add_signer', args: [u32(0), signerScVal(pq)], signers: [passkey, pq], ruleIds: [0] }));
await step('interrupted', 'small payment 1 XLM with the passkey alone -> needs ML-DSA until stage 2', 'Error(Contract, #3002)', () => pay(1n * XLM, [passkey], [0]));
await step('interrupted', 'payment 1 XLM with passkey + ML-DSA still works (no lockout)', 'success', () => pay(1n * XLM, [passkey, pq], [0]), 1n * XLM);

// ---------------------------------------------------------------- stage 2: failures first, then success
const params = (limit, maxAge = 900) => xdr.ScVal.scvMap([
  ['asset', xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])], ['daily_limit_usd', i128(limit)],
  ['max_price_age', nativeToScVal(maxAge, { type: 'u64' })], ['oracle', addr(REFLECTOR)], ['token', addr(XLM_SAC)], ['token_decimals', u32(7)],
].map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })));
const addRule = (p, signers) => as({ contractId: account, fn: 'add_context_rule', signers, ruleIds: [0], args: [
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), addr(XLM_SAC)]), xdr.ScVal.scvString('everyday'), xdr.ScVal.scvVoid(),
  xdr.ScVal.scvVec([signerScVal(passkey)]), xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(dep.usd_tier_policy), val: p })])] });
await step('stage 2 failed', 'allowance rule with invalid policy params (max_price_age 0) -> policy refuses install', 'Error(Contract, #5102)', () => addRule(params(2n * XLM, 0), [passkey, pq]));
await step('stage 2 failed', 'allowance rule signed by the passkey alone -> refused', 'Error(Contract, #3002)', () => addRule(params(2n * XLM), [passkey]));
await scan('after failed stage 2', 'protected');
await step('stage 2', 'add_context_rule "everyday" + USD policy with passkey + ML-DSA', 'success', () => addRule(params(2n * XLM), [passkey, pq]));
await scan('upgraded', 'protected');

// ---------------------------------------------------------------- after: adaptive payments
await step('after', 'small payment 5 XLM with the passkey alone (everyday rule)', 'success', () => pay(5n * XLM, [passkey], [1]), 5n * XLM);
await step('after', 'large payment 20 XLM with the passkey alone on rule 0 -> needs ML-DSA', 'Error(Contract, #3002)', () => pay(20n * XLM, [passkey], [0]));
await step('after', 'large payment 20 XLM with the passkey alone on the everyday rule -> over the USD allowance', 'Error(Contract, #5110)', () => pay(20n * XLM, [passkey], [1]));
await step('after', 'large payment 20 XLM with passkey + ML-DSA', 'success', () => pay(20n * XLM, [passkey, pq], [0]), 20n * XLM);
await step('after', 'remove the ML-DSA signer with the passkey alone -> refused', 'Error(Contract, #3002)', () =>
  as({ contractId: account, fn: 'remove_signer', args: [u32(0), u32(1)], signers: [passkey], ruleIds: [0] }));

// ---------------------------------------------------------------- lockout and key rotation
await step('lockout', 'a different ML-DSA key cannot stand in for the registered one', 'Error(Contract, #3002)', () => pay(20n * XLM, [passkey, pqWrong], [0]));
await step('rotation', 'add a new ML-DSA signer (passkey + current ML-DSA)', 'success', () =>
  as({ contractId: account, fn: 'add_signer', args: [u32(0), signerScVal(pqNew)], signers: [passkey, pq], ruleIds: [0] }));
const oldId = Number(await native('get_signer_id', [signerScVal(pq)]));
await step('rotation', 'remove the old ML-DSA signer (rule 0 now needs passkey + old + new)', 'success', () =>
  as({ contractId: account, fn: 'remove_signer', args: [u32(0), u32(oldId)], signers: [passkey, pq, pqNew], ruleIds: [0] }));
await step('rotation', 'old ML-DSA key no longer accepted', 'Error(Contract, #3002)', () => pay(2n * XLM, [passkey, pq], [0]));
await step('rotation', 'payment 2 XLM with passkey + rotated ML-DSA key', 'success', () => pay(2n * XLM, [passkey, pqNew], [0]), 2n * XLM);
await scan('after rotation', 'protected');

const date = new Date().toISOString().slice(0, 10);
const all = [...results, ...scans];
writeFileSync(`${ROOT}docs/upgrade-existing-${date}.json`, JSON.stringify({ date, network: 'testnet', signer: 'software P-256 passkey (scripts/lib/hybrid.mjs softPasskey)', account, recipient: RECIPIENT, funded_xlm: Number(FUNDED) / 1e7, results, scans }, null, 2) + '\n');
const failed = all.filter((r) => !r.pass).length;
console.log(`\naddress ${account} unchanged through every phase. ${all.length - failed}/${all.length} checks as expected`);
process.exit(failed ? 1 : 0);

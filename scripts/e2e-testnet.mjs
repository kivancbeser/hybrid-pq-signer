// End-to-end test on Stellar testnet. Not idempotent by design: each run deploys a fresh account. (test XLM only).
// Deploys (once) an OpenZeppelin stellar-accounts 0.8 smart account whose Default rule needs a
// passkey AND an ML-DSA-44 signature, adds a token-scoped "everyday" rule (passkey only) guarded by
// the USD tier policy, then runs allowed and attack scenarios. Writes deployments/testnet.json and
// docs/e2e-testnet-<date>.json with every transaction hash and rejection code.
//
// Run: cd scripts && node e2e-testnet.mjs        (needs stellar CLI identity "pq-deployer")
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { scValToNative, Keypair } from '@stellar/stellar-sdk';
import { server, deployer, softPasskey, mldsaKey, signerJson, signerScVal, invoke, view, authDigest, xdr, Address, nativeToScVal } from './lib/hybrid.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const DEP = `${ROOT}deployments/testnet.json`;
const XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const REFLECTOR_CEX_TESTNET = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63'; // developers.stellar.org/docs/data/oracles/oracle-providers
const P256_VERIFIER_TESTNET = 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6'; // Manatee spec §12: copy of OZ's WebAuthn verifier
const DAILY_LIMIT_USD = 2n * 10_000_000n; // 2 USD (7 decimals)
const XLM = 10_000_000n;

const ACCOUNT_WASM_HASH = createHash('sha256').update(readFileSync(new URL('../.vendor/oz-stellar-contracts/target/wasm32v1-none/release/multisig_account_example.wasm', import.meta.url))).digest(); // already uploaded
const cli = (...a) => execFileSync('stellar', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim().split('\n').pop();
const src = deployer();
const dep = existsSync(DEP) ? JSON.parse(readFileSync(DEP, 'utf8')) : { network: 'testnet' };
const save = () => { mkdirSync(`${ROOT}deployments`, { recursive: true }); writeFileSync(DEP, JSON.stringify(dep, null, 2) + '\n'); };

dep.mldsa_verifier ??= cli('contract', 'alias', 'show', 'pq-mldsa-verifier', '--network', 'testnet');
const passkey = softPasskey('e2e-passkey', P256_VERIFIER_TESTNET);
const pq = mldsaKey('e2e-mldsa', dep.mldsa_verifier);

// ----------------------------------------------------------------- setup (idempotent)
{
  dep.account = cli('contract', 'deploy', '--wasm', `${ROOT}.vendor/oz-stellar-contracts/target/wasm32v1-none/release/multisig_account_example.wasm`,
    '--source', 'pq-deployer', '--network', 'testnet', '--', '--signers', JSON.stringify([signerJson(passkey), signerJson(pq)]), '--policies', '{}');
  save();
  console.log('account deployed', dep.account);
}
if (!dep.usd_tier_policy) {
  dep.usd_tier_policy = cli('contract', 'deploy', '--wasm', `${ROOT}contracts/usd-tier-policy/target/wasm32v1-none/release/usd_tier_policy.wasm`,
    '--source', 'pq-deployer', '--network', 'testnet');
  save();
  console.log('policy deployed', dep.usd_tier_policy);
}
{
  cli('contract', 'invoke', '--id', XLM_SAC, '--source', 'pq-deployer', '--network', 'testnet', '--', 'transfer',
    '--from', src.publicKey(), '--to', dep.account, '--amount', String(200n * XLM));
  save();
}

// ----------------------------------------------------------------- helpers
const results = [];
const addr = (a) => new Address(a).toScVal();
const i128 = (n) => nativeToScVal(n, { type: 'i128' });
// Recipient: a separate "merchant" wallet created with Friendbot for this run (RECIPIENT=G... to override).
const RECIPIENT = process.env.RECIPIENT ?? await (async () => {
  const kp = Keypair.random();
  const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!r.ok) throw new Error('friendbot failed for the merchant wallet');
  return kp.publicKey(); // only the public key is kept; this wallet only receives
})();
console.log('merchant wallet (recipient):', RECIPIENT);
const transferArgs = (amount) => [addr(dep.account), addr(RECIPIENT), i128(amount)];
const code = (msg) => {
  const m = String(msg);
  const inner = [...m.matchAll(/Error\(Contract, #(\d+)\)/g)].map((x) => Number(x[1])).find((c) => c >= 3000);
  if (inner) return `Error(Contract, #${inner})`;
  return (m.match(/Error\((Contract|Auth|Crypto|Context|Value|Storage), #?\w+\)/) ?? [m.slice(0, 120)])[0];
};

async function scenario(name, expect, call) {
  let r;
  try {
    const out = await call();
    r = { name, expect, outcome: 'success', hash: out.hash, cpu: out.cost?.cpuInsns };
  } catch (e) {
    r = { name, expect, outcome: 'rejected', error: code(e.message), hash: e.hash };
  }
  r.pass = expect === 'any' ? true : expect === 'success' ? r.outcome === 'success'
    : r.outcome === 'rejected' && r.error === expect;
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${name}: ${r.outcome}${r.error ? ' ' + r.error : ''}${r.hash ? ' tx ' + r.hash : ''}`);
  return r;
}
const asAccount = (o) => invoke({ source: src, account: dep.account, ...o });
const pay = (amount, signers, ruleIds, extra = {}) =>
  asAccount({ contractId: XLM_SAC, fn: 'transfer', args: transferArgs(amount), signers, ruleIds, ...extra });

// ----------------------------------------------------------------- 0. digest cross-check
{
  const payload = new Uint8Array(32).fill(3);
  const pre = xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('account'), val: addr(dep.account) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('context_rule_ids'), val: xdr.ScVal.scvVec([xdr.ScVal.scvU32(0)]) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol('signature_payload'), val: xdr.ScVal.scvBytes(Buffer.from(payload)) }),
  ]);
  const onchain = Buffer.from(scValToNative(await view(src, dep.account, 'auth_digest', [pre]))).toString('hex');
  const local = Buffer.from(authDigest(dep.account, payload, [0])).toString('hex');
  const ok = onchain === local;
  results.push({ name: 'auth digest: JS == account.auth_digest()', expect: 'equal', outcome: ok ? 'equal' : `${local} != ${onchain}`, pass: ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  auth digest matches on-chain auth_digest()`);
}

// ----------------------------------------------------------------- 1. admin: add the everyday rule (needs both)
const rulesCount = Number(scValToNative(await view(src, dep.account, 'get_context_rules_count')));
if (rulesCount < 2) {
  const params = xdr.ScVal.scvMap([
    ['asset', xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])],
    ['daily_limit_usd', i128(DAILY_LIMIT_USD)],
    ['max_price_age', nativeToScVal(900, { type: 'u64' })],
    ['oracle', addr(REFLECTOR_CEX_TESTNET)],
    ['token', addr(XLM_SAC)],
    ['token_decimals', xdr.ScVal.scvU32(7)],
  ].map(([k, v]) => new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol(k), val: v })));
  const args = [
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), addr(XLM_SAC)]),
    xdr.ScVal.scvString('everyday'),
    xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVec([signerScVal(passkey)]),
    xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(dep.usd_tier_policy), val: params })]),
  ];
  await scenario('admin add_context_rule with passkey only (rule 0) is rejected', 'Error(Contract, #3002)', () =>
    asAccount({ contractId: dep.account, fn: 'add_context_rule', args, signers: [passkey], ruleIds: [0] }));
  const r = await scenario('admin add_context_rule "everyday" + USD policy with passkey + ML-DSA', 'success', () =>
    asAccount({ contractId: dep.account, fn: 'add_context_rule', args, signers: [passkey, pq], ruleIds: [0] }));
  dep.everyday_rule_tx = r.hash; save();
}
const EVERYDAY = 1;

// ----------------------------------------------------------------- 2. payments
const remaining = async () => Number(scValToNative(await view(src, dep.usd_tier_policy, 'remaining_usd', [addr(dep.account)]))) / 1e7;
console.log(`remaining passkey-only budget: ${await remaining()} USD (limit ${Number(DAILY_LIMIT_USD) / 1e7})`);

await scenario('small payment 5 XLM, passkey only (everyday rule)', 'success', () => pay(5n * XLM, [passkey], [EVERYDAY]));
await scenario('large payment 20 XLM, passkey only (everyday rule) -> daily USD limit', 'Error(Contract, #5110)', () => pay(20n * XLM, [passkey], [EVERYDAY]));
await scenario('large payment 20 XLM, passkey only on hybrid rule 0 -> missing ML-DSA', 'Error(Contract, #3002)', () => pay(20n * XLM, [passkey], [0]));
await scenario('large payment 20 XLM, ML-DSA only on hybrid rule 0 -> missing passkey', 'Error(Contract, #3002)', () => pay(20n * XLM, [pq], [0]));
await scenario('large payment 20 XLM, passkey + ML-DSA (hybrid rule 0)', 'success', () => pay(20n * XLM, [passkey, pq], [0]));

// splitting: keep sending 5 XLM with the passkey until the policy stops it
let n = 0;
for (; n < 10; n++) {
  const r = await scenario(`split payment #${n + 1}: 5 XLM passkey only`, 'any', () => pay(5n * XLM, [passkey], [EVERYDAY]));
  if (r.outcome !== 'success') { r.pass = r.error === 'Error(Contract, #5110)'; break; }
}
results.push({ name: 'splitting stops at the daily USD limit', expect: 'stopped by #5110', outcome: `stopped after ${n} more small payments`, pass: n < 10 && results.at(-1).pass });

// other bypass attempts with the passkey alone
const LEDGER = (await server.getLatestLedger()).sequence;
await scenario('approve() with passkey only (everyday rule) -> policy NotAllowed', 'Error(Contract, #5105)', () =>
  asAccount({ contractId: XLM_SAC, fn: 'approve', args: [addr(dep.account), addr(src.publicKey()), i128(1000n * XLM), xdr.ScVal.scvU32(LEDGER + 1000)], signers: [passkey], ruleIds: [EVERYDAY] }));
await scenario('remove_context_rule(1) with passkey only via everyday rule -> wrong context', 'Error(Contract, #3002)', () =>
  asAccount({ contractId: dep.account, fn: 'remove_context_rule', args: [xdr.ScVal.scvU32(EVERYDAY)], signers: [passkey], ruleIds: [EVERYDAY] }));
await scenario('upgrade() with passkey only on rule 0 -> rejected', 'Error(Contract, #3002)', () =>
  asAccount({ contractId: dep.account, fn: 'upgrade', args: [xdr.ScVal.scvBytes(ACCOUNT_WASM_HASH), addr(src.publicKey())], signers: [passkey], ruleIds: [0] }));
await scenario('execute(token.transfer) with passkey only via everyday rule -> wrong context', 'Error(Contract, #3002)', () =>
  asAccount({ contractId: dep.account, fn: 'execute', args: [addr(XLM_SAC), xdr.ScVal.scvSymbol('transfer'), xdr.ScVal.scvVec(transferArgs(1n * XLM))], signers: [passkey], ruleIds: [EVERYDAY] }));

// replay: reuse the exact signed authorization of a successful hybrid payment
{
  const first = await pay(1n * XLM, [passkey, pq], [0]);
  results.push({ name: 'hybrid payment 1 XLM (to replay)', expect: 'success', outcome: 'success', hash: first.hash, pass: true });
  console.log(`PASS  hybrid payment 1 XLM tx ${first.hash}`);
  await scenario('replay of the same signed auth entry -> nonce already used', 'Error(Auth, ExistingValue)', () =>
    pay(1n * XLM, [], [0], { presignedAuth: first.auth }));
}

console.log(`remaining passkey-only budget: ${await remaining()} USD`);

// ----------------------------------------------------------------- report
const date = new Date().toISOString().slice(0, 10);
const report = { date, network: 'testnet', recipient: RECIPIENT, contracts: { ...dep, xlm_sac: XLM_SAC, reflector: REFLECTOR_CEX_TESTNET, p256_verifier: P256_VERIFIER_TESTNET }, daily_limit_usd: Number(DAILY_LIMIT_USD) / 1e7, results };
writeFileSync(process.env.REPORT ?? `${ROOT}docs/e2e-testnet-${date}.json`, JSON.stringify(report, null, 2) + "\n"); // copy it to a descriptive name to keep it
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} scenarios as expected`);
process.exit(failed.length ? 1 : 0);

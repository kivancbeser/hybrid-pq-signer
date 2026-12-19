// EXPERIMENTAL v0.3.0: end-to-end AI-agent delegation on Stellar TESTNET (test XLM only).
//
// Opt-in write operations. Deploys (once, to NEW addresses recorded in deployments/testnet-v030-exp.json)
// agent-policy, fn-guard-policy and agent-verifier, then for every run a FRESH OpenZeppelin smart account
// (admin rule = passkey + ML-DSA), three agent rules and a passkey-only emergency rule, and runs the
// agent scenarios. Existing v0.1/v0.2 contracts and accounts are never touched.
//
// Stand-ins, stated plainly: the passkey is a software P-256 key producing real WebAuthn assertions
// (not Touch ID); the ML-DSA key is real ML-DSA-44; agent keys are ephemeral ed25519 keys held only in
// this process. Keys: owner keys in the macOS Keychain (scripts/lib/hybrid.mjs), agent keys in memory.
//
// Evidence kinds in the report: "confirmed" (transaction on the ledger, hash), "rejected-simulation"
// (refused by a signed simulation against current ledger state; nothing submitted), "failed-on-chain"
// (submitted and failed; hash). Run:  cd scripts && E2E_TESTNET_WRITE=1 node e2e-agent-testnet.mjs
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { scValToNative, Keypair, TransactionBuilder } from '@stellar/stellar-sdk';
import { ed25519 } from '@noble/curves/ed25519.js';
import { server, deployer, softPasskey, mldsaKey, signerJson, invoke, view, xdr, Address, nativeToScVal, NET } from './lib/hybrid.mjs';
import { agentParams, agentSignature, boundAgentKeyData, planEmergencyRule, planEmergencyCall, planResumeAgents, agentUsdValue, AGENT_ERRORS } from '../sdk/src/index.js';

if (process.env.E2E_TESTNET_WRITE !== '1') { console.error('Refusing: testnet write operations are opt-in (E2E_TESTNET_WRITE=1).'); process.exit(2); }

const ROOT = new URL('..', import.meta.url).pathname;
const DEP = `${ROOT}deployments/testnet-v030-exp.json`;
const XLM_SAC = 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC';
const USDC_SAC = 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA';
const REFLECTOR = 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63';
const P256_VERIFIER = 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6';
const MLDSA_VERIFIER = 'CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF';
const ACCOUNT_WASM = `${ROOT}.vendor/oz-stellar-contracts/target/wasm32v1-none/release/multisig_account_example.wasm`;
const X = 10_000_000n;
const t0 = Date.now();

// ------------------------------------------------------------------ CLI with captured tx hash
function cli(...a) {
  const r = spawnSync('stellar', a, { encoding: 'utf8' });
  if (r.status !== 0) throw new Error(`stellar ${a.slice(0, 3).join(' ')}: ${r.stderr.slice(-400)}`);
  const hashes = [...r.stderr.matchAll(/\b([0-9a-f]{64})\b/g)].map((m) => m[1]);
  return { out: r.stdout.trim().split('\n').pop(), hashes };
}
const sha = (f) => spawnSync('shasum', ['-a', '256', f], { encoding: 'utf8' }).stdout.split(' ')[0];
const dep = existsSync(DEP) ? JSON.parse(readFileSync(DEP, 'utf8')) : { network: 'testnet', passphrase: NET.passphrase, note: 'EXPERIMENTAL v0.3.0 contracts on NEW addresses. Existing v0.1/v0.2 deployments unchanged.' };
const save = () => writeFileSync(DEP, JSON.stringify(dep, null, 2) + '\n');

function deployOnce(key, crate, ctorArgs = []) {
  if (dep[key]?.address) return dep[key].address;
  const wasm = `${ROOT}contracts/${crate}/target/wasm32v1-none/release/${crate.replaceAll('-', '_')}.wasm`;
  const up = cli('contract', 'upload', '--wasm', wasm, '--source', 'pq-deployer', '--network', 'testnet');
  const d = cli('contract', 'deploy', '--wasm-hash', up.out, '--source', 'pq-deployer', '--network', 'testnet', ...(ctorArgs.length ? ['--', ...ctorArgs] : []));
  dep[key] = { address: d.out, wasmHash: up.out, wasmSha256: sha(wasm), wasmBytes: readFileSync(wasm).length, uploadTx: up.hashes.at(-1) ?? null, deployTx: d.hashes.at(-1) ?? null,
    source: `contracts/${crate} (0.3.0-exp), built with: stellar contract build (stellar-cli 30.0.1, soroban-sdk 28.0.0, stellar-accounts 0.8.0)`, date: new Date().toISOString() };
  save();
  console.log(`deployed ${crate}: ${d.out}`);
  return d.out;
}

const src = deployer();
const AGENT_BRAKE = deployOnce('agentBrake', 'agent-brake');
const AGENT_POLICY = deployOnce('agentPolicy', 'agent-policy', ['--brake', AGENT_BRAKE]); // v7
const FN_GUARD = deployOnce('fnGuardPolicy', 'fn-guard-policy'); // kept only as a contract address that is not a trustline token (test-asset recipient)
const AGENT_VERIFIER = AGENT_POLICY; // v4+: agent-policy is also the agent-key verifier (review N1)
const net = await server.getNetwork();
const ver = await (server.getVersionInfo?.() ?? Promise.resolve({})).catch(() => ({}));
dep.networkInfo = { passphrase: net.passphrase, protocolVersion: net.protocolVersion, rpcVersion: ver.version ?? null };
save();

// ------------------------------------------------------------------ fresh disposable actors
const friend = async (kp) => { const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`); if (!r.ok) throw new Error('friendbot'); return kp.publicKey(); };
const kpSource = (kp) => ({ publicKey: () => kp.publicKey(), sign: (tx) => { tx.sign(kp); return tx; } });
const merchantKp = Keypair.random(), strangerKp = Keypair.random(), payerB = Keypair.random(), payerC = Keypair.random();
const [SHOP, STRANGER] = await Promise.all([friend(merchantKp), friend(strangerKp), friend(payerB), friend(payerC)]);
console.log('merchant', SHOP, '| stranger', STRANGER);

// Disposable test asset: issuer key in memory only; its SAC is deployed for this run and the account receives 5 units.
const issuerKp = Keypair.random();
await friend(issuerKp);
const TEST_CODE = 'AGT' + Math.floor(Math.random() * 1e5);
const TEST_TOKEN = cli('contract', 'asset', 'deploy', '--asset', `${TEST_CODE}:${issuerKp.publicKey()}`, '--source', 'pq-deployer', '--network', 'testnet').out;
const passkey = softPasskey('agent-e2e-passkey', P256_VERIFIER); // software WebAuthn, NOT Touch ID
const pq = mldsaKey('agent-e2e-mldsa', MLDSA_VERIFIER);
const deployed = cli('contract', 'deploy', '--wasm', ACCOUNT_WASM, '--source', 'pq-deployer', '--network', 'testnet', '--',
  '--signers', JSON.stringify([signerJson(passkey), signerJson(pq)]), '--policies', '{}');
const ACCOUNT = deployed.out;
const fund = cli('contract', 'invoke', '--id', XLM_SAC, '--source', 'pq-deployer', '--network', 'testnet', '--', 'transfer', '--from', src.publicKey(), '--to', ACCOUNT, '--amount', String(60n * X));
console.log('smart account', ACCOUNT);
{ // issuer mints 5 units of the test asset to the smart account (the issuer is the SAC admin)
  const { Operation } = await import('@stellar/stellar-sdk');
  const acct = await server.getAccount(issuerKp.publicKey());
  let tx = new TransactionBuilder(acct, { fee: '1000000', networkPassphrase: NET.passphrase })
    .addOperation(Operation.invokeContractFunction({ contract: TEST_TOKEN, function: 'mint', args: [new Address(ACCOUNT).toScVal(), nativeToScVal(5n * X, { type: 'i128' })] })).setTimeout(60).build();
  tx = await server.prepareTransaction(tx); tx.sign(issuerKp);
  const s = await server.sendTransaction(tx);
  for (let i = 0; i < 30; i++) { const g = await server.getTransaction(s.hash); if (g.status === 'SUCCESS') break; if (g.status === 'FAILED') throw new Error('mint failed'); await new Promise((r) => setTimeout(r, 1000)); }
  console.log('test asset', TEST_CODE, TEST_TOKEN, 'minted, tx', s.hash);
  var MINT_TX = s.hash;
}

// ------------------------------------------------------------------ helpers
const results = [];
const addr = (a) => new Address(a).toScVal();
const i128 = (n) => nativeToScVal(n, { type: 'i128' });
const u32 = (n) => xdr.ScVal.scvU32(n);
const codes = (msg) => [...String(msg).matchAll(/Error\((Contract|Auth|Crypto|Context|Value|Storage), #?(\w+)\)/g)].map((m) => `${m[1]}#${m[2]}`);
const name = (c) => { const n = Number(String(c).split('#')[1]); return AGENT_ERRORS[n] ? `${c} ${AGENT_ERRORS[n]}` : c; };

async function scenario(label, expect, call, meta = {}) {
  const r = { name: label, expected: expect, ...meta };
  try {
    const out = await call();
    Object.assign(r, { outcome: 'success', evidence: 'confirmed', hash: out.hash, cpuInsns: out.cost?.cpuInsns, minResourceFee: out.cost?.minResourceFee });
  } catch (e) {
    const cs = codes(e.message);
    Object.assign(r, { outcome: 'rejected', evidence: e.hash ? 'failed-on-chain' : 'rejected-simulation', hash: e.hash, errors: cs.map(name), raw: String(e.message).slice(0, 240) });
  }
  r.pass = expect === 'any' ? true : expect === 'success' ? r.outcome === 'success'
    : r.outcome === 'rejected' && (expect === 'rejected' || (r.errors ?? []).some((x) => x.includes(expect)));
  results.push(r);
  console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${label}: ${r.outcome}${r.errors?.length ? ' ' + r.errors.join(',') : ''}${r.hash ? ' tx ' + r.hash : ''} [${r.evidence}]`);
  return r;
}
const asAccount = (o) => invoke({ source: src, account: ACCOUNT, ...o });
const payAs = (signers, ruleIds, to, amount, token = XLM_SAC, source = src) =>
  invoke({ source, account: ACCOUNT, contractId: token, fn: 'transfer', args: [addr(ACCOUNT), addr(to), i128(amount)], signers, ruleIds });
// The next OZ rule id, from a simulation of add_context_rule (never the rule count: ids are not reused).
const nextRuleId = async () => Number(scValToNative(await view(src, ACCOUNT, 'add_context_rule', [
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('id-probe'), xdr.ScVal.scvVoid(),
  xdr.ScVal.scvVec([xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Delegated'), addr(src.publicKey())])]), xdr.ScVal.scvMap([])])).id);

/** Agent credential: its own ed25519 key behind the policy-bound verifier. Never an owner key. */
function newAgent(ruleId) {
  const sk = ed25519.utils.randomSecretKey();
  const publicKey = ed25519.getPublicKey(sk);
  // Raw v6 signer: signs for whatever rule ids the transaction uses, so the CHAIN (not the SDK) must refuse misuse.
  return { kind: 'agent', ruleId, verifier: AGENT_VERIFIER, keyData: boundAgentKeyData({ publicKey, ruleId, account: ACCOUNT }),
    sign: (digest, ctx) => agentSignature(ed25519.sign(digest, sk), new Uint8Array(ctx.signaturePayload), ctx.ruleIds) };
}

// ------------------------------------------------------------------ limits from the live oracle price
const priceRaw = BigInt(scValToNative(await view(src, REFLECTOR, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol('XLM')])])).price);
const usd = (xlm) => { const v = agentUsdValue(BigInt(Math.round(xlm * 1e7)), 7, priceRaw, 14); return `${v / X}.${(v % X).toString().padStart(7, '0')}`; };
const ledgerNow = async () => { const l = await server.getLatestLedger(); return l.sequence; };
const now = Math.floor(Date.now() / 1000);
const limits = { maxPerTxUnits: 3, dailyUnits: 100, maxPerTxUsd: usd(3.5), dailyLimitUsd: usd(5), poolLimitUsd: usd(7.5) };
console.log(`XLM price ${Number(priceRaw) / 1e14} USD; limits`, limits);
const config = (expiresAt) => ({
  oracle: REFLECTOR, maxPriceAge: 900,
  tokens: [{ token: XLM_SAC, asset: 'XLM', symbol: 'XLM', decimals: 7, maxPerTxUnits: limits.maxPerTxUnits, dailyUnits: limits.dailyUnits, priceBandUsd: ['0.01', '10'] }],
  recipients: [SHOP], maxPerTxUsd: limits.maxPerTxUsd, dailyLimitUsd: limits.dailyLimitUsd, poolLimitUsd: limits.poolLimitUsd, expiresAt,
});
// The SDK may resolve its own copy of stellar-sdk: move ScVals across as XDR.
const re = (v) => xdr.ScVal.fromXDR(v.toXDR());
const signerScV = (s) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('External'), addr(s.verifier), xdr.ScVal.scvBytes(Buffer.from(s.keyData))]);
const addAgentArgs = (agent, cfg, validUntil, label) => [
  xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString(label), u32(validUntil) /* Option<u32> = the value itself */,
  xdr.ScVal.scvVec([signerScV(agent)]), xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(AGENT_POLICY), val: re(agentParams(cfg)) })]),
];

// ------------------------------------------------------------------ 1. owner sets up agents (hybrid)
const ADMIN = 0;
const seq = await ledgerNow();
{
  const id = await nextRuleId();
  const wrong = newAgent(id + 1);
  await scenario('owner adds an agent whose key is bound to another rule id -> UnboundSigner', '5225', () =>
    asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: addAgentArgs(wrong, config(now + 86_400), seq + 17_280, 'agent-bad'), signers: [passkey, pq], ruleIds: [ADMIN] }));
}
const A = newAgent(await nextRuleId());
await scenario('owner adds agent A with passkey only -> refused (admin needs ML-DSA too)', 'rejected', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: addAgentArgs(A, config(now + 86_400), seq + 17_280, 'agent-a'), signers: [passkey], ruleIds: [ADMIN] }));
await scenario('owner adds agent A (Default rule, agent-policy, bound verifier) with passkey + ML-DSA', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: addAgentArgs(A, config(now + 86_400), seq + 17_280, 'agent-a'), signers: [passkey, pq], ruleIds: [ADMIN] }));
const B = newAgent(await nextRuleId());
await scenario('owner adds agent B (same shared pool)', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: addAgentArgs(B, config(now + 86_400), seq + 17_280, 'agent-b'), signers: [passkey, pq], ruleIds: [ADMIN] }));
const C = newAgent(await nextRuleId());
const cExpires = Math.floor(Date.now() / 1000) + 240;
await scenario('owner adds agent C with a 4-minute delegation lifetime', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: addAgentArgs(C, config(cExpires), seq + 17_280, 'agent-c'), signers: [passkey, pq], ruleIds: [ADMIN] }));
const EMERGENCY = await nextRuleId();
const em = planEmergencyRule({ agentBrake: AGENT_BRAKE, passkeySigner: passkey });
await scenario('owner adds the passkey-only emergency rule (CallContract(agent-brake), no policy)', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: em.steps[0].args.map(re), signers: [passkey, pq], ruleIds: [ADMIN] }));

// ------------------------------------------------------------------ 2. agent payments
await scenario('A pays 1 XLM to the allowed merchant', 'success', () => payAs([A], [A.ruleId], SHOP, 1n * X));
await scenario('A pays 4 XLM (per-payment unit cap 3)', '5224', () => payAs([A], [A.ruleId], SHOP, 4n * X));
await scenario('A pays 1 XLM to an unlisted recipient', '5212', () => payAs([A], [A.ruleId], STRANGER, 1n * X));
// A token the agent is not allowed to use: a disposable test asset (issuer created for this run, standard
// Stellar Asset Contract), minted to the smart account so the transfer reaches the authorization check.
// Recipient = a contract address (no trustline needed), so the transfer reaches the authorization check;
// the policy refuses the token before it looks at the recipient.
await scenario('A pays 1 unit of a non-allowed token (disposable test asset)', '5211', () => payAs([A], [A.ruleId], FN_GUARD, 1n * X, TEST_TOKEN));
const L = await ledgerNow();
await scenario('A approves a spender (only plain transfers allowed)', '5205', () =>
  asAccount({ contractId: XLM_SAC, fn: 'approve', args: [addr(ACCOUNT), addr(STRANGER), i128(100n * X), u32(L + 1000)], signers: [A], ruleIds: [A.ruleId] }));
await scenario('A tries an admin change (add its key to the admin rule)', 'rejected', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_signer', args: [u32(ADMIN), signerScV(A)], signers: [A], ruleIds: [A.ruleId] }));
await scenario('A tries to use the admin rule id', 'rejected', () => payAs([A], [ADMIN], SHOP, 1n * X));
// v6 (review v0.3 #1): an admin MISTAKE copies A's key onto a new rule without agent-policy. The key must not verify there.
const COPY = await nextRuleId();
await scenario('admin mistake: A\'s key copied onto a new policy-less rule (passkey + ML-DSA)', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_context_rule', args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('copied-agent-key'), u32(seq + 17_280),
    xdr.ScVal.scvVec([signerScV(A)]), xdr.ScVal.scvMap([])], signers: [passkey, pq], ruleIds: [ADMIN] }));
await scenario('A uses the copied rule to pay an unlisted recipient -> WrongRule (v6)', '5228', () => payAs([A], [COPY], STRANGER, 1n * X));
await scenario('A uses the copied rule for an admin change -> WrongRule (v6)', '5228', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_signer', args: [u32(ADMIN), signerScV(A)], signers: [A], ruleIds: [COPY] }));
await scenario('owner removes the copied rule (passkey + ML-DSA)', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'remove_context_rule', args: [u32(COPY)], signers: [passkey, pq], ruleIds: [ADMIN] }));
const paid3 = await scenario('A pays 3 XLM (A total 4 of 5 XLM-worth)', 'success', () => payAs([A], [A.ruleId], SHOP, 3n * X));
await scenario('A pays 2 XLM (A daily USD limit: 6 > 5)', '5214', () => payAs([A], [A.ruleId], SHOP, 2n * X));
await scenario('human escalation: owner pays 2 XLM with passkey + ML-DSA (exact call signed)', 'success', () => payAs([passkey, pq], [ADMIN], SHOP, 2n * X));

// replay: resubmit the exact signed auth of A's 3 XLM payment
{
  const first = await invoke({ source: src, account: ACCOUNT, contractId: XLM_SAC, fn: 'transfer', args: [addr(ACCOUNT), addr(SHOP), i128(1n)], signers: [A], ruleIds: [A.ruleId] });
  results.push({ name: 'A pays 1 stroop (to replay)', expected: 'success', outcome: 'success', evidence: 'confirmed', hash: first.hash, pass: true });
  await scenario('replay of A\'s signed authorization', 'rejected', () =>
    invoke({ source: src, account: ACCOUNT, contractId: XLM_SAC, fn: 'transfer', args: [addr(ACCOUNT), addr(SHOP), i128(1n)], signers: [], ruleIds: [A.ruleId], presignedAuth: first.auth }));
}

// concurrent agents against the shared pool (4 used of 7.5): B and C each 3 XLM at the same time
{
  const [rb, rc] = await Promise.all([
    scenario('concurrent: B pays 3 XLM', 'any', () => payAs([B], [B.ruleId], SHOP, 3n * X, XLM_SAC, kpSource(payerB))),
    scenario('concurrent: C pays 3 XLM', 'any', () => payAs([C], [C.ruleId], SHOP, 3n * X, XLM_SAC, kpSource(payerC))),
  ]);
  const ok = [rb, rc].filter((r) => r.outcome === 'success').length;
  const poolRefused = [rb, rc].some((r) => (r.errors ?? []).some((x) => x.includes('5216')) || r.evidence === 'failed-on-chain');
  results.push({ name: 'shared pool holds under concurrency: at most one of the two succeeds', expected: '1 success + 1 pool refusal', outcome: `${ok} success`, evidence: 'derived', pass: ok === 1 && poolRefused });
  rb.pass = rc.pass = true;
  console.log(`${ok === 1 && poolRefused ? 'PASS' : 'FAIL'}  shared pool under concurrency: ${ok} success`);
}

// ------------------------------------------------------------------ 3. emergency controls (F10)
const sus = planEmergencyCall({ agentBrake: AGENT_BRAKE, agentPolicy: AGENT_POLICY, account: ACCOUNT, emergencyRuleId: EMERGENCY, action: 'suspend' });
await scenario('emergency: passkey ALONE suspends all agents', 'success', () => asAccount({ contractId: sus.contractId, fn: sus.fn, args: sus.args.map(re), signers: [passkey], ruleIds: sus.ruleIds }));
await scenario('A pays 0.1 XLM while suspended', '5222', () => payAs([A], [A.ruleId], SHOP, X / 10n));
await scenario('emergency rule: passkey alone tries agent-policy.resume (rule only covers agent-brake)', 'rejected', () =>
  asAccount({ contractId: AGENT_POLICY, fn: 'resume', args: [addr(ACCOUNT)], signers: [passkey], ruleIds: [EMERGENCY] }));
await scenario('emergency rule: passkey alone tries agent-policy.set_pool_limit', 'rejected', () =>
  asAccount({ contractId: AGENT_POLICY, fn: 'set_pool_limit', args: [addr(ACCOUNT), i128(1000n * X)], signers: [passkey], ruleIds: [EMERGENCY] }));
await scenario('emergency rule: passkey alone tries a token transfer', 'rejected', () => payAs([passkey], [EMERGENCY], SHOP, 1n * X));
await scenario('emergency rule: passkey alone tries add_signer', 'rejected', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_signer', args: [u32(ADMIN), signerScV(passkey)], signers: [passkey], ruleIds: [EMERGENCY] }));
await scenario('emergency rule with passkey + ML-DSA (extra signer) is refused by OZ', 'rejected', () =>
  asAccount({ contractId: sus.contractId, fn: sus.fn, args: sus.args.map(re), signers: [passkey, pq], ruleIds: sus.ruleIds }));
const res = planResumeAgents({ agentPolicy: AGENT_POLICY, account: ACCOUNT, adminRuleId: ADMIN });
await scenario('owner resumes agents with passkey + ML-DSA', 'success', () => asAccount({ contractId: res.contractId, fn: res.fn, args: res.args.map(re), signers: [passkey, pq], ruleIds: res.ruleIds }));
await scenario('A pays 0.2 XLM after resume (pool nearly used by the concurrent payment)', 'success', () => payAs([A], [A.ruleId], SHOP, X / 5n));
const rev = planEmergencyCall({ agentBrake: AGENT_BRAKE, agentPolicy: AGENT_POLICY, account: ACCOUNT, emergencyRuleId: EMERGENCY, action: 'revoke', agentRuleId: B.ruleId });
await scenario('emergency: passkey alone revokes agent B', 'success', () => asAccount({ contractId: rev.contractId, fn: rev.fn, args: rev.args.map(re), signers: [passkey], ruleIds: rev.ruleIds }));
await scenario('revoked B pays 0.1 XLM (its key no longer verifies)', 'rejected', () => payAs([B], [B.ruleId], SHOP, X / 10n));

// ------------------------------------------------------------------ 4. expiry and F2 (policy detached)
{
  const wait = cExpires + 15 - Math.floor(Date.now() / 1000);
  if (wait > 0) { console.log(`waiting ${wait}s for agent C to expire…`); await new Promise((r) => setTimeout(r, wait * 1000)); }
}
await scenario('expired C pays 0.1 XLM', '5220', () => payAs([C], [C.ruleId], SHOP, X / 10n));
const ruleC = scValToNative(await view(src, ACCOUNT, 'get_context_rule', [u32(C.ruleId)]));
const policyIdC = Number(ruleC.policy_ids?.[0] ?? ruleC.policyIds?.[0]);
await scenario('owner DETACHES agent-policy from C\'s rule (the F2 mistake), passkey + ML-DSA', 'success', () =>
  asAccount({ contractId: ACCOUNT, fn: 'remove_policy', args: [u32(C.ruleId), u32(policyIdC)], signers: [passkey, pq], ruleIds: [ADMIN] }));
await scenario('F2: C (now a policy-less Default rule) tries add_signer -> key no longer verifies', 'rejected', () =>
  asAccount({ contractId: ACCOUNT, fn: 'add_signer', args: [u32(ADMIN), signerScV(C)], signers: [C], ruleIds: [C.ruleId] }));
await scenario('F2: C tries to move 10 XLM -> key no longer verifies', 'rejected', () => payAs([C], [C.ruleId], SHOP, 10n * X));

// ------------------------------------------------------------------ report
const status = scValToNative(await view(src, AGENT_POLICY, 'status', [addr(ACCOUNT), u32(A.ruleId)]));
const balShop = scValToNative(await view(src, XLM_SAC, 'balance', [addr(SHOP)]));
const date = new Date().toISOString();
const report = {
  date, network: 'testnet', protocolVersion: net.protocolVersion, durationSeconds: Math.round((Date.now() - t0) / 1000),
  stand_ins: 'passkey = software P-256 WebAuthn assertions (not Touch ID); ML-DSA-44 real; agent keys ephemeral ed25519 bound to (account, rule), verified by agent-policy v7 (signature bound to the key\'s own rule)',
  contracts: { agentPolicy: AGENT_POLICY, agentKeyVerifier: AGENT_VERIFIER, agentBrake: AGENT_BRAKE, reflector: REFLECTOR, xlm: XLM_SAC, p256Verifier: P256_VERIFIER, mldsaVerifier: MLDSA_VERIFIER },
  testAsset: { code: TEST_CODE, sac: TEST_TOKEN, mintTx: MINT_TX }, account: ACCOUNT, accountDeployTx: deployed.hashes.at(-1) ?? null, fundingTx: fund.hashes.at(-1) ?? null, merchant: SHOP, stranger: STRANGER,
  rules: { admin: ADMIN, agentA: A.ruleId, agentB: B.ruleId, agentC: C.ruleId, emergency: EMERGENCY },
  oraclePriceXlmUsd: Number(priceRaw) / 1e14, limits,
  agentAStatusAtEnd: JSON.parse(JSON.stringify(status, (_, v) => (typeof v === 'bigint' ? v.toString() : v))),
  merchantBalanceStroops: String(balShop), results,
};
const out = `${ROOT}docs/v030/e2e-agent-testnet-${date.slice(0, 19).replaceAll(':', '')}.json`;
writeFileSync(out, JSON.stringify(report, null, 2) + '\n');
dep.lastE2E = { report: out.replace(ROOT, ''), date, account: ACCOUNT };
save();
const failed = results.filter((r) => !r.pass);
console.log(`\n${results.length - failed.length}/${results.length} as expected · report ${out.replace(ROOT, '')}`);
process.exit(failed.length ? 1 : 0);

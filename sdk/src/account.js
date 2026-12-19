// Account inspection, upgrade planning (add → test → protect → tighten), policy install and allowance.
import { xdr, Address, nativeToScVal } from '@stellar/stellar-sdk';
import { addr, u32, struct, signerScVal, hex, concat } from './core.js';
import { scanAccount, passkeyAloneCan, isAdminScope } from './scanner.js';

/** Account Wasm hashes this project has tested against (OZ stellar-accounts 0.8.0 multisig example). */
export const TESTED_ACCOUNT_WASM = {
  '223a4d56afb6c75f251e559d973e6f0b7893b300d3a67337714c4ee06cf71c2c': 'OpenZeppelin stellar-contracts v0.8.0 multisig-account-example',
};

/** Testnet deployments used by this project. */
export const TESTNET_CONTRACTS = {
  mldsaVerifier: 'CBHSPKS2ILUUEDKWUQS3ZB2IGNIL774TY374SX7IMI7C2SUMZFJH6ZZF',
  webauthnVerifier: 'CCEZKI36QYEIMICPD25KOMEEUSSBAKKGOWBMIFPJR5T7N2SEMKJWVSP6',
  usdTierPolicy: 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU',
  reflector: 'CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63',
  xlm: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC',
};

async function wasmHash(client, contractId) {
  try {
    const e = await client.server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), 'persistent');
    const exe = e.val.contractData().val().instance().executable();
    return exe.switch().name === 'contractExecutableWasm' ? hex(exe.wasmHash()) : 'stellar-asset-contract';
  } catch { return null; }
}

/**
 * Reads every authorization rule of a smart account and scans it. Never throws for unsupported accounts;
 * returns { supported: false, reason } instead.
 * compatibility: 'tested' (known OZ 0.8.0 Wasm) | 'interface-match' (answers the OZ interface, untested) | 'unsupported'
 */
const STRKEY = /^[CG][A-Z2-7]{55}$/;
const isBytes = (b) => b instanceof Uint8Array;
/** Security hotfix (2026-12-19): the native (scValToNative) shape of an OZ ContextRule; anything else is refused. */
export function validRuleShape(r) {
  if (!r || typeof r !== 'object' || !Number.isInteger(r.id) || r.id < 0 || typeof r.name !== 'string' || r.name.length > 256) return false;
  const ct = r.context_type;
  if (!Array.isArray(ct) || !['Default', 'CallContract', 'CreateContract', 'CreateContractExternalRef'].includes(ct[0])) return false;
  if (ct[0] === 'Default' ? ct.length !== 1 : ct[0] === 'CallContract' ? !(ct.length === 2 && STRKEY.test(ct[1])) : !(ct.length === 2 && (isBytes(ct[1]) || STRKEY.test(ct[1])))) return false;
  if (!(r.valid_until == null || (Number.isInteger(r.valid_until) && r.valid_until >= 0))) return false;
  if (!Array.isArray(r.signers) || !r.signers.every((g) => Array.isArray(g) && ((g[0] === 'External' && g.length === 3 && STRKEY.test(g[1]) && isBytes(g[2])) || (g[0] === 'Delegated' && g.length === 2 && STRKEY.test(g[1]))))) return false;
  if (!Array.isArray(r.policies) || !r.policies.every((p) => typeof p === 'string' && STRKEY.test(p))) return false;
  return true;
}

export async function inspectAccount(client, account, { token } = {}) {
  if (/^G[A-Z2-7]{55}$/.test(account)) return { account, supported: false, compatibility: 'unsupported', reason: 'Classic Stellar account (G…): cannot run contract policies. A wallet would first need to move funds to a smart account (C…).' };
  if (!/^C[A-Z2-7]{55}$/.test(account)) return { account, supported: false, compatibility: 'unsupported', reason: 'Not a Stellar contract address.' };
  let count;
  try { count = Number(await client.view(account, 'get_context_rules_count')); }
  catch { return { account, supported: false, compatibility: 'unsupported', reason: 'Does not expose the OpenZeppelin stellar-accounts interface (get_context_rules_count); its authorization rules cannot be read.' }; }
  if (!Number.isInteger(count) || count < 0 || count > 512) return { account, supported: false, compatibility: 'unsupported', reason: 'The contract returned an invalid rule count; its authorization rules cannot be assessed.' };
  const rules = [];
  for (let id = 0, miss = 0; rules.length < count && miss < 32 && id < 512; id++) {
    try { rules.push(await client.view(account, 'get_context_rule', [u32(id)])); miss = 0; } catch { miss++; }
  }
  // Security hotfix: rule data comes from an arbitrary contract; refuse anything that is not the OZ shape.
  if (rules.some((r) => !validRuleShape(r))) return { account, supported: false, compatibility: 'unsupported', reason: 'The contract returned authorization rules that do not have the OpenZeppelin stellar-accounts shape; they cannot be assessed.' };
  const { sequence } = await client.server.getLatestLedger();
  const scan = scanAccount(rules, count, sequence, account);
  const h = await wasmHash(client, account);
  const out = { account, supported: true, compatibility: TESTED_ACCOUNT_WASM[h] ? 'tested' : 'interface-match', wasmHash: h, ledger: sequence,
    count, rules, scan, passkeyAloneCan: passkeyAloneCan(scan, account) };
  if (token) out.balance = BigInt(await client.view(token, 'balance', [addr(account)]));
  return out;
}

// ------------------------------------------------------------------ policy

/** USD tier policy install params (daily limit in USD, 7 decimals on-chain). asset: Reflector symbol ('XLM') or { stellar: 'C…' }. */
export function usdPolicyParams({ oracle, token, asset = 'XLM', tokenDecimals = 7, dailyLimitUsd, maxPriceAge = 900 }) {
  const a = typeof asset === 'string' ? xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(asset)])
    : xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Stellar'), addr(asset.stellar)]);
  return struct({
    asset: a, daily_limit_usd: nativeToScVal(BigInt(Math.round(dailyLimitUsd * 1e7)), { type: 'i128' }),
    max_price_age: nativeToScVal(maxPriceAge, { type: 'u64' }), oracle: addr(oracle), token: addr(token), token_decimals: u32(tokenDecimals),
  });
}

/** Args for account.add_context_rule(CallContract(token), name, None, [everydaySigner], { policy: params }). */
export function allowanceRuleArgs({ token, everydaySigner, policy, params, name = 'everyday' }) {
  return [
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), addr(token)]), xdr.ScVal.scvString(name), xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVec([signerScVal(everydaySigner)]), xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(policy), val: params })]),
  ];
}

/** Current allowance of an account under the USD tier policy (rolling 24 h, USD as numbers). */
export async function getAllowance(client, policy, account) {
  const b = await client.view(policy, 'get_budget', [addr(account)]);
  const usd = (x) => Number(x) / 1e7;
  return { limitUsd: usd(b.daily_limit_usd), spentUsd: usd(b.spent_usd), remainingUsd: usd(b.daily_limit_usd - b.spent_usd),
    spends: b.history.map((s) => ({ timestamp: Number(s.timestamp), usd: usd(s.usd) })) };
}

// ------------------------------------------------------------------ upgrade planning

const sameSigner = (g, s) => g[0] === 'External' && g[1] === s.verifier && hex(new Uint8Array(g[2])) === hex(s.keyData);
const signersAre = (rule, list) => rule.signers.length === list.length && list.every((s) => rule.signers.some((g) => sameSigner(g, s)));

/**
 * Next steps to upgrade `inspection` (from inspectAccount) following Stellar's "add first, test, then tighten":
 *   add     – new non-expiring Default rule [passkey, ML-DSA], authorized by the existing passkey admin rule
 *   test    – a small call through the new rule (caller also checks a corrupted signature is refused)
 *   protect – passkey-only allowance rule with the USD policy, authorized by passkey + ML-DSA
 *   tighten – remove the old passkey-only admin rule(s), authorized by passkey + ML-DSA, only after `tested`
 * Re-run after every step: progress is derived from the chain, so an interrupted upgrade resumes safely.
 * Supported starting point: admin through one or more passkey-only rules without policies. Anything else
 * (threshold policies, delegated or unknown signers on admin rules) throws: it needs manual review.
 * Each step: { step, contractId, fn, args, ruleIds, signers: ['passkey'] | ['passkey','mldsa'], note }.
 */
export function planUpgrade(inspection, { passkey, mldsa, token, policy, params, tested = false, testAmount = 1n, testRecipient }) {
  if (!inspection.supported) throw new Error(`unsupported account: ${inspection.reason}`);
  const acct = inspection.account;
  const active = inspection.scan.results.filter((r) => r.level !== 'inactive').map((r) => r.rule);
  const admin = active.filter((r) => isAdminScope(r, acct));
  const oldAdmin = admin.filter((r) => !r.policies.length && signersAre(r, [passkey]));
  const hybrid = admin.find((r) => r.context_type[0] === 'Default' && !r.policies.length && r.valid_until == null && signersAre(r, [passkey, mldsa]));
  const allowance = active.find((r) => r.policies.includes(policy) && r.context_type[1] === token && signersAre(r, [passkey]));
  const other = admin.filter((r) => r !== hybrid && !oldAdmin.includes(r));
  if (other.length) throw new Error(`manual review needed: admin rule(s) ${other.map((r) => r.id).join(', ')} are neither the passkey-only rule nor the new hybrid rule`);
  if (!hybrid && !oldAdmin.length) throw new Error('no passkey-only admin rule found to authorize the upgrade');
  const steps = [];
  if (!hybrid) {
    steps.push({ step: 'add', contractId: acct, fn: 'add_context_rule', ruleIds: [oldAdmin[0].id], signers: ['passkey'],
      args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('hybrid-admin'), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([signerScVal(passkey), signerScVal(mldsa)]), xdr.ScVal.scvMap([])],
      note: 'Adds a rule; removes nothing. The old passkey-only rule keeps working.' });
    return steps; // later steps need the new rule id: re-inspect after this one
  }
  if (!tested) steps.push({ step: 'test', contractId: token, fn: 'transfer', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'],
    args: [addr(acct), addr(testRecipient), nativeToScVal(testAmount, { type: 'i128' })],
    note: 'Proves the ML-DSA key signs correctly through the new rule before anything is removed. Also check that a corrupted signature is refused.' });
  if (!allowance) steps.push({ step: 'protect', contractId: acct, fn: 'add_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'],
    args: allowanceRuleArgs({ token, everydaySigner: passkey, policy, params }), note: 'Passkey-only payments within the USD allowance.' });
  if (tested) for (const r of oldAdmin) steps.push({ step: 'tighten', contractId: acct, fn: 'remove_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'],
    args: [u32(r.id)], note: `Removes passkey-only admin rule ${r.id}. Precondition checked: non-expiring Default rule ${hybrid.id} needs ML-DSA.` });
  return steps;
}

/** Test helper: a signer whose signature has one flipped byte (must be refused on-chain). */
export function corruptSigner(signer) {
  return { ...signer, kind: `${signer.kind} (corrupted)`, async sign(d) { const s = await signer.sign(d); const c = concat(s); c[c.length - 1] ^= 1; return c; } };
}

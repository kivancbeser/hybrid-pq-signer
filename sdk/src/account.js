// Account inspection, upgrade planning (add → test → protect → tighten), policy install and allowance.
import { xdr, Address, nativeToScVal, scValToNative } from '@stellar/stellar-sdk';
import { sha256 } from '@noble/hashes/sha2.js';
import { addr, u32, struct, signerScVal, hex, concat, TxError } from './core.js';
import { scanAccount, passkeyAloneCan, isAdminScope, ruleContracts, KNOWN_WASM, USD_POLICY, DUAL_LIMIT_POLICY, ALLOWANCE_POLICIES, isAllowancePolicy } from './scanner.js';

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
  dualLimitPolicy: 'CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32',
  usdc: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA',
};

/** Reflector feeds this project reviewed (USD base). */
export const KNOWN_ORACLES = { CCYOZJCOPG34LLQQ7N24YXBM7LL62R7ONMZ3G6WZAAYPB5OYKOMJRN63: 'Reflector testnet CEX/DEX feed (USD base)' };
/** Explicitly supported tokens: token contract -> how the oracle names it and its decimals. Anything else is unsupported. */
export const SUPPORTED_ASSETS = {
  CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC: { symbol: 'XLM', asset: ['Other', 'XLM'], decimals: 7, policyVersions: [1, 2], note: 'native XLM Stellar Asset Contract (testnet)' },
  CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA: { symbol: 'USDC', asset: ['Other', 'USDC'], decimals: 7, policyVersions: [2], experimental: true,
    issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', note: 'Circle testnet USDC (SAC); priced by Reflector, never assumed 1 USD' },
};
/** Recommended upper bound for max_price_age (the contract accepts up to 3600 s). */
export const RECOMMENDED_MAX_PRICE_AGE = 900;

export async function wasmHash(client, contractId) {
  try {
    const e = await client.server.getContractData(contractId, xdr.ScVal.scvLedgerKeyContractInstance(), 'persistent');
    const exe = e.val.contractData().val().instance().executable();
    return exe.switch().name === 'contractExecutableWasm' ? hex(exe.wasmHash()) : 'stellar-asset-contract';
  } catch { return null; }
}

const json = (v) => JSON.stringify(v, (_, x) => typeof x === 'bigint' ? x.toString() : x instanceof Uint8Array ? hex(x) : x?.type === 'Buffer' ? hex(new Uint8Array(x.data)) : x);
/** Stable identity of an account's authorization configuration (rule set + count). Changes on any rule change. */
export const configFingerprint = (rules, count) => hex(sha256(new TextEncoder().encode(json({ count, rules: [...rules].sort((a, b) => a.id - b.id) }))));
const assetScVal = (a) => xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(a[0]), a[0] === 'Other' ? xdr.ScVal.scvSymbol(a[1]) : addr(a[1])]);

/**
 * Validates the on-chain configuration of an allowance-policy rule (v1 USD tier or v2 dual-limit): oracle identity
 * and code, token = rule target, asset-to-feed mapping, token decimals, price-age bound, current price freshness,
 * v2 price band, limits and installed rule count. Independent reads run concurrently.
 * Returns { ok, version, problems (make the rule "review"), notes (informational), config, price, budget, units }.
 */
/** Unix time at which every spend in a budget has left the rolling 24 h window (null when nothing is spent). */
const WINDOW = 86_400;
const clearsAt = (b) => (b.history?.length && BigInt(b.spent ?? b.spent_usd ?? 0) > 0n ? Math.max(...b.history.map((h) => Number(h.timestamp))) + WINDOW + 1 : null);

export async function validatePolicyRule(client, account, rule, { maxDailyLimitUsd, now } = {}) {
  const problems = [], notes = [];
  const policy = rule.policies.find(isAllowancePolicy);
  const version = ALLOWANCE_POLICIES[policy];
  const out = { ok: false, version, policy, problems, notes };
  let cfg;
  try { cfg = await client.view(policy, 'get_rule_config', [addr(account), u32(rule.id)]); }
  catch { problems.push('the policy has no configuration for this rule (not installed)'); return out; }
  out.config = { oracle: cfg.oracle, token: cfg.token, asset: cfg.asset, tokenDecimals: cfg.token_decimals, maxPriceAge: Number(cfg.max_price_age),
    ...(version === 2 ? { priceBandUsd: [Number(cfg.min_price_usd) / 1e7, Number(cfg.max_price_usd) / 1e7] } : {}) };
  if (cfg.token !== rule.context_type[1]) problems.push(`configured token ${cfg.token} differs from the rule's target ${rule.context_type[1]}`);
  const sup = SUPPORTED_ASSETS[cfg.token];
  if (!sup) problems.push(`token ${cfg.token} is not an explicitly supported asset`);
  else {
    if (json(cfg.asset) !== json(sup.asset)) problems.push(`token is priced as ${json(cfg.asset)}, expected ${json(sup.asset)}`);
    if (!sup.policyVersions.includes(version)) problems.push(`${sup.symbol} is not supported by policy v${version}`);
    if (sup.experimental) notes.push(`${sup.symbol} support is experimental`);
  }
  if (out.config.maxPriceAge > RECOMMENDED_MAX_PRICE_AGE) notes.push(`accepts prices up to ${out.config.maxPriceAge} s old (recommended ≤ ${RECOMMENDED_MAX_PRICE_AGE} s)`);
  const known = !!KNOWN_ORACLES[cfg.oracle];
  if (!known) problems.push(`oracle ${cfg.oracle} is not a reviewed price feed`);
  const [oh, dec, p, td, b, ub] = await Promise.all([
    known ? wasmHash(client, cfg.oracle) : null,
    client.view(cfg.oracle, 'decimals').catch(() => undefined),
    client.view(cfg.oracle, 'lastprice', [assetScVal(cfg.asset)]).catch(() => undefined),
    client.view(cfg.token, 'decimals').catch(() => undefined),
    client.view(policy, 'get_budget', [addr(account)]).catch(() => undefined),
    version === 2 ? client.view(policy, 'get_unit_budget', [addr(account), addr(cfg.token)]).catch(() => undefined) : null,
  ]);
  if (known && oh !== KNOWN_WASM[cfg.oracle]) problems.push(`oracle code changed (Wasm ${oh})`);
  if (td === undefined) problems.push('token decimals could not be read');
  else if (Number(td) !== cfg.token_decimals) problems.push(`token has ${td} decimals, policy assumes ${cfg.token_decimals}`);
  if (!b) problems.push('budget could not be read');
  else {
    const limit = version === 2 ? b.limit : b.daily_limit_usd, spent = version === 2 ? b.spent : b.spent_usd;
    out.budget = { dailyLimitUsd: Number(limit) / 1e7, spentUsd: Number(spent) / 1e7, rules: Number(b.rules), clearsAt: clearsAt(b) };
    if (limit <= 0n) problems.push('daily limit is not positive');
    if (maxDailyLimitUsd != null && out.budget.dailyLimitUsd > maxDailyLimitUsd) problems.push(`daily limit ${out.budget.dailyLimitUsd} USD exceeds the accepted maximum ${maxDailyLimitUsd} USD`);
  }
  if (version === 2) {
    if (!ub) problems.push('token unit budget could not be read');
    else { const d = 10 ** cfg.token_decimals; out.units = { symbol: sup?.symbol, limit: Number(ub.limit) / d, spent: Number(ub.spent) / d, rules: Number(ub.rules), clearsAt: clearsAt(ub) }; }
  }
  const t = now ?? Math.floor(Date.now() / 1000);
  if (dec === undefined || p === undefined) notes.push('the oracle price could not be read now');
  else if (!p) notes.push('the oracle has no price now: classical-only payments are refused (fail closed)');
  else {
    out.price = { usd: Number(p.price) / 10 ** Number(dec), timestamp: Number(p.timestamp), ageSeconds: t - Number(p.timestamp) };
    if (p.price <= 0n) notes.push('the oracle price is not positive: classical-only payments are refused (fail closed)');
    else if (out.price.ageSeconds > out.config.maxPriceAge) notes.push(`the oracle price is ${out.price.ageSeconds} s old: classical-only payments are refused until it updates (fail closed)`);
    if (version === 2) {
      const [lo, hi] = out.config.priceBandUsd;
      out.price.inBand = out.price.usd >= lo && out.price.usd <= hi;
      if (!out.price.inBand) notes.push(`the oracle price ${out.price.usd} USD is outside the band ${lo}–${hi} USD: classical-only payments are refused (fail closed)`);
    }
  }
  out.ok = problems.length === 0;
  return out;
}

/**
 * Best-effort discovery of SEP-41 approvals (allowances) granted BY `account` on `tokens`, from RPC `approve`
 * events (retention: about 7 days) and a live `allowance` read for every spender seen. It can never prove that
 * no older approval exists, so `assessed` is always 'partial'.
 * Returns { assessed, reason, fromLedger, toLedger, tokens, active: [{ token, spender, amount, liveUntilLedger }] }.
 */
export async function discoverApprovals(client, account, tokens, { lookbackLedgers = 120_000, timeBudgetMs = 60_000, concurrency = 3, signal } = {}) {
  const latest = (await client.server.getLatestLedger()).sequence;
  const topic = (n) => [xdr.ScVal.scvSymbol('approve').toXDR('base64'), addr(account).toXDR('base64'), ...Array(n - 2).fill('*')];
  // RPC allows up to 5 filters of up to 5 contracts each: chunk, so every token passed in is really searched.
  if (tokens.length > 25) throw new Error('discoverApprovals: at most 25 tokens per search');
  const filters = []; for (let k = 0; k < tokens.length; k += 5) filters.push({ type: 'contract', contractIds: tokens.slice(k, k + 5), topics: [topic(3), topic(4)] });
  const seen = new Map();
  const cursorLedger = (c) => { try { return Number(BigInt(String(c).split('-')[0]) >> 32n); } catch { return 0; } };
  const deadline = Date.now() + timeBudgetMs, WINDOW = 10_000;
  const live = () => !signal?.aborted && Date.now() < deadline;
  const get = async (q) => {
    for (let t = 0; t < 4 && live(); t++) {
      try { return await client.server.getEvents(q); }
      catch (e) { if (/retention|range|oldest/i.test(String(e.message))) throw e; await new Promise((r) => setTimeout(r, 800 * 2 ** t)); }
    }
    return null;
  };
  // One window = [start, end). Returns true only if the whole window was searched.
  async function searchWindow(start0, end) {
    let start = start0, cur = null;
    while (start < end) {
      if (!live()) return false;
      let page;
      // stellar-rpc refuses a cursor together with a ledger range, so the window end is applied here.
      const q = cur ? { cursor: cur, filters, limit: 200 } : { startLedger: start, endLedger: end, filters, limit: 200 };
      try { page = await get(q); } catch { return false; } // before retention
      if (!page) return false;
      for (const ev of page.events) {
        if (ev.ledger >= end) continue; // the newer window covers it
        const [, , spender] = ev.topic.map((t) => scValToNative(t));
        seen.set(`${ev.contractId}|${spender}`, { token: String(ev.contractId), spender });
      }
      const c = cursorLedger(page.cursor);
      // Review B2-L2: complete only with a short page. Review round 4: a full page continues from the RPC's own
      // cursor (event-exact), so 200+ events in one ledger neither skip events nor re-request the same page; a
      // missing or repeated cursor fails closed.
      if (c >= end || (page.events.length < 200 && (!c || c >= end - 1))) return true;
      if (page.events.length >= 200) {
        if (!page.cursor || page.cursor === cur) return false;
        cur = page.cursor; continue;
      }
      if (!c || c < start) return false;
      start = c + 1; cur = null;
    }
    return true;
  }
  // Newest first. Windows run `concurrency` at a time (bounded: the public RPC sheds load); coverage is the
  // CONTIGUOUS run of completed windows from the latest ledger back, so a gap never counts as searched.
  const windows = [];
  for (let end = latest + 1; end > latest - lookbackLedgers; end -= WINDOW) windows.push([Math.max(end - WINDOW, latest - lookbackLedgers), end]);
  let fromLedger = latest + 1;
  for (let i = 0; i < windows.length && live(); i += concurrency) {
    const batch = windows.slice(i, i + concurrency);
    const done = await Promise.all(batch.map(([st, en]) => searchWindow(st, en)));
    const k = done.indexOf(false);
    for (let j = 0; j < (k < 0 ? batch.length : k); j++) fromLedger = batch[j][0];
    if (k >= 0) break;
  }
  const toLedger = latest;
  if (fromLedger > latest) return { assessed: 'none', reason: signal?.aborted ? 'cancelled' : 'RPC event history was unavailable; no approval was checked.', tokens, active: [] };
  const amounts = await Promise.all([...seen.values()].map(async ({ token, spender }) => ({ token, spender, amount: BigInt(await client.view(token, 'allowance', [addr(account), addr(spender)])) })));
  const active = amounts.filter((x) => x.amount > 0n).map((x) => ({ ...x, amount: x.amount.toString() }));
  return { assessed: 'partial', fromLedger, toLedger, tokens, active, spendersSeen: seen.size,
    reason: `only approve events from ledger ${fromLedger} to ${toLedger} (about ${Math.round((toLedger - fromLedger) / 17280 * 10) / 10} days; RPC event retention is about 7 days) on token(s) ${tokens.join(', ')} were searched; older approvals or other tokens may still exist.` };
}

/** A user-approved revocation: approve(account, spender, 0) through the hybrid rule (passkey + ML-DSA). Never sent automatically. */
export function revokeApprovalStep({ account, token, spender, hybridRuleId, ledger }) {
  return { step: 'revoke', contractId: token, fn: 'approve', ruleIds: [hybridRuleId], signers: ['passkey', 'mldsa'],
    args: [addr(account), addr(spender), nativeToScVal(0n, { type: 'i128' }), u32(ledger)],
    note: `Sets the allowance of ${spender} on ${token} to 0. Needs passkey + ML-DSA.` };
}

/**
 * Reads every authorization rule of a smart account, gathers trust evidence and scans it. Never throws for
 * unsupported accounts; returns { supported: false, reason } instead.
 * compatibility: 'tested' (known OZ 0.8.0 Wasm) | 'interface-match' (answers the OZ interface, untested) | 'unknown' (code unreadable)
 * Modes:
 *   mode 'quick' (= approvals: false): code identity, rules, policy configuration. External approvals are NOT
 *     searched: scan.approvals.coverage is 'none' and the overall status is at best 'partial'.
 *   mode 'deep' (default; approvals: true | { timeBudgetMs, lookbackLedgers }): also searches recent approve events.
 * opts.onQuick(result): called with the quick result before the approval search starts (incremental display).
 * opts.signal: AbortSignal; opts.onProgress(message); opts.token: also read the balance; opts.maxDailyLimitUsd.
 */
const STRKEY = /^[CG][A-Z2-7]{55}$/;
const isBytes = (b) => b instanceof Uint8Array;
/** The native (scValToNative) shape of an OZ ContextRule; anything else is refused. */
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

export async function inspectAccount(client, account, { token, mode, approvals = mode !== 'quick', maxDailyLimitUsd, onProgress = () => {}, onQuick, signal } = {}) {
  if (/^G[A-Z2-7]{55}$/.test(account)) return { account, supported: false, compatibility: 'unsupported', reason: 'Classic Stellar account (G…): cannot run contract policies. A wallet would first need to move funds to a smart account (C…).' };
  if (!/^C[A-Z2-7]{55}$/.test(account)) return { account, supported: false, compatibility: 'unsupported', reason: 'Not a Stellar contract address.' };
  const v = (c, fn, args) => client.view(c, fn, args, undefined, { signal });
  let count;
  try { count = Number(await v(account, 'get_context_rules_count')); }
  catch (e) {
    if (signal?.aborted) throw e;
    // Only a simulation answer says something about the contract. An RPC outage or a setup error says nothing.
    if (!(e instanceof TxError)) return { account, supported: false, compatibility: 'unsupported', reason: `The account could not be read (${String(e?.message ?? e).slice(0, 160)}). Nothing is known about its authorization; try again.` };
    return { account, supported: false, compatibility: 'unsupported', reason: 'Does not expose the OpenZeppelin stellar-accounts interface (get_context_rules_count); its authorization rules cannot be read.' }; }
  if (!Number.isInteger(count) || count < 0 || count > 512) return { account, supported: false, compatibility: 'unsupported', reason: 'The contract returned an invalid rule count; its authorization rules cannot be assessed.' };
  onProgress(`reading ${count} authorization rule(s)…`);
  // Rules: read ids in parallel batches (bounded by the client); ids are not reused, so gaps are skipped.
  const rules = [];
  let mismatch = false;
  const B = 8;
  const accountHash = wasmHash(client, account); // independent: start now
  for (let id = 0, miss = 0; rules.length < count && miss < 32 && id < 512; id += B) {
    const got = await Promise.all(Array.from({ length: B }, (_, k) => v(account, 'get_context_rule', [u32(id + k)]).catch((e) => { if (signal?.aborted) throw e; return null; })));
    got.forEach((r, k) => { if (r) { if (r.id !== id + k) mismatch = true; rules.push(r); miss = 0; } else miss++; });
  }
  // Review v0.3 B-F1: rule data comes from an arbitrary contract. Anything that is not the OZ shape makes the
  // account unsupported (and never reaches a renderer). B-F2: never truncate; more rules than the count
  // (a rule added/removed during the parallel reads) marks the inspection inconsistent.
  const bad = rules.find((r) => !validRuleShape(r));
  if (bad) return { account, supported: false, compatibility: 'unsupported', reason: 'The contract returned authorization rules that do not have the OpenZeppelin stellar-accounts shape; they cannot be assessed.' };
  if (rules.length !== count) mismatch = true;
  onProgress('checking account, verifier and policy code (Wasm hashes) and policy configuration…');
  const used = [...new Set(rules.flatMap(ruleContracts))].filter((c) => KNOWN_WASM[c]);
  const policyRules = rules.filter((x) => x.policies.some(isAllowancePolicy));
  const [countAfter, { sequence, closeTime }, h, hashes, configs, balance] = await Promise.all([
    v(account, 'get_context_rules_count').then(Number).catch(() => -1),
    client.server.getLatestLedger(),
    accountHash,
    Promise.all(used.map(async (c) => [c, await wasmHash(client, c)])),
    Promise.all(policyRules.map(async (r) => [r.id, await validatePolicyRule(client, account, r, { maxDailyLimitUsd })])),
    token ? v(token, 'balance', [addr(account)]).then(BigInt) : undefined,
  ]);
  const compatibility = TESTED_ACCOUNT_WASM[h] ? 'tested' : h ? 'interface-match' : 'unknown';
  const contracts = Object.fromEntries(hashes), policyConfigs = Object.fromEntries(configs);
  // price ages relative to the ledger close time
  for (const c of Object.values(policyConfigs)) if (c.price && closeTime) c.price.ageSeconds = Number(closeTime) - c.price.timestamp;
  const tokens = [...new Set([token, ...rules.filter((r) => r.context_type[0] === 'CallContract' && r.context_type[1] !== account).map((r) => r.context_type[1])].filter(Boolean))];
  const build = (ap, scanMode) => {
    const trust = { accountWasm: compatibility === 'tested' ? 'tested' : compatibility === 'unknown' ? 'unknown' : 'untested',
      consistent: !mismatch && countAfter === count, contracts, policyConfigs, approvals: ap };
    const scan = scanAccount(rules, count, sequence, account, trust);
    return { account, supported: true, mode: scanMode, compatibility, wasmHash: h, ledger: sequence, count, rules, trust, scan,
      fingerprint: configFingerprint(rules, count), passkeyAloneCan: passkeyAloneCan(scan, account), approvals: ap, balance };
  };
  const quick = build(undefined, 'quick');
  if (!approvals || !tokens.length) return quick;
  onQuick?.(quick);
  onProgress('searching recent token approvals (RPC event history)…');
  const ap = await discoverApprovals(client, account, tokens, { timeBudgetMs: 20_000, signal, ...(typeof approvals === 'object' ? approvals : {}) })
    .catch((e) => ({ assessed: 'none', reason: `approval discovery failed: ${e.message}`, tokens, active: [] }));
  if (signal?.aborted) throw new Error('aborted');
  return build(ap, 'deep');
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

/**
 * Versioned policy configurations. v1 = deployed USD tier policy (testnet). v2 = dual-limit policy
 * (contracts/dual-limit-policy): separately versioned testnet deployment, 2026-12-18 (deployments/testnet-v2.json).
 */
export const POLICY_VERSIONS = {
  1: { name: 'usd-tier-policy', address: 'CBS5S3WDE6GNWNFUMKKGLLXQOPIAYMEFVJOVSH4KOP6EPVCYX2SZALTU', limits: ['shared USD (24 h)'] },
  2: { name: 'dual-limit-policy', address: 'CCUHZWDI27M2BJVRFXHU23XT74ULCMRMDEBSNSVQAU37PFZCWLZHZG32', wasm: '6a93bb993c1b47bcf8e65a72fc1808ad8677fbed50ae6abd757edb0d77458233', limits: ['shared USD (24 h)', 'per-token units (24 h)', 'price sanity band'] },
};

/** Testnet assets the v2 policy is designed for. USDC = Circle's testnet issuer, priced by Reflector, never assumed 1 USD. */
export const V2_ASSETS = {
  XLM: { token: 'CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC', asset: ['Other', 'XLM'], decimals: 7, band: [0.01, 10] },
  USDC: { token: 'CBIELTK6YBZJU5UP2WWQEUCYKLPU6AUNZ2BQ4WWFEIE3USCIHMXQDAMA', issuer: 'GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5', asset: ['Other', 'USDC'], decimals: 7, band: [0.95, 1.05], experimental: true },
};

const toUnits = (x, decimals) => { const [i, f = ''] = String(x).split('.'); if (f.length > decimals) throw new Error(`${x} has more than ${decimals} decimals`); return BigInt(i + f.padEnd(decimals, '0')); };

/**
 * Dual-limit (v2) install params. Amounts as decimal strings or numbers; converted exactly (no float rounding).
 * dailyLimitUsd: shared across every asset of the account; dailyLimitUnits: this token only; priceBandUsd: [min, max].
 */
export function dualLimitParams({ oracle, token, asset, tokenDecimals = 7, dailyLimitUsd, dailyLimitUnits, priceBandUsd, maxPriceAge = 900 }) {
  const a = Array.isArray(asset) ? asset : ['Other', asset];
  const [lo, hi] = priceBandUsd;
  return struct({
    asset: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(a[0]), a[0] === 'Other' ? xdr.ScVal.scvSymbol(a[1]) : addr(a[1])]),
    daily_limit_units: nativeToScVal(toUnits(dailyLimitUnits, tokenDecimals), { type: 'i128' }),
    daily_limit_usd: nativeToScVal(toUnits(dailyLimitUsd, 7), { type: 'i128' }),
    max_price_age: nativeToScVal(maxPriceAge, { type: 'u64' }),
    max_price_usd: nativeToScVal(toUnits(hi, 7), { type: 'i128' }),
    min_price_usd: nativeToScVal(toUnits(lo, 7), { type: 'i128' }),
    oracle: addr(oracle), token: addr(token), token_decimals: u32(tokenDecimals),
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
  const v2 = 'limit' in b, limit = v2 ? b.limit : b.daily_limit_usd, spent = v2 ? b.spent : b.spent_usd;
  return { version: v2 ? 2 : 1, limitUsd: usd(limit), spentUsd: usd(spent), remainingUsd: usd(limit - spent), rules: Number(b.rules),
    spends: b.history.map((s) => ({ timestamp: Number(s.timestamp), usd: usd(v2 ? s.value : s.usd) })) };
}

/** v2 only: the per-token unit budget (rolling 24 h), in whole tokens. */
export async function getUnitAllowance(client, policy, account, token, decimals = 7) {
  const b = await client.view(policy, 'get_unit_budget', [addr(account), addr(token)]);
  const u = (x) => Number(x) / 10 ** decimals;
  return { limit: u(b.limit), spent: u(b.spent), remaining: u(b.limit - b.spent), rules: Number(b.rules), spends: b.history.map((s) => ({ timestamp: Number(s.timestamp), units: u(s.value) })) };
}

// ------------------------------------------------------------------ upgrade planning

const sameSigner = (g, s) => g[0] === 'External' && g[1] === s.verifier && hex(new Uint8Array(g[2])) === hex(s.keyData);
const signersAre = (rule, list) => rule.signers.length === list.length && list.every((s) => rule.signers.some((g) => sameSigner(g, s)));

/**
 * Evidence that the ML-DSA key worked through a specific rule of a specific account. Built from the
 * successful test transaction; planUpgrade only tightens when the evidence names the same account, the
 * same hybrid rule and the same signer keys as the configuration it is about to lock in.
 */
export const testEvidence = ({ account, ruleId, signers, hash, ledger }) => ({ account, ruleId, signerKeys: signers.map((s) => hex(s.keyData)).sort(), hash, ledger });
const evidenceMatches = (ev, acct, hybrid, keys) => !!ev && ev.account === acct && ev.ruleId === hybrid.id && typeof ev.hash === 'string'
  && json([...ev.signerKeys].sort()) === json(keys.map((s) => hex(s.keyData)).sort());

/**
 * Next steps to upgrade `inspection` (from inspectAccount) following Stellar's "add first, test, then tighten":
 *   add     – new non-expiring Default rule [passkey, ML-DSA], authorized by the existing passkey admin rule
 *   test    – a small call through the new rule (caller also checks a corrupted signature is refused)
 *   protect – passkey-only allowance rule with the USD policy, authorized by passkey + ML-DSA
 *   tighten – remove the old passkey-only admin rule(s), authorized by passkey + ML-DSA, only with matching `testEvidence`
 * Re-run after every step: progress is derived from the chain, so an interrupted upgrade resumes safely.
 * Refuses (throws) when the inspection is incomplete or inconsistent, the account code is untested (unless
 * allowUntestedAccount), any admin rule is not the known passkey-only or hybrid rule, any other active rule is
 * unprotected or needs review, or tightening would not leave the account without an unprotected path.
 * Each step: { step, contractId, fn, args, ruleIds, signers: ['passkey'] | ['passkey','mldsa'], note, basedOn }.
 * basedOn = inspection.fingerprint; call assertPlanCurrent() right before sending a step.
 */
export function planUpgrade(inspection, { passkey, mldsa, token, policy, params, testEvidence: ev, tested, testAmount = 1n, testRecipient, allowUntestedAccount = false }) {
  if (!inspection.supported) throw new Error(`unsupported account: ${inspection.reason}`);
  if (tested !== undefined) throw new Error('planUpgrade: `tested` was replaced by `testEvidence` (bound to account, rule and signer keys)');
  const acct = inspection.account;
  if (inspection.rules.length < inspection.count || inspection.trust?.consistent === false)
    throw new Error('manual review needed: the inspection is incomplete or the account changed while it was read; inspect again');
  if (inspection.compatibility !== 'tested' && !allowUntestedAccount)
    throw new Error(`manual review needed: account code ${inspection.wasmHash ?? '(unreadable)'} is not a tested OpenZeppelin stellar-accounts build`);
  const results = inspection.scan.results.filter((r) => r.level !== 'inactive');
  const active = results.map((r) => r.rule);
  const admin = active.filter((r) => isAdminScope(r, acct));
  const oldAdmin = admin.filter((r) => !r.policies.length && signersAre(r, [passkey]));
  const hybrid = admin.find((r) => r.context_type[0] === 'Default' && !r.policies.length && r.valid_until == null && signersAre(r, [passkey, mldsa]));
  const allowance = active.find((r) => r.policies.length === 1 && r.policies[0] === policy && r.context_type[0] === 'CallContract' && r.context_type[1] === token && signersAre(r, [passkey]));
  const other = admin.filter((r) => r !== hybrid && !oldAdmin.includes(r));
  if (other.length) throw new Error(`manual review needed: admin rule(s) ${other.map((r) => r.id).join(', ')} are neither the passkey-only rule nor the new hybrid rule`);
  // Every other authorization path must already be safe: the upgrade would otherwise report success while a bypass stays open.
  const conflicting = results.filter((r) => !isAdminScope(r.rule, acct) && r.rule !== allowance && (r.level === 'unprotected' || r.level === 'review'));
  if (conflicting.length) throw new Error(`manual review needed: rule(s) ${conflicting.map((r) => `${r.rule.id} (${r.level})`).join(', ')} would remain an unprotected or unverified path`);
  if (allowance) { const a = results.find((r) => r.rule === allowance); if (a.level !== 'capped') throw new Error(`manual review needed: allowance rule ${allowance.id} is ${a.level}: ${a.reason}`); }
  // A second allowance policy would keep its own budget, so the classical signer's limits would add up.
  // Rules under the SAME policy share its budgets (v2: one USD budget across tokens), so only a different policy adds up.
  const otherAllowance = active.filter((r) => r.policies.some((p) => isAllowancePolicy(p) && p !== policy));
  if (otherAllowance.length) throw new Error(`manual review needed: rule(s) ${otherAllowance.map((r) => `${r.id} (policy v${ALLOWANCE_POLICIES[r.policies.find(isAllowancePolicy)]})`).join(', ')} already grant a classical-only allowance; adding another would add the limits up. Use planPolicyMigration to replace it.`);
  if (!hybrid && !oldAdmin.length) throw new Error('no passkey-only admin rule found to authorize the upgrade');
  const basedOn = inspection.fingerprint;
  const steps = [];
  if (!hybrid) {
    steps.push({ step: 'add', contractId: acct, fn: 'add_context_rule', ruleIds: [oldAdmin[0].id], signers: ['passkey'], basedOn,
      args: [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('hybrid-admin'), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([signerScVal(passkey), signerScVal(mldsa)]), xdr.ScVal.scvMap([])],
      note: 'Adds a rule; removes nothing. The old passkey-only rule keeps working.' });
    return steps; // later steps need the new rule id: re-inspect after this one
  }
  const proven = evidenceMatches(ev, acct, hybrid, [passkey, mldsa]);
  if (ev && !proven) throw new Error('test evidence does not match this account, its hybrid rule or its signer keys: run the test step again');
  if (!proven) steps.push({ step: 'test', contractId: token, fn: 'transfer', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn,
    args: [addr(acct), addr(testRecipient), nativeToScVal(testAmount, { type: 'i128' })],
    note: 'Proves the ML-DSA key signs correctly through the new rule before anything is removed. Also check that a corrupted signature is refused.' });
  if (!allowance) steps.push({ step: 'protect', contractId: acct, fn: 'add_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn,
    args: allowanceRuleArgs({ token, everydaySigner: passkey, policy, params }), note: 'Passkey-only payments within the USD allowance.' });
  if (proven && oldAdmin.length) {
    // Precondition: the configuration left after removing the old rules must have no unprotected path and a durable ML-DSA admin rule.
    const left = inspection.rules.filter((r) => !oldAdmin.includes(r));
    const after = scanAccount(left, inspection.count - oldAdmin.length, inspection.ledger, acct, inspection.trust);
    if (after.authorization !== 'protected' && after.authorization !== 'review' || !after.results.some((r) => r.level === 'protected' && r.rule.valid_until == null && isAdminScope(r.rule, acct)))
      throw new Error(`refusing to tighten: the remaining rules would be ${after.status} (${after.issues.join(' ')})`);
    for (const r of oldAdmin) steps.push({ step: 'tighten', contractId: acct, fn: 'remove_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn,
      args: [u32(r.id)], note: `Removes passkey-only admin rule ${r.id}. Precondition checked: non-expiring Default rule ${hybrid.id} needs ML-DSA and the test evidence matches it.` });
  }
  return steps;
}

/**
 * OFF-CHAIN protection: the chain does not stop an admin from adding a second policy; these properties hold
 * only when these steps are followed.
 * Plans the replacement of an existing classical-only allowance rule (e.g. USD tier v1) by a new one (e.g.
 * dual-limit v2) on an account that is already upgraded. Order is fail-safe: the old rule is removed FIRST,
 * so between the two steps the passkey alone can move nothing, and the two allowances never coexist.
 * Both steps need passkey + ML-DSA. Spending history does not carry over: the new policy starts empty.
 */
export function planPolicyMigration(inspection, { passkey, mldsa, token, toPolicy, params, resume = false, fromPolicy = USD_POLICY }) {
  if (!inspection.supported) throw new Error(`unsupported account: ${inspection.reason}`);
  if (inspection.rules.length < inspection.count || inspection.trust?.consistent === false) throw new Error('manual review needed: the inspection is incomplete; inspect again');
  if (inspection.scan.authorization === 'unprotected') throw new Error('the account is not upgraded yet: run planUpgrade first');
  const acct = inspection.account;
  const active = inspection.scan.results.filter((r) => r.level !== 'inactive').map((r) => r.rule);
  const hybrid = active.find((r) => r.context_type[0] === 'Default' && !r.policies.length && r.valid_until == null && signersAre(r, [passkey, mldsa]));
  if (!hybrid) throw new Error('no durable passkey + ML-DSA admin rule found');
  const old = active.filter((r) => r.policies.some(isAllowancePolicy) && r.policies.every((p) => p !== toPolicy) && r.context_type[1] === token);
  if (!old.length) {
    // Resume after the removal step landed: only the new rule is missing.
    const hasNew = active.some((r) => r.policies.includes(toPolicy) && r.context_type[1] === token);
    if (!resume || hasNew) throw new Error(hasNew ? 'this token already uses the target policy' : 'no allowance rule to migrate for this token');
    // Never resume into a mixed configuration: another allowance policy still active for ANY token would add up.
    const mixed = active.filter((r) => r.policies.some((p) => isAllowancePolicy(p) && p !== toPolicy));
    if (mixed.length) throw new Error(`manual review needed: rule(s) ${mixed.map((r) => r.id).join(', ')} still use another allowance policy; migrate or remove them first`);
    return [{ step: 'migrate-add', guard: { noRecentSpends: fromPolicy }, contractId: acct, fn: 'add_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn: inspection.fingerprint,
      args: allowanceRuleArgs({ token, everydaySigner: passkey, policy: toPolicy, params }), note: 'Adds the new allowance rule (migration resumed).' }];
  }
  // An allowance rule under another policy for ANOTHER token would stay, leaving v1 and v2 side by side (limits add up).
  const stray = active.filter((r) => r.policies.some((p) => isAllowancePolicy(p) && p !== toPolicy) && r.context_type[1] !== token);
  if (stray.length) throw new Error(`manual review needed: rule(s) ${stray.map((r) => r.id).join(', ')} use another allowance policy for other tokens; migrate them too (one token at a time leaves the policies mixed)`);
  // The old policy's spending history is deleted with its last rule: migrating while it holds spends would give
  // the classical signer a fresh full allowance within the same 24 h. Wait until the window is empty.
  assertNoBudgetReset(inspection, old.map((r) => r.id));
  const basedOn = inspection.fingerprint;
  return [
    ...old.map((r) => ({ step: 'migrate-remove', guard: { removes: [r.id] }, contractId: acct, fn: 'remove_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn, args: [u32(r.id)],
      note: `Removes allowance rule ${r.id} (policy v${ALLOWANCE_POLICIES[r.policies.find(isAllowancePolicy)]}) first: until the new rule exists, the passkey alone can move nothing.` })),
    { step: 'migrate-add', guard: { noRecentSpends: old[0].policies.find(isAllowancePolicy) }, contractId: acct, fn: 'add_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn: null,
      args: allowanceRuleArgs({ token, everydaySigner: passkey, policy: toPolicy, params }), note: 'Adds the new allowance rule. Re-inspect before sending (basedOn is set after the removal).' },
  ];
}

/**
 * Spends recorded by an allowance policy for `account` in the last 24 h, read from the policy's own events
 * (v1 `usd_spent`, v2 `dual_spent`; RPC retention is about 7 days, so 24 h is always covered). Used after a rule
 * removal, when the policy's budget (and its history) no longer exists. Searches the last `ledgers` ledgers
 * (24,000 ≈ 33 h at 5 s per ledger). Returns { complete, count, lastSpendAt }; complete = false means the search
 * failed and the caller must fail closed.
 */
export async function recentPolicySpends(client, policy, account, { ledgers = 24_000, windowSeconds = WINDOW, now, token } = {}) {
  const t = now ?? Math.floor(Date.now() / 1000);
  const name = ALLOWANCE_POLICIES[policy] === 2 ? 'dual_spent' : 'usd_spent';
  // v2 events carry the token as a third topic: with `token`, only that token's spends count (unit budget).
  const topics = token && name === 'dual_spent'
    ? [[xdr.ScVal.scvSymbol(name).toXDR('base64'), addr(account).toXDR('base64'), addr(token).toXDR('base64')]]
    : [[xdr.ScVal.scvSymbol(name).toXDR('base64'), addr(account).toXDR('base64')], [xdr.ScVal.scvSymbol(name).toXDR('base64'), addr(account).toXDR('base64'), '*']];
  let latest; try { latest = (await client.server.getLatestLedger()).sequence; } catch { return { complete: false, count: 0, lastSpendAt: null }; }
  let start = Math.max(1, latest - ledgers), count = 0, last = null;
  const cursorLedger = (c) => { try { return Number(BigInt(String(c).split('-')[0]) >> 32n); } catch { return null; } };
  // Review v0.3 B-F3: the oldest searched ledger must be at least 24 h old, or the search proves nothing.
  // Review B2-L1: without a readable close time of the oldest ledger the search proves nothing: fail closed.
  if (!client.server.getLedgers) return { complete: false, count: 0, lastSpendAt: null };
  try {
    const l = await client.server.getLedgers({ startLedger: start, pagination: { limit: 1 } });
    const ct = Number(l?.ledgers?.[0]?.ledgerCloseTime);
    if (!Number.isFinite(ct) || ct > t - windowSeconds) return { complete: false, count: 0, lastSpendAt: null };
  } catch { return { complete: false, count: 0, lastSpendAt: null }; }
  // Walk bounded windows; a window counts as searched only when the RPC cursor reached its end with a short page.
  while (start <= latest) {
    const end = Math.min(start + 10_000, latest + 1);
    let req = { startLedger: start, endLedger: end, filters: [{ type: 'contract', contractIds: [policy], topics }], limit: 200 }, prev = null;
    for (;;) {
      let page = null;
      for (let k = 0; k < 4 && !page; k++) {
        try { page = await client.server.getEvents(req); }
        catch { await new Promise((r) => setTimeout(r, 800 * 2 ** k)); }
      }
      if (!page) return { complete: false, count, lastSpendAt: last };
      for (const ev of page.events) {
        if (ev.ledger >= end) continue; // counted by the next window
        const ts = Math.floor(Date.parse(ev.ledgerClosedAt) / 1000);
        if (!Number.isFinite(ts)) return { complete: false, count, lastSpendAt: last }; // B2-L1: unreadable time
        if (ts > t - windowSeconds) { count++; last = Math.max(last ?? 0, ts); }
      }
      const c = cursorLedger(page.cursor);
      if (c != null && (c >= end || (page.events.length < 200 && c >= end - 1))) break;
      if (!page.cursor || page.cursor === prev) return { complete: false, count, lastSpendAt: last };
      prev = page.cursor;
      req = { cursor: page.cursor, filters: req.filters, limit: 200 }; // stellar-rpc refuses cursor + endLedger
    }
    start = end;
  }
  return { complete: true, count, lastSpendAt: last };
}

/** Throws (code BUDGET_RESET) when `policy` recorded a spend for `account` in the last 24 h, or the search failed. */
export async function assertNoRecentSpends(client, policy, account, opts = {}) {
  const r = await recentPolicySpends(client, policy, account, opts);
  if (r.complete && !r.count) return r;
  const err = new Error(r.complete
    ? `refusing: policy ${policy} recorded ${r.count} spend(s) for this account in the last 24 h; a new allowance now would add to them. Retry after ${new Date((r.lastSpendAt + WINDOW + 1) * 1000).toISOString()}.`
    : 'refusing: recent spends could not be read from RPC events; retry later (fail closed).');
  err.code = 'BUDGET_RESET'; err.retryAfter = r.complete ? r.lastSpendAt + WINDOW + 1 : null;
  throw err;
}

/**
 * Budget-reset guard (OFF-CHAIN, SDK only). A policy deletes a budget and its spending history when the last
 * rule using it is removed, so removing and re-adding allowance rules (a limit change, or a v1 -> v2 migration)
 * would let the classical signer spend the full new limit again within the same 24 h. This lists every budget
 * that removing `removeRuleIds` would delete while it still holds spends (or whose state is unknown).
 * Returns [{ ruleId, policy, kind: 'usd' | 'units', token?, spent, clearsAt }]; empty = no reset.
 */
export function budgetResetRisks(inspection, removeRuleIds) {
  const cfgs = inspection.trust?.policyConfigs ?? {};
  const rules = inspection.rules.filter((r) => r.policies.some(isAllowancePolicy));
  const removed = rules.filter((r) => removeRuleIds.includes(r.id));
  const risks = [];
  for (const policy of new Set(removed.map((r) => r.policies.find(isAllowancePolicy)))) {
    const under = removed.filter((r) => r.policies.includes(policy));
    const cfg = cfgs[under[0].id];
    if (!cfg?.budget) { risks.push({ ruleId: under[0].id, policy, kind: 'usd', spent: null, clearsAt: null }); continue; }
    if (cfg.budget.rules - under.length <= 0 && cfg.budget.spentUsd > 0) risks.push({ ruleId: under[0].id, policy, kind: 'usd', spent: cfg.budget.spentUsd, clearsAt: cfg.budget.clearsAt });
    if (ALLOWANCE_POLICIES[policy] !== 2) continue;
    for (const token of new Set(under.map((r) => r.context_type[1]))) {
      const same = under.filter((r) => r.context_type[1] === token), c = cfgs[same[0].id];
      if (!c?.units) { risks.push({ ruleId: same[0].id, policy, kind: 'units', token, spent: null, clearsAt: null }); continue; }
      if (c.units.rules - same.length <= 0 && c.units.spent > 0) risks.push({ ruleId: same[0].id, policy, kind: 'units', token, spent: c.units.spent, clearsAt: c.units.clearsAt });
    }
  }
  return risks;
}

/** Throws when removing `removeRuleIds` would reset a budget that still holds spends. See budgetResetRisks. */
export function assertNoBudgetReset(inspection, removeRuleIds) {
  const risks = budgetResetRisks(inspection, removeRuleIds);
  if (!risks.length) return;
  const when = Math.max(...risks.map((r) => r.clearsAt ?? 0));
  const what = risks.map((r) => r.spent == null ? `rule ${r.ruleId}: budget unreadable` : `rule ${r.ruleId}: ${r.spent} ${r.kind === 'usd' ? 'USD' : 'token units'} spent in the last 24 h`).join('; ');
  const err = new Error(`refusing: removing these rules would reset spending history and allow the classical signer a fresh full allowance (${what}). ${when ? `Retry after ${new Date(when * 1000).toISOString()}, when the window is empty.` : 'Inspect again.'}`);
  err.code = 'BUDGET_RESET'; err.retryAfter = when || null; err.risks = risks;
  throw err;
}

/**
 * Plans setting the allowance of an upgraded account under ONE policy to `dailyLimitUsd` (shared) and, per token,
 * `dailyLimitUnits` (v2 only). Rules already at these limits are kept; others under the same policy are removed
 * FIRST (all of them: a policy refuses different limits side by side, #5104), then missing tokens are added.
 * Refuses when a removal would reset a budget that still holds spends (assertNoBudgetReset), when another allowance
 * policy is active (limits would add up: use planPolicyMigration), or without a durable passkey + ML-DSA rule.
 * tokens: [{ token, dailyLimitUnits?, params }]. Resumable: re-plan after every step.
 */
export function planAllowanceChange(inspection, { passkey, mldsa, policy, dailyLimitUsd, tokens }) {
  if (!inspection.supported) throw new Error(`unsupported account: ${inspection.reason}`);
  if (inspection.rules.length < inspection.count || inspection.trust?.consistent === false) throw new Error('manual review needed: the inspection is incomplete; inspect again');
  if (!isAllowancePolicy(policy)) throw new Error('unknown allowance policy');
  const v = ALLOWANCE_POLICIES[policy], acct = inspection.account;
  if (v === 1 && tokens.length !== 1) throw new Error('policy v1 supports one token per account');
  const active = inspection.scan.results.filter((r) => r.level !== 'inactive').map((r) => r.rule);
  const hybrid = active.find((r) => r.context_type[0] === 'Default' && !r.policies.length && r.valid_until == null && signersAre(r, [passkey, mldsa]));
  if (!hybrid) throw new Error('no durable passkey + ML-DSA admin rule found: upgrade the account first');
  const other = active.filter((r) => r.policies.some((p) => isAllowancePolicy(p) && p !== policy));
  if (other.length) throw new Error(`rule(s) ${other.map((r) => r.id).join(', ')} use another allowance policy: use planPolicyMigration (limits would add up)`);
  const mine = active.filter((r) => r.policies.includes(policy));
  const cfgs = inspection.trust?.policyConfigs ?? {};
  const want = new Map(tokens.map((t) => [t.token, t]));
  const current = (r) => {
    const c = cfgs[r.id], t = want.get(r.context_type[1]);
    return !!(t && c?.ok && r.context_type[0] === 'CallContract' && signersAre(r, [passkey]) && r.policies.length === 1 && c.budget?.dailyLimitUsd === Number(dailyLimitUsd)
      && (v === 1 || c.units?.limit === Number(t.dailyLimitUnits)));
  };
  const keep = mine.every(current) ? mine : [];
  const remove = mine.filter((r) => !keep.includes(r));
  assertNoBudgetReset(inspection, remove.map((r) => r.id));
  const basedOn = inspection.fingerprint;
  const steps = remove.map((r) => ({ step: 'limit-remove', contractId: acct, fn: 'remove_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn, args: [u32(r.id)],
    guard: { removes: [r.id] }, note: `Removes allowance rule ${r.id} so the new limits can be installed (its budget holds no spends: nothing is reset).` }));
  if (steps.length) return steps.slice(0, 1); // one at a time: re-inspect, the remaining budget counts change
  for (const t of tokens) {
    if (keep.some((r) => r.context_type[1] === t.token)) continue;
    // No rule left under this policy: the add creates a fresh budget. Spends that landed between the last check
    // and a removal would be forgotten: assertPlanCurrent re-reads the policy's spend events first.
    // When other rules are kept (v2 shared USD budget survives), this token's UNIT budget is still new: spends of
    // this token that landed between an earlier removal's last check and that removal are only in the events.
    const fresh = keep.length === 0 ? { noRecentSpends: policy } : v === 2 ? { noRecentSpends: policy, token: t.token } : undefined;
    steps.push({ step: 'limit-add', guard: fresh, contractId: acct, fn: 'add_context_rule', ruleIds: [hybrid.id], signers: ['passkey', 'mldsa'], basedOn,
      args: allowanceRuleArgs({ token: t.token, everydaySigner: passkey, policy, params: t.params }), note: `Adds the passkey-only allowance rule for ${SUPPORTED_ASSETS[t.token]?.symbol ?? t.token} (policy v${v}).` });
    break;
  }
  return steps;
}

/**
 * Re-inspects the account right before a planned step is sent and throws if its rules changed since the plan
 * was made (step.basedOn). Use it before every step, and always before "tighten". Returns the fresh inspection.
 */
export async function assertPlanCurrent(client, account, step, opts = {}) {
  const fresh = await inspectAccount(client, account, { approvals: false, ...opts });
  if (!fresh.supported || fresh.fingerprint !== step.basedOn)
    throw new Error(`the account's rules changed since this ${step.step} step was planned: inspect again and re-plan`);
  // Budgets change with every payment, not only with rules: re-check the reset guard on fresh data.
  if (step.guard?.removes) assertNoBudgetReset(fresh, step.guard.removes);
  // After a removal the old budget is gone: its spend events are the only record left (closes the race between
  // the last budget check and the removal landing).
  if (step.guard?.noRecentSpends) await assertNoRecentSpends(client, step.guard.noRecentSpends, account, step.guard.token ? { token: step.guard.token } : {});
  return fresh;
}

/**
 * Checks test evidence against the chain: the transaction succeeded, was authorized by `account` under exactly
 * [ruleId], and carried signatures from exactly the evidence's signer keys. Throws on any mismatch.
 */
export async function verifyTestEvidence(client, ev) {
  const r = await client.server.getTransaction(ev.hash);
  if (r.status !== 'SUCCESS') throw new Error(`test transaction ${ev.hash} is ${r.status}`);
  const env = r.envelopeXdr; const tx = env.switch().name === 'envelopeTypeTx' ? env.v1().tx() : env.feeBump().tx().innerTx().v1().tx();
  const op = tx.operations()[0].body().invokeHostFunctionOp();
  const entry = op.auth().find((a) => a.credentials().switch().name === 'sorobanCredentialsAddress' && Address.fromScAddress(a.credentials().address().address()).toString() === ev.account);
  if (!entry) throw new Error('the test transaction was not authorized by this account');
  const sig = entry.credentials().address().signature().map();
  const get = (k) => sig.find((e) => e.key().sym().toString() === k).val();
  const ids = get('context_rule_ids').vec().map((v) => v.u32());
  const keys = get('signers').map().map((e) => hex(new Uint8Array(e.key().vec()[2].bytes()))).sort();
  if (json(ids) !== json([ev.ruleId])) throw new Error(`the test used rule(s) ${ids.join(',')}, not ${ev.ruleId}`);
  if (json(keys) !== json([...ev.signerKeys].sort())) throw new Error('the test was signed by different keys');
  return true;
}

/** Test helper: a signer whose signature has one flipped byte (must be refused on-chain). */
export function corruptSigner(signer) {
  return { ...signer, kind: `${signer.kind} (corrupted)`, async sign(d) { const s = await signer.sign(d); const c = concat(s); c[c.length - 1] ^= 1; return c; } };
}

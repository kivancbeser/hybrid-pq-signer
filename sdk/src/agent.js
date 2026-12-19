// EXPERIMENTAL (v0.3.0, unaudited). Delegated AI-agent spending: parameter encoding, planners and a
// read-only simulator that mirrors contracts/agent-policy (experimental testnet deployment: AGENT_TESTNET).
// Nothing here signs or submits; readAgentStatus / readAgentState only read.
import { xdr, nativeToScVal, scValToNative, Address } from '@stellar/stellar-sdk';
import { addr, u32, struct, signerScVal } from './core.js';

export const AGENT_POLICY_VERSION = 7;
export const AGENT_LIMITS = { maxTokens: 4, maxRecipients: 16, maxDelegationSeconds: 30 * 86_400, maxPriceAge: 3600, maxHistory: 64, maxAgentSpends: 16, maxAgents: 4, windowSeconds: 86_400 };

export const AGENT_ERRORS = {
  5200: 'NotInstalled', 5201: 'AlreadyInstalled', 5202: 'InvalidParams', 5203: 'RuleScope', 5204: 'PoolLimitMismatch',
  5205: 'NotAllowed', 5206: 'MissingSigner', 5207: 'PriceUnavailable', 5208: 'InvalidPrice', 5209: 'StalePrice',
  5210: 'PriceOutOfBounds', 5211: 'TokenNotAllowed', 5212: 'RecipientNotAllowed', 5213: 'PerTxLimitExceeded',
  5214: 'AgentDailyLimitExceeded', 5215: 'AgentUnitLimitExceeded', 5216: 'PoolLimitExceeded', 5217: 'HistoryFull',
  5218: 'Overflow', 5219: 'NegativeAmount', 5220: 'Expired', 5221: 'Revoked', 5222: 'Suspended', 5223: 'MissingValidUntil', 5224: 'PerTxUnitLimitExceeded', 5225: 'UnboundSigner', 5226: 'InvalidKeyData', 5228: 'WrongRule', 5229: 'HistoryUnavailable', 5227: 'TooManyAgents',
};
const CODE = Object.fromEntries(Object.entries(AGENT_ERRORS).map(([k, v]) => [v, Number(k)]));

/** Refusals the owner can still authorize with the hybrid rule (human escalation). */
const ESCALATE = new Set(['TokenNotAllowed', 'RecipientNotAllowed', 'PerTxLimitExceeded', 'PerTxUnitLimitExceeded', 'AgentDailyLimitExceeded', 'AgentUnitLimitExceeded', 'PoolLimitExceeded', 'HistoryFull', 'HistoryUnavailable']);

const toUnits = (x, decimals) => {
  const s = String(x);
  if (!/^-?\d+(\.\d+)?$/.test(s)) throw new Error(`not a decimal number: ${s}`);
  const neg = s.startsWith('-');
  const [i, f = ''] = s.replace('-', '').split('.');
  if (f.length > decimals) throw new Error(`${x} has more than ${decimals} decimals`);
  const v = BigInt(i + f.padEnd(decimals, '0'));
  return neg ? -v : v;
};
const fromUnits = (v, decimals) => Number(v) / 10 ** decimals;
const asset = (a) => (Array.isArray(a) ? a : ['Other', a]);

/**
 * Install parameters for the agent policy (ScVal). Amounts are decimal strings or numbers in whole
 * tokens / USD. `expiresAt` is a ledger timestamp (seconds).
 */
export function agentParams({ oracle, maxPriceAge = 900, tokens, recipients, maxPerTxUsd, dailyLimitUsd, poolLimitUsd, expiresAt }) {
  const tok = tokens.map((t) => {
    const a = asset(t.asset);
    const d = t.decimals ?? 7;
    return struct({
      asset: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(a[0]), a[0] === 'Other' ? xdr.ScVal.scvSymbol(a[1]) : addr(a[1])]),
      daily_units: nativeToScVal(toUnits(t.dailyUnits, d), { type: 'i128' }),
      decimals: u32(d),
      max_per_tx_units: nativeToScVal(toUnits(t.maxPerTxUnits, d), { type: 'i128' }),
      max_price_usd: nativeToScVal(toUnits(t.priceBandUsd[1], 7), { type: 'i128' }),
      min_price_usd: nativeToScVal(toUnits(t.priceBandUsd[0], 7), { type: 'i128' }),
      token: addr(t.token),
    });
  });
  return struct({
    daily_limit_usd: nativeToScVal(toUnits(dailyLimitUsd, 7), { type: 'i128' }),
    expires_at: nativeToScVal(BigInt(expiresAt), { type: 'u64' }),
    max_per_tx_usd: nativeToScVal(toUnits(maxPerTxUsd, 7), { type: 'i128' }),
    max_price_age: nativeToScVal(maxPriceAge, { type: 'u64' }),
    oracle: addr(oracle),
    pool_limit_usd: nativeToScVal(toUnits(poolLimitUsd, 7), { type: 'i128' }),
    recipients: xdr.ScVal.scvVec(recipients.map(addr)),
    tokens: xdr.ScVal.scvVec(tok),
  });
}

/** Off-chain mirror of the contract's install validation. Returns a list of problems (empty = valid). */
export function validateAgentConfig(c, now = Math.floor(Date.now() / 1000)) {
  const p = [];
  const n = (x) => Number(x);
  if (!c.tokens?.length || c.tokens.length > AGENT_LIMITS.maxTokens) p.push(`1 to ${AGENT_LIMITS.maxTokens} tokens`);
  if (!c.recipients?.length || c.recipients.length > AGENT_LIMITS.maxRecipients) p.push(`1 to ${AGENT_LIMITS.maxRecipients} recipients`);
  if (new Set(c.recipients ?? []).size !== (c.recipients ?? []).length) p.push('duplicate recipient');
  if (new Set((c.tokens ?? []).map((t) => t.token)).size !== (c.tokens ?? []).length) p.push('duplicate token');
  if (!(n(c.maxPerTxUsd) > 0)) p.push('per-transaction USD cap must be > 0');
  if (n(c.dailyLimitUsd) < n(c.maxPerTxUsd)) p.push('agent daily USD limit must be >= per-transaction cap');
  if (n(c.poolLimitUsd) < n(c.dailyLimitUsd)) p.push('shared pool must be >= agent daily limit');
  const age = c.maxPriceAge ?? 900;
  if (age < 1 || age > AGENT_LIMITS.maxPriceAge) p.push('max price age must be 1..3600 s');
  if (!(c.expiresAt > now)) p.push('expiry must be in the future');
  else if (c.expiresAt - now > AGENT_LIMITS.maxDelegationSeconds) p.push('expiry at most 30 days ahead');
  for (const t of c.tokens ?? []) {
    if (!(n(t.maxPerTxUnits) > 0) || n(t.dailyUnits) < n(t.maxPerTxUnits)) p.push(`${t.symbol ?? t.token}: per-tx units > 0 and daily >= per-tx`);
    if (!(n(t.priceBandUsd?.[0]) > 0) || n(t.priceBandUsd[0]) > n(t.priceBandUsd[1])) p.push(`${t.symbol ?? t.token}: price band 0 < min <= max`);
  }
  return p;
}

/** USD (7 decimals) for `amount` smallest units, rounded up, as the contract computes it. */
export function agentUsdValue(amountUnits, tokenDecimals, priceRaw, oracleDecimals) {
  const raw = amountUnits * priceRaw;
  const exp = tokenDecimals + oracleDecimals - 7;
  if (exp >= 0) {
    const d = 10n ** BigInt(exp);
    return raw / d + (raw % d === 0n ? 0n : 1n);
  }
  return raw * 10n ** BigInt(-exp);
}

/**
 * READ-ONLY policy simulator. Explains whether a hypothetical agent payment would be allowed by the
 * agent rule, refused, or would need the owner's hybrid (passkey + ML-DSA) authorization instead.
 * Mirrors contracts/agent-policy check by check, in the same order. It is a model: the chain decides.
 *
 * state = { now, suspended, oracleDecimals = 14, maxPriceAge,
 *           agent: { revoked, expiresAt, maxPerTxUsd, dailyLimitUsd, recipients[], spentUsd24h,
 *                    tokens: { [token]: { symbol, decimals, maxPerTxUnits, dailyUnits, priceBandUsd:[lo,hi], spentUnits24h } },
 *                    historyLen },
 *           pool: { limitUsd, spentUsd24h, historyLen },
 *           prices: { [token]: { price: '0.10', timestamp } } }
 * payment = { token, to, amount, fn = 'transfer', from = 'account' }
 */
export function simulateAgentPayment(state, payment) {
  const checks = [];
  const od = state.oracleDecimals ?? 14;
  const age = BigInt(state.maxPriceAge ?? 900);
  const now = BigInt(state.now);
  const a = state.agent;
  let failed = null;
  const check = (name, ok, detail, error) => {
    checks.push({ check: name, ok, detail });
    if (!ok && !failed) failed = error;
    return ok;
  };
  const result = (extra = {}) => {
    const decision = !failed ? 'allow' : ESCALATE.has(failed) ? 'needs-human' : 'reject';
    const why = !failed ? 'The agent rule can sign this payment alone; it is recorded against the agent and pool budgets.'
      : decision === 'needs-human' ? 'The agent rule refuses it. The owner can still approve it with passkey + ML-DSA (hybrid rule); that payment does not use agent budgets.'
      : ['Suspended', 'Revoked', 'Expired'].includes(failed) ? 'The agent is disabled. Only the owner (hybrid rule) can pay or re-enable it.'
      : ['StalePrice', 'PriceUnavailable', 'InvalidPrice', 'PriceOutOfBounds'].includes(failed) ? 'Price check failed closed. Retry when the oracle reports a fresh price inside the band.'
      : 'Refused: the agent rule only allows plain transfers from this account.';
    return { decision, error: failed, code: failed ? CODE[failed] : null, why, checks, simulated: true, ...extra };
  };

  check('agent not revoked', !a.revoked, a.revoked ? 'revoked' : 'active', 'Revoked');
  check('account not suspended', !state.suspended, state.suspended ? 'suspend() is active for every agent' : 'not suspended', 'Suspended');
  check('delegation not expired', now < BigInt(a.expiresAt), `expires ${new Date(Number(a.expiresAt) * 1000).toISOString()}`, 'Expired');
  const fn = payment.fn ?? 'transfer';
  // Same order as the contract: function name, token, then `from`.
  check('plain transfer', fn === 'transfer', fn, 'NotAllowed');
  const t = a.tokens[payment.token];
  if (!check('token allowed', !!t, t ? t.symbol ?? payment.token : `${payment.token} is not on the token list`, 'TokenNotAllowed')) return result();
  check('paid from this account', (payment.from ?? 'account') === 'account', payment.from && payment.from !== 'account' ? 'from another address' : 'from the account', 'NotAllowed');
  // Contract order inside parse_transfer: `to` must be a plain address (muxed M… refused), then the amount.
  if (!check('plain recipient address', !/^M/.test(payment.to ?? ''), /^M/.test(payment.to ?? '') ? 'muxed addresses are refused' : 'plain address', 'NotAllowed')) return result();
  let units;
  try { units = toUnits(payment.amount, t.decimals); } catch (e) { check('amount', false, e.message, 'NotAllowed'); return result(); }
  if (!check('amount not negative', units >= 0n, String(payment.amount), 'NegativeAmount')) return result();
  check('recipient allowed', a.recipients.includes(payment.to), a.recipients.includes(payment.to) ? 'on the allow-list' : 'not on the allow-list', 'RecipientNotAllowed');
  if (units === 0n) return result({ usd: 0 });
  const maxTx = toUnits(t.maxPerTxUnits, t.decimals);
  check('per-transaction unit cap', units <= maxTx, `${payment.amount} of max ${t.maxPerTxUnits} ${t.symbol ?? ''}`.trim(), 'PerTxUnitLimitExceeded');

  const pr = state.prices?.[payment.token];
  let usd = null;
  if (!pr) check('oracle price', false, 'no price for this asset', 'PriceUnavailable');
  else {
    const raw = toUnits(pr.price, od);
    const ts = BigInt(pr.timestamp);
    const lo = toUnits(t.priceBandUsd[0], od), hi = toUnits(t.priceBandUsd[1], od);
    const fresh = ts <= now && now - ts <= age;
    if (raw <= 0n) check('oracle price', false, 'price <= 0', 'InvalidPrice');
    else if (!fresh) check('oracle price fresh', false, ts > now ? 'timestamp in the future' : `${now - ts} s old (max ${age} s)`, 'StalePrice');
    else if (raw < lo || raw > hi) check('oracle price inside band', false, `${pr.price} USD outside [${t.priceBandUsd[0]}, ${t.priceBandUsd[1]}]`, 'PriceOutOfBounds');
    else {
      check('oracle price', true, `${pr.price} USD, ${now - ts} s old`);
      usd = agentUsdValue(units, t.decimals, raw, od);
    }
  }
  if (usd === null) return result();
  const usdN = fromUnits(usd, 7);
  check('per-transaction USD cap', usd <= toUnits(a.maxPerTxUsd, 7), `${usdN} of max ${a.maxPerTxUsd} USD`, 'PerTxLimitExceeded');
  if (state.historyAvailable === false) { check('spending record', false, 'missing; refused until 24 h after the last payment', 'HistoryUnavailable'); return result({ usd: usdN }); } // v8 only
  const uSpent = toUnits(t.spentUnits24h ?? 0, t.decimals);
  check('agent 24 h units', uSpent + units <= toUnits(t.dailyUnits, t.decimals), `${fromUnits(uSpent + units, t.decimals)} of ${t.dailyUnits}`, 'AgentUnitLimitExceeded');
  const aSpent = toUnits(a.spentUsd24h ?? 0, 7);
  check('agent 24 h USD', aSpent + usd <= toUnits(a.dailyLimitUsd, 7), `${fromUnits(aSpent + usd, 7)} of ${a.dailyLimitUsd} USD`, 'AgentDailyLimitExceeded');
  const pSpent = toUnits(state.pool.spentUsd24h ?? 0, 7);
  check('shared pool 24 h USD', pSpent + usd <= toUnits(state.pool.limitUsd, 7), `${fromUnits(pSpent + usd, 7)} of ${state.pool.limitUsd} USD (all agents)`, 'PoolLimitExceeded');
  const agentFull = (a.historyLen ?? 0) >= AGENT_LIMITS.maxAgentSpends;
  const full = agentFull || Math.max(t.historyLen ?? 0, state.pool.historyLen ?? 0) >= AGENT_LIMITS.maxHistory;
  check('history space', !full, agentFull ? '16 spends by this agent in the last 24 h' : full ? '64 spends in the last 24 h' : 'ok', 'HistoryFull');
  return result({ usd: usdN, after: failed ? null : { agentSpentUsd: fromUnits(aSpent + usd, 7), poolSpentUsd: fromUnits(pSpent + usd, 7), unitsSpent: fromUnits(uSpent + units, t.decimals) } });
}

/**
 * Key data for the policy-bound agent verifier (review F2 fix): ed25519 public key (32 bytes) ||
 * context rule id (u32 BE) || XDR of the smart account address. The key verifies only while the agent
 * policy has this (account, rule) installed and not revoked, so detaching the policy kills the key.
 * `ruleId` must be the id the new rule will get: use nextContextRuleId (simulation), never the rule count
 * (OZ ids keep increasing after removals). agent-policy refuses a key bound to any other (account, rule).
 */
export function boundAgentKeyData({ publicKey, ruleId, account }) {
  const pk = Uint8Array.from(publicKey ?? []);
  if (pk.length !== 32) throw new Error('agent public key: 32 bytes (ed25519)');
  if (!Number.isInteger(ruleId) || ruleId < 0 || ruleId > 0xffffffff) throw new Error('ruleId: u32');
  if (!/^C[A-Z2-7]{55}$/.test(account ?? '')) throw new Error('account: smart account C… address');
  const rid = new Uint8Array(4); new DataView(rid.buffer).setUint32(0, ruleId, false);
  const acc = new Uint8Array(addr(account).toXDR());
  const out = new Uint8Array(36 + acc.length); out.set(pk, 0); out.set(rid, 32); out.set(acc, 36);
  return out;
}

/** Splits bound key data back into its parts (for scanners and UIs). Returns null if malformed. */
export function parseBoundAgentKeyData(keyData) {
  const b = Uint8Array.from(keyData ?? []);
  if (b.length < 44) return null;
  try {
    const account = Address.fromScVal(xdr.ScVal.fromXDR(btoa(String.fromCharCode(...b.slice(36))), 'base64')).toString();
    return { publicKey: b.slice(0, 32), ruleId: new DataView(b.buffer, b.byteOffset).getUint32(32, false), account };
  } catch { return null; }
}

const EMERGENCY_ACTIONS = new Set(['suspend', 'revoke']);

/**
 * Review F10: the passkey-only emergency call. Returns exactly one call on agent-brake, to be
 * signed by the PASSKEY ALONE on the emergency rule (OZ refuses any extra signer that is not in the
 * selected rule). On-chain guarantee: the emergency rule can reach only agent-brake, whose only functions
 * are `suspend` (all agents) and `revoke` (one agent rule, permanent). Nothing here can move funds,
 * change signers or grant authority.
 * Restoring (`resume`) is not offered: it needs the admin (hybrid) rule.
 */
export function planEmergencyCall({ agentBrake, agentPolicy, account, emergencyRuleId, action, agentRuleId }) {
  if (!agentBrake) throw Object.assign(new Error('agentBrake required (v5: emergency calls go to agent-brake, never to agent-policy)'), { code: 'EMERGENCY_CONFIG_UNSUPPORTED' });
  if (!EMERGENCY_ACTIONS.has(action)) throw Object.assign(new Error(`emergency action must be suspend or revoke, not ${action}`), { code: 'EMERGENCY_ACTION_NOT_ALLOWED' });
  if (!Number.isInteger(emergencyRuleId) || emergencyRuleId < 0) throw new Error('emergencyRuleId required');
  if (action === 'revoke' && (!Number.isInteger(agentRuleId) || agentRuleId < 0)) throw new Error('agentRuleId required for revoke');
  const args = action === 'suspend' ? [addr(account)] : [addr(account), u32(agentRuleId)];
  return {
    experimental: true, contractId: agentBrake, fn: action, args, ruleIds: [emergencyRuleId], signers: ['passkey'],
    confirm: action === 'suspend'
      ? 'Suspend ALL agents of this account now. Agents cannot pay until the owner resumes them with passkey + ML-DSA.'
      : `Revoke agent rule ${agentRuleId} permanently. Re-enabling it needs a new rule added with passkey + ML-DSA.`,
  };
}

/** Restoring agents after an emergency: admin (hybrid) rule only. */
export function planResumeAgents({ agentPolicy, account, adminRuleId = 0 }) {
  return { experimental: true, contractId: agentPolicy, fn: 'resume', args: [addr(account)], ruleIds: [adminRuleId], signers: ['passkey', 'ml-dsa'] };
}

/**
 * The id OZ will give the next context rule: simulates add_context_rule (nothing is signed or sent) and
 * reads the returned rule id. OZ ids come from a counter that never decreases, so the rule COUNT is wrong
 * after any removal (review N1). `probeAddress`: any G… address (used only inside the simulation).
 */
export async function nextContextRuleId(client, account, probeAddress = 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J') {
  const probe = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Delegated'), addr(probeAddress)]);
  const r = await client.view(account, 'add_context_rule', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString('id-probe'), xdr.ScVal.scvVoid(), xdr.ScVal.scvVec([probe]), xdr.ScVal.scvMap([])]);
  const id = Number(r.id);
  if (!Number.isInteger(id) || id < 0) throw new Error('could not determine the next context rule id');
  return id;
}

/**
 * Plan for adding an agent rule. Signed by the account's admin (hybrid) rule. The agent receives only
 * its own key; its rule is `Default` scoped, so every call it authorizes goes through the policy,
 * which accepts plain transfers only. `validUntilLedger` is required by the policy.
 */
/**
 * agent-policy signature (v6 and later): `ed25519 sig (64) || signature_payload (32) || context_rule_ids (u32 BE)`.
 * The contract recomputes the OpenZeppelin auth digest from these and requires every rule id to be the key's
 * own bound rule, so a copy of the key on another rule never verifies. Pass `sign(digest)` from the agent's key.
 */
export function agentSignature(sig64, signaturePayload, ruleIds) {
  if (!(sig64 instanceof Uint8Array) || sig64.length !== 64) throw new Error('agent signature must be 64 bytes');
  if (!(signaturePayload instanceof Uint8Array) || signaturePayload.length !== 32) throw new Error('signature payload must be 32 bytes');
  if (!Array.isArray(ruleIds) || ruleIds.length < 1 || ruleIds.length > 8 || !ruleIds.every((x) => Number.isInteger(x) && x >= 0 && x <= 0xffffffff)) throw new Error('1..8 rule ids required');
  const out = new Uint8Array(96 + 4 * ruleIds.length);
  out.set(sig64, 0); out.set(signaturePayload, 64);
  ruleIds.forEach((id, i) => new DataView(out.buffer).setUint32(96 + 4 * i, id, false));
  return out;
}

/**
 * An agent signer for the SDK client: holds only the agent's own ed25519 signing function (never an owner key).
 * Refuses to sign for any rule other than its bound one (the contract enforces the same).
 */
export function agentSigner({ verifier, keyData, ruleId, sign }) {
  return { kind: 'agent', ruleId, verifier, keyData, async sign(digest, ctx) {
    if (!ctx?.signaturePayload || !ctx?.ruleIds?.length) throw new Error('agent-policy needs the signature payload and rule ids');
    if (ctx.ruleIds.some((r) => r !== ruleId)) throw Object.assign(new Error(`agent key is bound to rule ${ruleId}; refusing to sign for rules ${ctx.ruleIds.join(',')}`), { code: 'AGENT_WRONG_RULE' });
    return agentSignature(await sign(digest), ctx.signaturePayload, ctx.ruleIds);
  } };
}

export function planAgentDelegation({ agentPolicy, agentSigner, config, validUntilLedger, name = 'agent', now, account, ruleId }) {
  const problems = validateAgentConfig(config, now);
  // Review N1/N2: the agent key must be agent-policy's bound key for exactly (account, ruleId). Both are required
  // (an ambiguous plan is refused): get ruleId from nextContextRuleId(client, account).
  if (account === undefined || ruleId === undefined) throw Object.assign(new Error('account and ruleId are required (use nextContextRuleId)'), { code: 'AGENT_BINDING_REQUIRED' });
  {
    const b = agentSigner.verifier === agentPolicy ? parseBoundAgentKeyData(agentSigner.keyData) : null;
    if (!b || b.account !== account || b.ruleId !== ruleId) throw Object.assign(new Error('agent signer must be agent-policy\'s key bound to this account and the next rule id (use boundAgentKeyData + nextContextRuleId)'), { code: 'UNBOUND_AGENT_SIGNER' });
  }
  if (problems.length) throw Object.assign(new Error(`invalid agent config: ${problems.join('; ')}`), { code: 'INVALID_AGENT_CONFIG', problems });
  if (!Number.isInteger(validUntilLedger) || validUntilLedger <= 0) throw new Error('validUntilLedger (OZ rule expiry) is required');
  if (name.length > 20) throw new Error('rule name: at most 20 characters');
  const args = [
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Default')]), xdr.ScVal.scvString(name),
    u32(validUntilLedger) /* Option<u32>: the value itself, not a vec */,
    xdr.ScVal.scvVec([signerScVal(agentSigner)]),
    xdr.ScVal.scvMap([new xdr.ScMapEntry({ key: addr(agentPolicy), val: agentParams(config) })]),
  ];
  return { experimental: true, steps: [{ kind: 'agent-add', fn: 'add_context_rule', args, authorizedBy: 'admin rule (passkey + ML-DSA)' }] };
}

/**
 * Changing an agent's limits: remove the WHOLE rule, then add a new one (review F2). Never use
 * remove_policy on an agent rule: the rule would keep the agent key with no policy (full control).
 * The shared pool keeps its history on-chain, so this cannot reset the pool. Both steps are signed by
 * the admin rule; run them in this order so there is never a policy-less agent rule.
 */
export function planAgentReplace({ oldRuleId, ...add }) {
  if (!Number.isInteger(oldRuleId) || oldRuleId < 0) throw new Error('oldRuleId required');
  const addPlan = planAgentDelegation(add);
  return { experimental: true, steps: [planAgentRemove({ ruleId: oldRuleId }), ...addPlan.steps] };
}
/** Removing an agent always means removing its whole rule. */
export function planAgentRemove({ ruleId }) {
  if (!Number.isInteger(ruleId) || ruleId < 0) throw new Error('ruleId required');
  return { kind: 'agent-remove', fn: 'remove_context_rule', args: [u32(ruleId)], authorizedBy: 'admin rule (passkey + ML-DSA)' };
}

/**
 * Plan for the optional passkey-only emergency rule (v5): CallContract(agentBrake), passkey only,
 * no policy. The fn-guard form (CallContract(agentPolicy) + fn-guard) is refused: EMERGENCY_CONFIG_UNSUPPORTED.
 */
export function planEmergencyRule({ agentBrake, passkeySigner, name = 'emergency', fnGuardPolicy, agentPolicy }) {
  // v5 (review N3): the passkey-only emergency rule targets the tighten-only agent-brake and carries NO policy.
  // The old fn-guard form (CallContract(agent-policy) + fn-guard) is unsupported: detaching fn-guard let the
  // passkey alone resume agents or raise the pool.
  if (!agentBrake) throw Object.assign(new Error(fnGuardPolicy || agentPolicy
    ? 'unsupported: the fn-guard emergency rule (CallContract(agent-policy)) is no longer offered; pass agentBrake'
    : 'agentBrake required'), { code: 'EMERGENCY_CONFIG_UNSUPPORTED' });
  const args = [
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('CallContract'), addr(agentBrake)]), xdr.ScVal.scvString(name), xdr.ScVal.scvVoid(),
    xdr.ScVal.scvVec([signerScVal(passkeySigner)]),
    xdr.ScVal.scvMap([]),
  ];
  return { experimental: true, steps: [{ kind: 'emergency-add', fn: 'add_context_rule', args, authorizedBy: 'admin rule (passkey + ML-DSA)' }] };
}

/** Who may authorize what (the authorization matrix), for UIs and docs. */
export const AGENT_AUTH_MATRIX = [
  { action: 'Pay within agent limits to an allowed recipient', agent: 'yes', passkey: 'no agent rule (a dual-limit everyday rule may allow small payments)', hybrid: 'yes', enforcedBy: 'on-chain: agent-policy (experimental testnet deployment, unaudited)' },
  { action: 'Pay above limits / new recipient / other token', agent: 'no', passkey: 'no', hybrid: 'yes (human escalation)', enforcedBy: 'on-chain: agent-policy (experimental testnet deployment, unaudited)' },
  { action: 'Suspend all agents', agent: 'no', passkey: 'yes, via emergency rule (agent-brake)', hybrid: 'yes', enforcedBy: 'on-chain: agent-brake + agent-policy v7 (experimental testnet deployment, unaudited)' },
  { action: 'Revoke one agent', agent: 'no', passkey: 'yes, via emergency rule (agent-brake)', hybrid: 'yes', enforcedBy: 'on-chain: agent-brake + agent-policy v7 (experimental testnet deployment, unaudited)' },
  { action: 'Resume agents', agent: 'no', passkey: 'no', hybrid: 'yes', enforcedBy: 'on-chain: the emergency rule only reaches agent-brake, which has no resume; resume is on agent-policy and needs the admin rule (experimental testnet deployment, unaudited)' },
  { action: 'Add / remove agent, change limits, extend expiry', agent: 'no', passkey: 'no', hybrid: 'yes', enforcedBy: 'on-chain (OZ admin rule, deployed in v0.2)' },
  { action: 'Detach agent-policy from an agent rule (remove_policy)', agent: 'no', passkey: 'no', hybrid: 'allowed but pointless: replace the whole rule instead (planAgentReplace)', enforcedBy: 'on-chain (agent-policy v4+, experimental testnet deployment, unaudited): every agent key is bound to its rule and stops verifying once the policy is detached; install refuses unbound keys' },
  { action: 'Approve a spender (allowance)', agent: 'no', passkey: 'no', hybrid: 'yes', enforcedBy: 'on-chain; existing approvals bypass every policy (scanner reports them)' },
];

/** Reads one agent's on-chain status (read-only). */
export async function readAgentStatus(client, agentPolicy, account, contextRuleId) {
  const s = await client.view(agentPolicy, 'status', [addr(account), u32(contextRuleId)]);
  const usd = (x) => Number(x) / 1e7;
  return { revoked: s.revoked, expired: s.expired, suspended: s.suspended, expiresAt: Number(s.expires_at),
    spentUsd24h: usd(s.spent_usd_24h), remainingUsd: usd(s.remaining_usd), poolSpentUsd24h: usd(s.pool_spent_usd_24h), poolRemainingUsd: usd(s.pool_remaining_usd) };
}

/** Testnet deployment of the EXPERIMENTAL v0.3.0 contracts (new addresses; see deployments/testnet-v030-exp.json). */
export const AGENT_TESTNET = {
  network: 'testnet',
  // agent-policy v7: its own agent-key verifier (N1) whose signatures are bound to the key's own rule (v6),
  // no extra contract event on payments, so x402 facilitators accept them (v7),
  // obeys agent-brake (N3), max 4 agents (N4).
  // Experimental testnet deployment, unaudited.
  agentPolicy: 'CD775F3BRGMWAILJBRPFEDF4ZFXKJZOAHQ5EFZS7VFFO3KEQXYZTOPML',
  agentBrake: 'CC772AEVOPQUJYL7KWT5RFF24BRTMCLIR47DKRXMUERP6MUMDBHOCM4Y',
  // Earlier version that is still recognised when scanning accounts created with v0.3.0-alpha.1 (same checks).
  agentPolicyV6: 'CCVIARDN7RA7IUEIQOZLEYPYDZC4RVXCRXNMI7KL2M2YULSQOCX2NKXF',
  fnGuardPolicy: 'CBKGOHKHP73RYSM454KJH4QEYSK7CX6WOFZA22KSYHVDP22W32KALM2O',
  note: 'fnGuardPolicy kept deployed but its emergency form is unsupported (N3). Superseded: agent-policy v6 CCVIARDN…, v5 CAQFHQ3C…, v4 CAC3EH72…, v3 CD7CY6U5…, agent-verifier CAMWX6LD… (deployments/testnet-v030-exp.json)',
};

const dec = (v, d) => { const s = BigInt(v).toString().padStart(d + 1, '0'); return `${s.slice(0, -d)}.${s.slice(-d)}`.replace(/^(-?)0+(\d)/, '$1$2'); };

/**
 * Reads everything simulateAgentPayment needs from the chain (read-only): the agent's configuration,
 * its status, the shared pool and live oracle prices. Caveat returned with the state: per-token unit
 * spend and the agent's own spend count are not exposed by a view, so the simulator sees 0 for them
 * (the chain still enforces them).
 */
/** Entries of a spend history that still count at `now` (seconds): the same rule as `evict` in the contract. */
export function liveHistory(history, now) {
  const h = (history ?? []).filter((s) => Number(s.timestamp) > now - AGENT_LIMITS.windowSeconds);
  return { count: h.length, spent: h.reduce((t, s) => t + BigInt(s.value), 0n), nextFreeAt: h.length ? Math.min(...h.map((s) => Number(s.timestamp))) + AGENT_LIMITS.windowSeconds : null };
}
/** How many more payments can be recorded now. This is a count, separate from the USD budget. */
export function agentCapacity(state) {
  const left = (used, max) => Math.max(0, max - used), agentUsed = state.agent.historyLen, poolUsed = state.pool.historyLen;
  if (agentUsed == null) return { agentUsed: null, agentLeft: null, poolUsed, poolLeft: left(poolUsed, AGENT_LIMITS.maxHistory), nextFreeAt: null };
  const agentLeft = left(agentUsed, AGENT_LIMITS.maxAgentSpends), poolLeft = left(poolUsed, AGENT_LIMITS.maxHistory);
  return { agentUsed, agentLeft, poolUsed, poolLeft, paymentsLeft: Math.min(agentLeft, poolLeft), nextFreeAt: agentLeft <= poolLeft ? state.agent.nextFreeAt : state.pool.nextFreeAt };
}

export async function readAgentState(client, agentPolicy, account, contextRuleId) {
  const [cfg, st, pool] = await Promise.all([
    client.view(agentPolicy, 'get_agent', [addr(account), u32(contextRuleId)]),
    client.view(agentPolicy, 'status', [addr(account), u32(contextRuleId)]),
    client.view(agentPolicy, 'get_pool', [addr(account)]),
  ]);
  const p = cfg.params;
  const oracleDecimals = Number(await client.view(p.oracle, 'decimals', []));
  const tokens = {}, prices = {};
  for (const t of p.tokens) {
    const token = String(t.token);
    tokens[token] = { symbol: Array.isArray(t.asset) ? String(t.asset[1]) : token, decimals: Number(t.decimals),
      maxPerTxUnits: dec(t.max_per_tx_units, Number(t.decimals)), dailyUnits: dec(t.daily_units, Number(t.decimals)),
      priceBandUsd: [dec(t.min_price_usd, 7), dec(t.max_price_usd, 7)], spentUnits24h: '0', historyLen: 0 };
    const pr = await client.view(p.oracle, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(t.asset[0]), t.asset[0] === 'Other' ? xdr.ScVal.scvSymbol(String(t.asset[1])) : addr(String(t.asset[1]))])]).catch(() => null);
    if (pr) prices[token] = { price: dec(pr.price, oracleDecimals), timestamp: Number(pr.timestamp) };
  }
  const now = Math.floor(Date.now() / 1000), poolNow = liveHistory(pool.history, now);
  // The contract has no view for the agent's own counters, so its storage entries are read directly (read-only).
  let exact = true, usdNow = null;
  const entry = async (...k) => { const r = await client.server.getContractData(agentPolicy, xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(k[0]), ...k.slice(1)])); return scValToNative(r.val.contractData().val()); };
  try {
    const [usd, ...units] = await Promise.all([entry('AgentUsd', addr(account), u32(contextRuleId)), ...p.tokens.map((t) => entry('AgentUnits', addr(account), u32(contextRuleId), addr(String(t.token))))]);
    usdNow = liveHistory(usd.history, now);
    p.tokens.forEach((t, i) => { const h = liveHistory(units[i].history, now); Object.assign(tokens[String(t.token)], { spentUnits24h: dec(h.spent, Number(t.decimals)), historyLen: h.count }); });
  } catch {
    // agent-policy v8 (experimental, not deployed) keeps one shared list instead and has a view for it
    try {
      const all = (await client.view(agentPolicy, 'get_spends', [addr(account)])).filter((x) => Number(x.context_rule_id) === contextRuleId);
      usdNow = liveHistory(all.map((x) => ({ timestamp: x.timestamp, value: x.usd })), now);
      p.tokens.forEach((t, i) => { const h = liveHistory(all.filter((x) => Number(x.token_index) === i).map((x) => ({ timestamp: x.timestamp, value: x.units })), now); Object.assign(tokens[String(t.token)], { spentUnits24h: dec(h.spent, Number(t.decimals)), historyLen: h.count }); });
    } catch { exact = false; usdNow = null; }
  }
  if (!exact) { for (const t of Object.values(tokens)) { t.spentUnits24h = '0'; t.historyLen = 0; } }
  if (st.history_available === false) { exact = false; usdNow = null; } // v8: the chain refuses every agent payment until the missing records cannot matter
  return {
    now, historyAvailable: st.history_available !== false, suspended: st.suspended, maxPriceAge: Number(p.max_price_age), oracleDecimals,
    agent: { revoked: st.revoked, expiresAt: Number(p.expires_at), maxPerTxUsd: dec(p.max_per_tx_usd, 7), dailyLimitUsd: dec(p.daily_limit_usd, 7),
      spentUsd24h: dec(st.spent_usd_24h, 7), recipients: p.recipients.map(String), historyLen: usdNow?.count ?? null, nextFreeAt: usdNow?.nextFreeAt ?? null, tokens },
    pool: { limitUsd: dec(pool.limit, 7), spentUsd24h: dec(pool.spent, 7), historyLen: poolNow.count, nextFreeAt: poolNow.nextFreeAt, agents: Number(pool.agents) },
    prices, oracle: String(p.oracle),
    caveat: exact ? 'A model of the on-chain checks at the time of reading. The chain decides.' : 'The per-agent counters could not be read; the simulation treats them as 0. The chain enforces them.',
  };
}

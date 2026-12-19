#!/usr/bin/env node
// EXPERIMENTAL v0.3.0: minimal, local-first MCP server (stdio, JSON-RPC 2.0, newline-delimited).
// No dependencies beyond the SDK itself (no MCP SDK package installed).
//
// Read-only by design. It holds NO keys and cannot sign or submit anything. The only "write-like"
// tool, prepare_payment_request, returns an UNSIGNED description of one exact call and says which
// authorization it needs: the agent's own delegated rule (enforced on-chain by agent-policy) or a
// human passkey + ML-DSA approval of exactly that call.
//
// Network: Stellar TESTNET only. Configuration (environment):
//   HPQ_READ_SOURCE  any existing G… account used as the source of read-only simulations
//   HPQ_AGENT_POLICY agent-policy contract (default: the v0.3.0 testnet deployment)
import { createInterface } from 'node:readline';
import { StrKey } from '@stellar/stellar-sdk';
import { createClient, inspectAccount, simulateAgentPayment, readAgentState, AGENT_AUTH_MATRIX, AGENT_TESTNET, SESSION_TESTNET, TESTNET_CONTRACTS, readPaymentRequired, agentCapacity } from '../src/index.js';

const VERSION = '0.3.0-alpha.5';
const READ_SOURCE = process.env.HPQ_READ_SOURCE ?? 'GDZDQR3Q2BORVFMMROYK7GGN4CJUPU6XNNL7PY2777DS5ONPNG5GFV5J';
const AGENT_POLICY = process.env.HPQ_AGENT_POLICY ?? AGENT_TESTNET.agentPolicy;
let client;
const getClient = () => (client ??= createClient({ readSource: READ_SOURCE }));

// ------------------------------------------------------------------ input validation
class InputError extends Error {}
const isContract = (s) => typeof s === 'string' && s.length === 56 && StrKey.isValidContract(s);
const isAccountId = (s) => typeof s === 'string' && s.length === 56 && StrKey.isValidEd25519PublicKey(s);
const need = (o, k, ok, what) => { if (!ok(o?.[k])) throw new InputError(`${k}: ${what}`); return o[k]; };
const contract = (o, k) => need(o, k, isContract, 'a Stellar contract address (C…)');
const recipient = (o, k) => need(o, k, (s) => isContract(s) || isAccountId(s), 'a Stellar address (G… or C…); muxed M… addresses are refused');
const ruleId = (o, k) => need(o, k, (n) => Number.isInteger(n) && n >= 0 && n <= 0xffffffff, 'a context rule id (u32)');
const amount = (o, k) => need(o, k, (s) => typeof s === 'string' && /^\d{1,15}(\.\d{1,7})?$/.test(s), 'a positive decimal string with at most 7 decimals, e.g. "1.5"');
const TOKENS = { XLM: TESTNET_CONTRACTS.xlm, USDC: TESTNET_CONTRACTS.usdc };
const token = (o, k) => { const v = o?.[k]; if (TOKENS[v]) return TOKENS[v]; if (isContract(v)) return v; throw new InputError(`${k}: "XLM", "USDC" or a token contract address`); };

const SRC = { chain: 'on-chain read (testnet RPC simulation of a view; nothing submitted)', sim: 'simulation (off-chain model of the on-chain checks; the chain decides)', doc: 'documentation (static)' };
const schema = (props, required) => ({ type: 'object', properties: props, required, additionalProperties: false });
const S = { account: { type: 'string', description: 'smart account C… address' }, rule: { type: 'integer', minimum: 0, description: 'agent context rule id' } };

// ------------------------------------------------------------------ tools
const tools = {
  get_oracle_health: {
    description: 'Latest Reflector testnet price for XLM or USDC and its age. Read-only.',
    inputSchema: schema({ asset: { type: 'string', enum: ['XLM', 'USDC'] } }, ['asset']),
    async run(a) {
      const asset = need(a, 'asset', (s) => s === 'XLM' || s === 'USDC', '"XLM" or "USDC"');
      const c = getClient();
      const { xdr } = await import('@stellar/stellar-sdk');
      const [p, d] = await Promise.all([c.view(TESTNET_CONTRACTS.reflector, 'lastprice', [xdr.ScVal.scvVec([xdr.ScVal.scvSymbol('Other'), xdr.ScVal.scvSymbol(asset)])]), c.view(TESTNET_CONTRACTS.reflector, 'decimals', [])]);
      if (!p) return { source: SRC.chain, oracle: TESTNET_CONTRACTS.reflector, asset, available: false };
      const age = Math.floor(Date.now() / 1000) - Number(p.timestamp);
      return { source: SRC.chain, oracle: TESTNET_CONTRACTS.reflector, asset, priceUsd: Number(p.price) / 10 ** Number(d), ageSeconds: age, fresh: age >= 0 && age <= 900 };
    },
  },
  inspect_account_security: {
    description: 'Scan a smart account\'s authorization rules (which signers and policies can authorize what). Never reports "protected" when evidence is incomplete. Read-only.',
    inputSchema: schema({ account: S.account }, ['account']),
    async run(a) {
      const i = await inspectAccount(getClient(), contract(a, 'account'), { mode: 'quick', approvals: false });
      if (!i.supported) return { source: SRC.chain, supported: false, reason: i.reason };
      return { source: SRC.chain, overall: i.scan.status, authorization: i.scan.authorization, note: 'quick mode: token approvals were not assessed, so the overall result is at best "partial"',
        rules: i.scan.results.map((r) => ({ id: r.rule.id, name: r.rule.name, level: r.level, reason: r.reason })) };
    },
  },
  inspect_agent_permissions: {
    description: 'Delegated agent permission of one rule: limits, allowed recipients and tokens, expiry, revocation, suspension and remaining budgets (experimental agent-policy). Read-only.',
    inputSchema: schema({ account: S.account, rule_id: S.rule }, ['account', 'rule_id']),
    async run(a) {
      const st = await readAgentState(getClient(), AGENT_POLICY, contract(a, 'account'), ruleId(a, 'rule_id'));
      return { source: SRC.chain, agentPolicy: AGENT_POLICY, experimental: true, ...st };
    },
  },
  get_remaining_budget: {
    description: 'Remaining 24 h USD budget of one agent and of the shared agent pool, and how many more payments can be recorded. Read-only.',
    inputSchema: schema({ account: S.account, rule_id: S.rule }, ['account', 'rule_id']),
    async run(a) {
      const st = await readAgentState(getClient(), AGENT_POLICY, contract(a, 'account'), ruleId(a, 'rule_id'));
      const rem = (l, s) => Math.max(0, Number(l) - Number(s));
      return { source: SRC.chain, experimental: true, agentRemainingUsd: rem(st.agent.dailyLimitUsd, st.agent.spentUsd24h), poolRemainingUsd: rem(st.pool.limitUsd, st.pool.spentUsd24h),
        suspended: st.suspended, revoked: st.agent.revoked, expired: st.now >= st.agent.expiresAt, payments: { ...agentCapacity(st), note: 'A count of payments per rolling 24 h, separate from the USD budget.' } };
    },
  },
  simulate_payment: {
    description: 'Would this agent payment be allowed, need a human (passkey + ML-DSA) approval, or be rejected? Uses live chain state and models the checks of agent-policy. A model only: per-entry spend counts are not read, so the chain may still refuse (see caveat).',
    inputSchema: schema({ account: S.account, rule_id: S.rule, token: { type: 'string' }, to: { type: 'string' }, amount: { type: 'string' } }, ['account', 'rule_id', 'token', 'to', 'amount']),
    async run(a) {
      const tok = token(a, 'token'), to = recipient(a, 'to'), amt = amount(a, 'amount');
      const st = await readAgentState(getClient(), AGENT_POLICY, contract(a, 'account'), ruleId(a, 'rule_id'));
      const r = simulateAgentPayment(st, { token: tok, to, amount: amt });
      return { source: SRC.sim, experimental: true, decision: r.decision, error: r.error ?? null, code: r.code ?? null, usd: r.usd ?? null, checks: r.checks, caveat: st.caveat };
    },
  },
  explain_authorization: {
    description: 'Which signatures each kind of action needs (agent key, passkey alone, or passkey + ML-DSA) and what enforces it.',
    inputSchema: schema({}, []),
    async run() { return { source: SRC.doc, matrix: AGENT_AUTH_MATRIX }; },
  },
  prepare_payment_request: {
    description: 'Describe ONE exact token transfer from the smart account and the authorization it needs. Returns an unsigned request only: this server holds no keys and never signs or submits.',
    inputSchema: schema({ account: S.account, rule_id: S.rule, token: { type: 'string' }, to: { type: 'string' }, amount: { type: 'string' } }, ['account', 'rule_id', 'token', 'to', 'amount']),
    async run(a) {
      const acct = contract(a, 'account'), rid = ruleId(a, 'rule_id'), tok = token(a, 'token'), to = recipient(a, 'to'), amt = amount(a, 'amount');
      const st = await readAgentState(getClient(), AGENT_POLICY, acct, rid);
      const sim = simulateAgentPayment(st, { token: tok, to, amount: amt });
      const call = { contract: tok, function: 'transfer', args: { from: acct, to, amount: amt } };
      const base = { source: SRC.sim, signed: false, submitted: false, call, caveat: st.caveat };
      if (sim.decision === 'allow') return { ...base, authorization: { rule: rid, signer: 'the agent\'s own delegated key', enforcedBy: 'agent-policy on-chain (experimental)' }, note: 'The agent signs this exact call with its own key; the chain re-checks every limit.' };
      if (sim.decision === 'needs-human') return { ...base, authorization: { rule: 'admin (hybrid)', signer: 'owner passkey + ML-DSA', reason: `${sim.error} (#${sim.code})` },
        approvalPreview: `Approve exactly: transfer ${amt} of ${tok} from ${acct} to ${to}. This signature authorizes only this call, once (nonce + expiry), not future payments.` };
      return { ...base, authorization: null, rejected: { error: sim.error, code: sim.code }, note: 'Not payable by the agent and not a candidate for escalation.' };
    },
  },
  evaluate_x402_payment: {
    description: 'Read the PAYMENT-REQUIRED header of an HTTP 402 answer (x402 v2, scheme "exact", Stellar testnet) and check its price, asset and payee against one agent\'s on-chain limits. The header is untrusted data. Fetches no URL, signs nothing, pays nothing.',
    inputSchema: schema({ account: S.account, rule_id: S.rule, payment_required: { type: 'string', description: 'value of the PAYMENT-REQUIRED header (base64)' } }, ['account', 'rule_id', 'payment_required']),
    async run(a) {
      const h = need(a, 'payment_required', (s) => typeof s === 'string' && s.length < 16_000 && /^[A-Za-z0-9+/_=-]+$/.test(s), 'the base64 PAYMENT-REQUIRED header');
      let offer;
      try { offer = await readPaymentRequired(new Response(null, { status: 402, headers: { 'PAYMENT-REQUIRED': h } }), SESSION_TESTNET); } catch (e) { throw new InputError(`payment_required: ${e.message}`); }
      const r = offer.requirement;
      const st = await readAgentState(getClient(), AGENT_POLICY, contract(a, 'account'), ruleId(a, 'rule_id'));
      const sim = simulateAgentPayment(st, { token: r.asset, to: r.payTo, amount: offer.amount });
      return { source: SRC.sim, experimental: true, signed: false, submitted: false, terms: { amount: offer.amount, asset: offer.symbol, token: r.asset, payTo: r.payTo, network: r.network, maxTimeoutSeconds: r.maxTimeoutSeconds },
        decision: sim.decision, error: sim.error ?? null, code: sim.code ?? null, checks: sim.checks, caveat: st.caveat,
        next: sim.decision === 'allow' ? 'The agent process can pay with payX402() and its own key; the chain re-checks every limit.' : sim.decision === 'needs-human' ? 'Ask the owner to approve exactly these terms (passkey + ML-DSA). The approval covers one payment.' : 'Do not pay.' };
    },
  },
};

// ------------------------------------------------------------------ JSON-RPC over stdio
const send = (m) => process.stdout.write(JSON.stringify(m) + '\n');
const reply = (id, result) => send({ jsonrpc: '2.0', id, result });
const fail = (id, code, message) => send({ jsonrpc: '2.0', id, error: { code, message } });

async function handle(msg) {
  const { id, method, params } = msg;
  if (method === 'initialize') return reply(id, { protocolVersion: params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'hybrid-pq-signer', version: VERSION },
    instructions: 'Read-only Stellar TESTNET security tools for smart accounts. Holds no keys; cannot sign or submit.' });
  if (method === 'ping') return reply(id, {});
  if (method === 'tools/list') return reply(id, { tools: Object.entries(tools).map(([name, t]) => ({ name, description: t.description, inputSchema: t.inputSchema })) });
  if (method === 'tools/call') {
    const t = Object.hasOwn(tools, params?.name ?? "") ? tools[params.name] : undefined;
    if (!t) return fail(id, -32602, `unknown tool: ${params?.name}`);
    const args = params.arguments ?? {};
    if (typeof args !== 'object' || Array.isArray(args)) return fail(id, -32602, 'arguments must be an object');
    const extra = Object.keys(args).filter((k) => !(k in t.inputSchema.properties));
    try {
      if (extra.length) throw new InputError(`unexpected argument(s): ${extra.join(', ')}`);
      const out = await t.run(args);
      return reply(id, { content: [{ type: 'text', text: JSON.stringify(out, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2) }] });
    } catch (e) {
      return reply(id, { isError: true, content: [{ type: 'text', text: e instanceof InputError ? `invalid input: ${e.message}` : `failed: ${String(e.message ?? e).slice(0, 300)}` }] });
    }
  }
  if (id === undefined) return; // notifications (e.g. notifications/initialized)
  return fail(id, -32601, `method not found: ${method}`);
}

const rl = createInterface({ input: process.stdin });
rl.on('line', (line) => {
  if (!line.trim()) return;
  let msg;
  try { msg = JSON.parse(line); } catch { return fail(null, -32700, 'parse error'); }
  if (line.length > 64_000) return fail(msg?.id ?? null, -32600, 'request too large');
  handle(msg).catch((e) => fail(msg.id ?? null, -32603, String(e.message ?? e)));
});

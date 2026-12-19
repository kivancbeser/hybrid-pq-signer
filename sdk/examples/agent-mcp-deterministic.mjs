// EXPERIMENTAL v0.3.0: a deterministic "agent" that talks to the local MCP server (no LLM, no API key).
// It reads its permissions, then decides for a fixed list of purchase intents whether it may pay
// (agent rule), must ask the human (passkey + ML-DSA), or must refuse. Read-only: it prints UNSIGNED
// requests; nothing is signed or sent. Testnet only.
//
//   node sdk/examples/agent-mcp-deterministic.mjs <smart-account C…> <agent-rule-id> <allowed-recipient G…>
import { spawn } from 'node:child_process';

const [account, ruleArg, shop] = process.argv.slice(2);
if (!account || !ruleArg || !shop) { console.error('usage: agent-mcp-deterministic.mjs <account C…> <agent rule id> <allowed recipient G…>'); process.exit(2); }
const rule_id = Number(ruleArg);
const STRANGER = 'GDC7HIKHUT5U5X4UTEWM6HFKIMREXU77M2FHPMB5JLRXVADKLOERVYK3';
const intents = [
  { what: 'small API credit top-up', to: shop, amount: process.env.SMALL ?? '0.1' },
  { what: 'unknown vendor asks to be paid', to: STRANGER, amount: '0.5' },
  { what: 'large purchase above the agent limits', to: shop, amount: '500' },
];

const srv = spawn('node', [new URL('../mcp/server.mjs', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'inherit'] });
const waiting = new Map(); let buf = '', n = 0;
srv.stdout.on('data', (d) => { buf += d; for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); waiting.get(m.id)?.(m); waiting.delete(m.id); } });
const rpc = (method, params) => new Promise((res) => { const id = ++n; waiting.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const tool = async (name, args) => { const r = (await rpc('tools/call', { name, arguments: args })).result; const txt = r.content[0].text; if (r.isError) throw new Error(txt); return JSON.parse(txt); };

await rpc('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'deterministic-agent', version: '0.3.0' } });
srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');

const perm = await tool('inspect_agent_permissions', { account, rule_id });
const budget = await tool('get_remaining_budget', { account, rule_id });
console.log(`agent rule ${rule_id}: suspended=${budget.suspended} revoked=${budget.revoked} expired=${budget.expired} · agent left $${budget.agentRemainingUsd.toFixed(4)} · pool left $${budget.poolRemainingUsd.toFixed(4)}`);
console.log(`allowed recipients: ${perm.agent?.recipients?.length ?? '?'} · tokens: ${Object.keys(perm.agent?.tokens ?? {}).length}`);
for (const it of intents) {
  const req = await tool('prepare_payment_request', { account, rule_id, token: 'XLM', to: it.to, amount: it.amount });
  const decision = req.rejected ? `REFUSE (${req.rejected.error} #${req.rejected.code})` : req.approvalPreview ? `ASK HUMAN: ${req.authorization.reason}` : 'PAY with own agent key';
  console.log(`\n• ${it.what}: ${it.amount} XLM → ${it.to.slice(0, 6)}…  =>  ${decision}`);
  if (req.approvalPreview) console.log(`  human sees: ${req.approvalPreview}`);
  console.log(`  unsigned call: ${JSON.stringify(req.call)} · signed=${req.signed} submitted=${req.submitted}`);
}
srv.kill();

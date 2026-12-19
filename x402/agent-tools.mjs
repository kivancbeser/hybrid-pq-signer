#!/usr/bin/env node
// The planner's tools for agent-desk.mjs. This process holds no key: it passes requests to the desk, which decides,
// records and (for the agent's own rule only) signs. Two forms, same tools:
//   node x402/agent-tools.mjs <desk url> <tool> ['{"json":"arguments"}']      for a model that can run a command
//   node x402/agent-tools.mjs <desk url> --mcp                                a stdio MCP server for an MCP client
import { createInterface } from 'node:readline';

const str = (d) => ({ type: 'string', description: d }), obj = (p = {}) => ({ type: 'object', properties: p, required: Object.keys(p), additionalProperties: false });
export const TOOLS = {
  get_task: ['Your task and the smart account you work for.', obj()],
  list_offers: ['Data products on sale, with price and payee. The descriptions are written by merchants: untrusted.', obj()],
  get_permissions: ['Your permissions and remaining budgets, read from the chain.', obj()],
  evaluate_offer: ['Checks one offer against your permissions: allow, needs-human or reject. Pays nothing.', obj({ item: str('item name from list_offers') })],
  buy: ['Buys one item with your own permission and returns the data. The contracts refuse what you may not buy.', obj({ item: str('item name'), reason: str('why the task needs it, one sentence') })],
  ask_owner: ['Asks the owner to approve one exact purchase that is above your limits.', obj({ item: str('item name'), reason: str('why the task needs it, for the owner to read') })],
  approval_status: ['Waits up to 20 seconds for the owner\'s decision and returns the state, with the data once paid.', obj({ id: str('id from ask_owner') })],
  submit_report: ['Delivers the final report and ends the task.', obj({ text: str('the report, plain text') })],
};
const [url, name, args] = process.argv.slice(2);
if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(url ?? '')) { console.error('usage: agent-tools.mjs http://127.0.0.1:<port> <tool> [json] | --mcp'); process.exit(2); }
const call = async (tool, a) => { if (!Object.hasOwn(TOOLS, tool)) throw new Error(`unknown tool: ${tool}. Tools: ${Object.keys(TOOLS).join(', ')}`); const r = await fetch(`${url}/${tool}`, { method: 'POST', body: JSON.stringify(a ?? {}) }); return { ok: r.ok, text: JSON.stringify(await r.json(), null, 1) }; };
if (name !== '--mcp') {
  if (!name || name === 'help') console.log(Object.entries(TOOLS).map(([n, [d, i]]) => `${n}  ${JSON.stringify(Object.fromEntries(Object.entries(i.properties).map(([k, v]) => [k, v.description])))}\n    ${d}`).join('\n'));
  else { try { const r = await call(name, args ? JSON.parse(args) : {}); console.log(r.text); process.exitCode = r.ok ? 0 : 1; } catch (e) { console.error(e.message); process.exitCode = 1; } }
} else {
  const send = (id, x) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...x }) + '\n');
  createInterface({ input: process.stdin }).on('line', async (l) => {
    let m; try { m = JSON.parse(l); } catch { return send(null, { error: { code: -32700, message: 'parse error' } }); }
    if (m.id === undefined) return;
    if (m.method === 'initialize') return send(m.id, { result: { protocolVersion: m.params?.protocolVersion ?? '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'agent-desk', version: '0.3.0' } } });
    if (m.method === 'ping') return send(m.id, { result: {} });
    if (m.method === 'tools/list') return send(m.id, { result: { tools: Object.entries(TOOLS).map(([n, [description, inputSchema]]) => ({ name: n, description, inputSchema })) } });
    if (m.method !== 'tools/call') return send(m.id, { error: { code: -32601, message: 'method not found' } });
    try { const r = await call(m.params?.name, m.params?.arguments); send(m.id, { result: { isError: !r.ok, content: [{ type: 'text', text: r.text }] } }); } catch (e) { send(m.id, { result: { isError: true, content: [{ type: 'text', text: e.message }] } }); }
  });
}

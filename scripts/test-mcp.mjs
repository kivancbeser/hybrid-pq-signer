// EXPERIMENTAL v0.3.0: offline tests of the local MCP server (protocol, tool list, input validation).
// Network-dependent tools are only exercised with invalid input here (rejected before any RPC call).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

const srv = spawn('node', [new URL('../sdk/mcp/server.mjs', import.meta.url).pathname], { stdio: ['pipe', 'pipe', 'inherit'] });
const pending = new Map();
let buf = '';
srv.stdout.on('data', (d) => {
  buf += d;
  for (let i; (i = buf.indexOf('\n')) >= 0;) { const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1); pending.get(m.id)?.(m); pending.delete(m.id); }
});
let n = 0;
const call = (method, params) => new Promise((res) => { const id = ++n; pending.set(id, res); srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params }) + '\n'); });
const tool = async (name, args) => (await call('tools/call', { name, arguments: args })).result;

let pass = 0, fail = 0;
const t = async (name, fn) => { try { await fn(); pass++; console.log('ok  ', name); } catch (e) { fail++; console.log('FAIL', name, '\n     ', e.message); } };

await t('initialize advertises tools and says it holds no keys', async () => {
  const r = (await call('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'test', version: '0' } })).result;
  assert.equal(r.serverInfo.name, 'hybrid-pq-signer'); assert.ok(r.capabilities.tools); assert.match(r.instructions, /no keys/);
  srv.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' }) + '\n');
});
await t('tools/list: eight tools, none can sign or submit', async () => {
  const r = (await call('tools/list', {})).result;
  assert.deepEqual(r.tools.map((x) => x.name).sort(), ['evaluate_x402_payment', 'explain_authorization', 'get_oracle_health', 'get_remaining_budget', 'inspect_account_security', 'inspect_agent_permissions', 'prepare_payment_request', 'simulate_payment']);
  for (const x of r.tools) { assert.equal(x.inputSchema.additionalProperties, false); assert.doesNotMatch(x.name, /sign|submit|send|execute/); }
});
await t('explain_authorization returns the matrix with the "never detach" row', async () => {
  const r = await tool('explain_authorization', {});
  const out = JSON.parse(r.content[0].text);
  assert.ok(out.matrix.some((m) => /remove_policy/.test(m.action)));
});
await t('input validation: bad account, muxed recipient, bad amount, extra args, unknown tool', async () => {
  assert.match((await tool('inspect_account_security', { account: 'GABC' })).content[0].text, /invalid input: account/);
  const ok = 'CD7CY6U5PTDMGKE7OUKA4LWDEFKXHNNIHTB2MVXH2N5EDJKUFFGVE4VX';
  assert.match((await tool('simulate_payment', { account: ok, rule_id: 1, token: 'XLM', to: 'MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAGZFQ', amount: '1' })).content[0].text, /invalid input: to/);
  assert.match((await tool('simulate_payment', { account: ok, rule_id: 1, token: 'XLM', to: 'GDE3KBWJVLDUR6BJ46ENC3HLIY2AS2V37QTH7WPH6S7XJ32MFELMJI3X', amount: '-1' })).content[0].text, /invalid input: amount/);
  assert.match((await tool('simulate_payment', { account: ok, rule_id: 1, token: 'XLM', to: 'GDE3KBWJVLDUR6BJ46ENC3HLIY2AS2V37QTH7WPH6S7XJ32MFELMJI3X', amount: '1e9' })).content[0].text, /invalid input: amount/);
  assert.match((await tool('get_remaining_budget', { account: ok, rule_id: -1 })).content[0].text, /invalid input: rule_id/);
  assert.match((await tool('get_oracle_health', { asset: 'XLM', secret: 'S...' })).content[0].text, /unexpected argument/);
  const hdr = (o) => Buffer.from(JSON.stringify(o)).toString('base64'), x = (v) => tool('evaluate_x402_payment', { account: ok, rule_id: 1, payment_required: v });
  assert.match((await x('not a header!')).content[0].text, /invalid input: payment_required/);
  assert.match((await x(hdr({ x402Version: 2, accepts: [{ scheme: 'exact', network: 'stellar:pubnet', amount: '1', asset: 'X', payTo: 'G' }] }))).content[0].text, /no supported payment option/);
  assert.equal((await call('tools/call', { name: 'sign_transaction', arguments: {} })).error.code, -32602);
  assert.equal((await call('no/such', {})).error.code, -32601);
});
await t('a malformed line does not crash the server', async () => {
  srv.stdin.write('{not json\n');
  assert.ok((await call('ping', {})).result);
});
srv.kill();
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);

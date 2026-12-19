// Local x402 merchant:  node x402/server.mjs [port]   then GET http://127.0.0.1:4402/api/x402?item=sample
import { createServer } from 'node:http';
import { handle } from './merchant.mjs';
const port = Number(process.argv[2] ?? 4402);
createServer(async (q, r) => {
  const res = await handle(new Request(`http://${q.headers.host}${q.url}`, { method: q.method, headers: q.headers }));
  r.writeHead(res.status, Object.fromEntries(res.headers)); r.end(await res.text());
}).listen(port, '127.0.0.1', () => console.log(`x402 merchant on http://127.0.0.1:${port}/api/x402`));

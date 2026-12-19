// Local static server for dist/ that sends the same headers as vercel.json (CSP etc.), so the production
// header set can be tested locally:  node scripts/serve-local.mjs [port] [dir]
import { createServer } from 'node:http';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join, normalize, extname } from 'node:path';
const ROOT = new URL('..', import.meta.url).pathname;
const port = Number(process.argv[2] ?? 5180), dir = join(ROOT, process.argv[3] ?? 'dist');
const headers = Object.fromEntries(JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).headers[0].headers.map((h) => [h.key, h.value]));
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.mp4': 'video/mp4', '.vtt': 'text/vtt; charset=utf-8', '.txt': 'text/plain; charset=utf-8', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
let x402; // the x402 merchant (api/x402.mjs), loaded on first use; needs: npm ci --prefix x402 --ignore-scripts
createServer(async (req, res) => {
  if (req.url.split('?')[0] === '/api/x402') {
    try {
      x402 ??= (await import('../x402/merchant.mjs')).handle;
      const r = await x402(new Request(`http://${req.headers.host}${req.url}`, { method: req.method, headers: req.headers }));
      res.writeHead(r.status, { ...headers, ...Object.fromEntries(r.headers) }); return res.end(await r.text());
    } catch (e) { res.writeHead(503, headers); return res.end('x402 merchant not installed'); }
  }
  let p = normalize(decodeURIComponent(new URL(req.url, 'http://x').pathname)).replace(/^(\.\.[/\\])+/, '');
  let f = join(dir, p);
  if (!f.startsWith(dir)) { res.writeHead(403); return res.end(); }
  if (existsSync(f) && statSync(f).isDirectory()) f = join(f, 'index.html');
  if (!existsSync(f)) { res.writeHead(404, headers); return res.end('not found'); }
  res.writeHead(200, { ...headers, 'Content-Type': TYPES[extname(f)] ?? 'application/octet-stream' });
  res.end(readFileSync(f));
}).listen(port, '127.0.0.1', () => console.log(`serving ${dir} on http://127.0.0.1:${port} with vercel.json headers`));

// Tiny static server for the web3 demos index page.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4180);
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const p = new URL(req.url, 'http://localhost').pathname;
  let file = null;
  if (p === '/' || p === '/index.html') file = path.join(dir, 'index.html');
  else if (p === '/favicon.svg') file = path.join(dir, 'shared', 'favicon.svg');
  else if (p.startsWith('/shared/')) file = path.join(dir, 'shared', path.basename(p));
  if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('Index: http://localhost:' + PORT + '/'));

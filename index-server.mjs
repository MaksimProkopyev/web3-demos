// Tiny static server for the MAXIMUM Web3 Modules index page.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4180);
const USDC_URL = process.env.USDC_URL || 'http://localhost:4181/dashboard';
const PASSKEY_URL = process.env.PASSKEY_URL || 'http://localhost:4182/';
const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml' };
http.createServer((req, res) => {
  const p = new URL(req.url, 'http://localhost').pathname;
  if (p === '/' || p === '/index.html') {
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8')
      .replace('http://localhost:4181/dashboard', USDC_URL)
      .replace('http://localhost:4182/', PASSKEY_URL);
    res.writeHead(200, { 'content-type': MIME['.html'], 'cache-control': 'no-cache' });
    return res.end(html);
  }
  let file = null;
  if (p === '/favicon.svg') file = path.join(dir, 'shared', 'favicon.svg');
  else if (p.startsWith('/shared/')) file = path.join(dir, 'shared', path.basename(p));
  if (!file || !fs.existsSync(file)) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
  fs.createReadStream(file).pipe(res);
}).listen(PORT, HOST, () => console.log('Index: http://' + HOST + ':' + PORT + '/'));

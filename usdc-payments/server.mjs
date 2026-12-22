// USDC Payments & Reconciliation — backend (Node.js, no framework).
// Simulated testnet: no real blockchain, no real money. Open-source module by MAXIMUM.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import qrcode from 'qrcode-generator';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4181);
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'payments.db'));

const NETWORK = 'Base Sepolia (simulated)';
const USDC_CONTRACT = '0x036CbD53842c5426634e7929541eC2318f3dCF7e'; // real Base Sepolia USDC address, shown for realism; chain is simulated
const REQUIRED_CONF = 3;
const BLOCK_MS = 2000;
const INVOICE_TTL_MS = 30 * 60 * 1000;
const WEBHOOK_SECRET = process.env.WEBHOOK_SECRET || 'whsec_test_' + crypto.createHash('sha256').update('maximum-web3').digest('hex').slice(0, 24);

db.exec(`
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS invoices (
  id TEXT PRIMARY KEY, number TEXT UNIQUE, customer TEXT, description TEXT,
  amount INTEGER NOT NULL, address TEXT UNIQUE NOT NULL, status TEXT NOT NULL,
  received INTEGER NOT NULL DEFAULT 0, created_at INTEGER, expires_at INTEGER, paid_at INTEGER
);
CREATE TABLE IF NOT EXISTS transfers (
  id TEXT PRIMARY KEY, tx_hash TEXT UNIQUE, from_addr TEXT, to_addr TEXT, amount INTEGER,
  block INTEGER, confirmations INTEGER DEFAULT 0, invoice_id TEXT, match_status TEXT,
  detected_at INTEGER, confirmed_at INTEGER, scenario TEXT
);
CREATE TABLE IF NOT EXISTS deliveries (
  id TEXT PRIMARY KEY, event_id TEXT, type TEXT, invoice_id TEXT, transfer_id TEXT, payload TEXT,
  signature TEXT, attempt INTEGER DEFAULT 0, status TEXT, response_code INTEGER, verified INTEGER,
  created_at INTEGER, updated_at INTEGER, next_retry_at INTEGER, note TEXT
);
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, source TEXT, message TEXT
);
`);

const q = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
const now = () => Date.now();
const rid = (p) => p + '_' + crypto.randomBytes(6).toString('hex');
const hex = (n) => '0x' + crypto.randomBytes(n).toString('hex');
const usdc = (m) => (m / 1e6).toFixed(2);

function log(source, message) { run('INSERT INTO events (ts, source, message) VALUES (?,?,?)', now(), source, message); }
function block() { return Number(one("SELECT v FROM meta WHERE k='block'")?.v || 18_420_000); }
function meta(k, v) { run('INSERT INTO meta (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v)); }
function endpointDown() { return one("SELECT v FROM meta WHERE k='endpoint_down'")?.v === '1'; }

// ---------- invoices ----------
function nextNumber() {
  const n = Number(one("SELECT v FROM meta WHERE k='inv_seq'")?.v || 1000) + 1;
  meta('inv_seq', n);
  return 'INV-' + n;
}
function createInvoice({ customer, description, amount }) {
  const micro = Math.round(Number(amount) * 1e6);
  if (!Number.isFinite(micro) || micro <= 0 || micro > 1e12) throw new Error('Amount must be between 0.000001 and 1,000,000 USDC');
  const id = rid('in');
  const address = hex(20); // unique deposit address per invoice
  run('INSERT INTO invoices (id, number, customer, description, amount, address, status, created_at, expires_at) VALUES (?,?,?,?,?,?,?,?,?)',
    id, nextNumber(), String(customer || 'Sample customer').slice(0, 80), String(description || '').slice(0, 140), micro, address, 'pending', now(), now() + INVOICE_TTL_MS);
  const inv = one('SELECT * FROM invoices WHERE id=?', id);
  log('merchant', `Invoice ${inv.number} created: ${usdc(micro)} USDC for "${inv.customer}", deposit address ${address.slice(0, 10)}…`);
  return inv;
}

// ---------- reconciliation ----------
function reconcileInvoice(invoiceId) {
  const inv = one('SELECT * FROM invoices WHERE id=?', invoiceId);
  if (!inv) return;
  const confirmed = q("SELECT * FROM transfers WHERE invoice_id=? AND confirmed_at IS NOT NULL", invoiceId);
  const detected = q("SELECT * FROM transfers WHERE invoice_id=? AND confirmed_at IS NULL", invoiceId);
  const received = confirmed.reduce((s, t) => s + t.amount, 0);
  let status = inv.status;
  if (received === 0) status = detected.length ? 'confirming' : (inv.expires_at < now() ? 'expired' : 'pending');
  else if (received < inv.amount) status = 'underpaid';
  else if (received > inv.amount) status = 'overpaid';
  else status = confirmed.some((t) => t.match_status === 'late') ? 'late' : 'paid';
  if (status !== inv.status || received !== inv.received) {
    run('UPDATE invoices SET status=?, received=?, paid_at=? WHERE id=?', status, received, received >= inv.amount ? (inv.paid_at || now()) : null, invoiceId);
    if (status !== inv.status) log('recon', `${inv.number}: ${inv.status} → ${status} (received ${usdc(received)} of ${usdc(inv.amount)} USDC)`);
  }
  return status;
}

function classifyTransfer(t) {
  const inv = t.invoice_id ? one('SELECT * FROM invoices WHERE id=?', t.invoice_id) : null;
  if (!inv) return 'unmatched';
  const prev = q('SELECT * FROM transfers WHERE invoice_id=? AND confirmed_at IS NOT NULL AND id<>?', inv.id, t.id);
  const prevSum = prev.reduce((s, x) => s + x.amount, 0);
  if (inv.expires_at < t.detected_at && prevSum === 0) return 'late';
  if (prevSum >= inv.amount) return 'duplicate';
  const total = prevSum + t.amount;
  if (total < inv.amount) return 'underpaid';
  if (total > inv.amount) return 'overpaid';
  return 'matched';
}

// ---------- webhooks ----------
function sign(body) { return 'sha256=' + crypto.createHmac('sha256', WEBHOOK_SECRET).update(body).digest('hex'); }

function emitWebhook(type, invoiceId, transferId, extra = {}) {
  const inv = invoiceId ? one('SELECT * FROM invoices WHERE id=?', invoiceId) : null;
  const t = transferId ? one('SELECT * FROM transfers WHERE id=?', transferId) : null;
  const eventId = rid('evt');
  const payload = JSON.stringify({
    id: eventId, type, created: Math.floor(now() / 1000), network: NETWORK,
    data: {
      invoice: inv ? { id: inv.id, number: inv.number, customer: inv.customer, amount: usdc(inv.amount), received: usdc(inv.received), status: inv.status, deposit_address: inv.address } : null,
      transfer: t ? { tx_hash: t.tx_hash, from: t.from_addr, to: t.to_addr, amount: usdc(t.amount), block: t.block, confirmations: t.confirmations, match: t.match_status } : null,
      ...extra,
    },
  });
  const id = rid('dlv');
  run('INSERT INTO deliveries (id, event_id, type, invoice_id, transfer_id, payload, signature, status, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, eventId, type, invoiceId, transferId, payload, sign(payload), 'queued', now(), now());
  deliver(id);
}

function deliver(id) {
  const d = one('SELECT * FROM deliveries WHERE id=?', id);
  if (!d) return;
  const attempt = d.attempt + 1;
  const body = d.payload;
  const req = http.request({ host: HOST, port: PORT, path: '/api/webhooks/merchant', method: 'POST',
    headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body), 'x-mx-signature': d.signature, 'x-mx-event-id': d.event_id, 'x-mx-attempt': String(attempt) } }, (res) => {
    let buf = ''; res.on('data', (c) => (buf += c));
    res.on('end', () => {
      let verified = null; try { verified = JSON.parse(buf).verified ? 1 : 0; } catch (e) {}
      if (res.statusCode >= 200 && res.statusCode < 300) {
        run('UPDATE deliveries SET attempt=?, status=?, response_code=?, verified=?, updated_at=?, next_retry_at=NULL WHERE id=?', attempt, 'delivered', res.statusCode, verified, now(), id);
        log('webhook', `${d.type} ${d.event_id} delivered (attempt ${attempt}, HTTP ${res.statusCode}, signature verified)`);
      } else fail(res.statusCode, `HTTP ${res.statusCode}`);
    });
  });
  function fail(code, why) {
    const retry = attempt < 6 ? now() + Math.min(30000, 3000 * 2 ** (attempt - 1)) : null;
    run('UPDATE deliveries SET attempt=?, status=?, response_code=?, updated_at=?, next_retry_at=?, note=? WHERE id=?', attempt, retry ? 'retrying' : 'failed', code || null, now(), retry, why, id);
    log('webhook', `${d.type} ${d.event_id} not delivered (attempt ${attempt}: ${why})${retry ? ', will retry' : ''}`);
  }
  req.on('error', (e) => fail(0, e.code || e.message));
  req.end(body);
}

function handleMerchantWebhook(req, res, raw) {
  if (endpointDown()) { res.writeHead(503, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'merchant endpoint unavailable (simulated outage)' })); }
  const sig = String(req.headers['x-mx-signature'] || '');
  const expected = sign(raw);
  const ok = sig.length === expected.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected));
  res.writeHead(ok ? 200 : 401, { 'content-type': 'application/json' });
  res.end(JSON.stringify({ received: ok, verified: ok }));
}

// ---------- chain simulator ----------
function simulateTransfer({ invoiceId, to, amount, scenario }) {
  const inv = invoiceId ? one('SELECT * FROM invoices WHERE id=?', invoiceId) : null;
  const toAddr = inv ? inv.address : to;
  if (!/^0x[0-9a-fA-F]{40}$/.test(toAddr || '')) throw new Error('Bad destination address');
  const micro = Math.round(Number(amount) * 1e6);
  if (!Number.isFinite(micro) || micro <= 0) throw new Error('Bad amount');
  const id = rid('tx');
  const target = inv || one('SELECT * FROM invoices WHERE address=?', toAddr.toLowerCase());
  run('INSERT INTO transfers (id, tx_hash, from_addr, to_addr, amount, block, confirmations, invoice_id, match_status, detected_at, scenario) VALUES (?,?,?,?,?,?,?,?,?,?,?)',
    id, hex(32), hex(20), toAddr.toLowerCase(), micro, block(), 0, target ? target.id : null, 'detected', now(), scenario || 'custom');
  const t = one('SELECT * FROM transfers WHERE id=?', id);
  log('chain', `Transfer detected in mempool: ${usdc(micro)} USDC → ${toAddr.slice(0, 10)}… (${t.tx_hash.slice(0, 12)}…)`);
  if (target) { reconcileInvoice(target.id); emitWebhook('payment.detected', target.id, id); }
  else { run("UPDATE transfers SET match_status='unmatched' WHERE id=?", id); emitWebhook('payment.unmatched', null, id); }
  return one('SELECT * FROM transfers WHERE id=?', id);
}

function tick() {
  const b = block() + 1; meta('block', b);
  for (const inv of q("SELECT * FROM invoices WHERE status='pending' AND expires_at < ?", now())) reconcileInvoice(inv.id);
  for (const t of q('SELECT * FROM transfers WHERE confirmed_at IS NULL')) {
    const c = Math.min(REQUIRED_CONF, t.confirmations + 1);
    run('UPDATE transfers SET confirmations=? WHERE id=?', c, t.id);
    if (c >= REQUIRED_CONF) {
      run('UPDATE transfers SET confirmed_at=? WHERE id=?', now(), t.id);
      const tt = one('SELECT * FROM transfers WHERE id=?', t.id);
      const m = classifyTransfer(tt);
      run('UPDATE transfers SET match_status=? WHERE id=?', m, t.id);
      log('chain', `${tt.tx_hash.slice(0, 12)}… confirmed (${REQUIRED_CONF}/${REQUIRED_CONF}) in block ${b}; reconciliation: ${m}`);
      if (tt.invoice_id) {
        reconcileInvoice(tt.invoice_id);
        emitWebhook(m === 'matched' ? 'payment.confirmed' : 'payment.' + m, tt.invoice_id, t.id);
      } else {
        emitWebhook('payment.unmatched', null, t.id, { stage: 'confirmed' });
      }
    }
  }
  for (const d of q("SELECT id FROM deliveries WHERE status='retrying' AND next_retry_at <= ?", now())) deliver(d.id);
}
setInterval(tick, BLOCK_MS).unref();

// ---------- sample data ----------
function resetSampleData() {
  db.exec('DELETE FROM invoices; DELETE FROM transfers; DELETE FROM deliveries; DELETE FROM events;');
  meta('block', 18_420_000); meta('endpoint_down', 0); meta('inv_seq', 1000);
  const a = createInvoice({ customer: 'Acme Studio', description: 'Design sprint, December', amount: 250 });
  const b = createInvoice({ customer: 'Northwind Labs', description: 'API integration, milestone 1', amount: 1200 });
  const c = createInvoice({ customer: 'Orbit Media', description: 'Monthly retainer', amount: 480 });
  simulateTransfer({ invoiceId: a.id, amount: 250, scenario: 'exact' });
  simulateTransfer({ invoiceId: b.id, amount: 1000, scenario: 'under' });
  setTimeout(() => simulateTransfer({ to: hex(20), amount: 75, scenario: 'unknown' }), 500);
  log('system', 'Sample data reset: 3 sample invoices, simulated payments started');
  return { a, b, c };
}


// ---------- http ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };
function sendJson(res, code, obj) { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)); }
function readBody(req) { return new Promise((resolve, reject) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) reject(new Error('too large')); }); req.on('end', () => resolve(b)); req.on('error', reject); }); }
function serveFile(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
  res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' });
  fs.createReadStream(file).pipe(res);
}
function qrSvg(text) { const qr = qrcode(0, 'M'); qr.addData(text); qr.make(); return qr.createSvgTag({ cellSize: 5, margin: 0, scalable: true }); }
function serveHtml(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
  let html = fs.readFileSync(file, 'utf8');
  if (BASE_PATH) {
    html = html.replace('</head>', '<script>window.BASE_PATH=' + JSON.stringify(BASE_PATH) + ';</script></head>')
      .replace(/(href|src)="\/(favicon\.svg|shared\/|public\/|dashboard|api\/)/g, '$1="' + BASE_PATH + '/$2');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(html);
}
function baseUrl(req) {
  const proto = String(req.headers['x-forwarded-proto'] || 'http').split(',')[0].trim();
  const host = String(req.headers['x-forwarded-host'] || req.headers.host || ('localhost:' + PORT)).split(',')[0].trim();
  return proto + '://' + host + BASE_PATH;
}

function state() {
  return {
    network: NETWORK, usdc_contract: USDC_CONTRACT, block: block(), required_confirmations: REQUIRED_CONF,
    endpoint_down: endpointDown(), webhook_secret: WEBHOOK_SECRET,
    invoices: q('SELECT * FROM invoices ORDER BY created_at DESC'),
    transfers: q('SELECT t.*, i.number AS invoice_number FROM transfers t LEFT JOIN invoices i ON i.id=t.invoice_id ORDER BY detected_at DESC'),
    deliveries: q('SELECT d.*, i.number AS invoice_number FROM deliveries d LEFT JOIN invoices i ON i.id=d.invoice_id ORDER BY created_at DESC LIMIT 60'),
    events: q('SELECT * FROM events ORDER BY id DESC LIMIT 80'),
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, baseUrl(req));
    const p = url.pathname;
    if (p === '/favicon.svg') return serveFile(res, path.join(__dirname, '..', 'shared', 'favicon.svg'));
    if (p.startsWith('/shared/')) return serveFile(res, path.join(__dirname, '..', 'shared', path.basename(p)));
    if (p.startsWith('/vendor/simplewebauthn')) return serveFile(res, path.join(__dirname, '..', 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'));

    if (p === '/api/state' && req.method === 'GET') return sendJson(res, 200, state());
    if (p === '/api/invoices' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      const inv = createInvoice(body);
      return sendJson(res, 201, { invoice: inv, pay_url: baseUrl(req) + '/pay/' + inv.id });
    }
    let m;
    if ((m = p.match(/^\/api\/invoices\/([a-z0-9_]+)$/)) && req.method === 'GET') {
      const inv = one('SELECT * FROM invoices WHERE id=?', m[1]);
      if (!inv) return sendJson(res, 404, { error: 'Invoice not found' });
      const transfers = q('SELECT * FROM transfers WHERE invoice_id=? ORDER BY detected_at', inv.id);
      const payUrl = baseUrl(req) + '/pay/' + inv.id;
      return sendJson(res, 200, { invoice: inv, transfers, pay_url: payUrl, qr_svg: qrSvg(payUrl), network: NETWORK, required_confirmations: REQUIRED_CONF, usdc_contract: USDC_CONTRACT });
    }
    if ((m = p.match(/^\/api\/invoices\/([a-z0-9_]+)\/simulate$/)) && req.method === 'POST') {
      const inv = one('SELECT * FROM invoices WHERE id=?', m[1]);
      if (!inv) return sendJson(res, 404, { error: 'Invoice not found' });
      const body = JSON.parse((await readBody(req)) || '{}');
      const amt = inv.amount / 1e6;
      const scenario = body.scenario || 'exact';
      let t;
      if (scenario === 'exact') t = simulateTransfer({ invoiceId: inv.id, amount: amt, scenario });
      else if (scenario === 'under') t = simulateTransfer({ invoiceId: inv.id, amount: Math.round(amt * 0.8 * 100) / 100 || amt / 2, scenario });
      else if (scenario === 'over') t = simulateTransfer({ invoiceId: inv.id, amount: Math.round(amt * 1.1 * 100) / 100, scenario });
      else if (scenario === 'rest') t = simulateTransfer({ invoiceId: inv.id, amount: Math.max(0, inv.amount - inv.received) / 1e6, scenario });
      else if (scenario === 'custom') t = simulateTransfer({ invoiceId: inv.id, amount: body.amount, scenario });
      else return sendJson(res, 400, { error: 'Unknown scenario' });
      return sendJson(res, 202, { transfer: t });
    }
    if (p === '/api/sim/unknown' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      return sendJson(res, 202, { transfer: simulateTransfer({ to: hex(20), amount: body.amount || 75, scenario: 'unknown' }) });
    }
    if (p === '/api/sim/endpoint' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req)) || '{}');
      meta('endpoint_down', body.down ? 1 : 0);
      log('merchant', body.down ? 'Merchant webhook endpoint set to FAIL (simulated outage)' : 'Merchant webhook endpoint restored');
      if (!body.down) for (const d of q("SELECT id FROM deliveries WHERE status IN ('retrying','failed')")) { run("UPDATE deliveries SET status='retrying' WHERE id=?", d.id); deliver(d.id); }
      return sendJson(res, 200, { endpoint_down: endpointDown() });
    }
    if ((m = p.match(/^\/api\/deliveries\/([a-z0-9_]+)\/retry$/)) && req.method === 'POST') { deliver(m[1]); return sendJson(res, 202, { ok: true }); }
    if (p === '/api/reset' && req.method === 'POST') { resetSampleData(); return sendJson(res, 200, { ok: true }); }
    if (p === '/api/export.csv' && req.method === 'GET') {
      const rows = [['invoice', 'customer', 'amount_usdc', 'received_usdc', 'status', 'deposit_address', 'tx_hashes', 'created_at']];
      for (const i of q('SELECT * FROM invoices ORDER BY created_at')) {
        const txs = q('SELECT tx_hash FROM transfers WHERE invoice_id=?', i.id).map((t) => t.tx_hash).join(' ');
        rows.push([i.number, i.customer, usdc(i.amount), usdc(i.received), i.status, i.address, txs, new Date(i.created_at).toISOString()]);
      }
      const csv = rows.map((r) => r.map((v) => '"' + String(v ?? '').replace(/"/g, '""') + '"').join(',')).join('\n');
      res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="reconciliation.csv"' });
      return res.end(csv);
    }
    if (p === '/api/webhooks/merchant' && req.method === 'POST') return handleMerchantWebhook(req, res, await readBody(req));

    if (p === '/' ) { res.writeHead(302, { location: (BASE_PATH || '') + '/dashboard' }); return res.end(); }
    if (p === '/dashboard') return serveHtml(res, path.join(__dirname, 'public', 'dashboard.html'));
    if (/^\/pay\/[a-z0-9_]+$/.test(p)) return serveHtml(res, path.join(__dirname, 'public', 'pay.html'));
    if (p.startsWith('/public/')) return serveFile(res, path.join(__dirname, 'public', path.basename(p)));
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    sendJson(res, 400, { error: e.message });
  }
});
server.listen(PORT, HOST, () => { if (!one('SELECT COUNT(*) AS n FROM invoices').n) resetSampleData(); console.log('USDC Payments & Reconciliation: http://' + HOST + ':' + PORT + '/dashboard'); });

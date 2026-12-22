// Passkey wallet cabinet demo — local backend (Node.js).
// Real WebAuthn passkeys, simulated test network. No seed phrases, no private keys, no browser wallets.
import http from 'node:http';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import {
  generateRegistrationOptions, verifyRegistrationResponse,
  generateAuthenticationOptions, verifyAuthenticationResponse,
} from '@simplewebauthn/server';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const HOST = process.env.HOST || '127.0.0.1';
const PORT = Number(process.env.PORT || 4182);
const BASE_PATH = (process.env.BASE_PATH || '').replace(/\/+$/, '');
const RP_NAME = 'MAXIMUM Passkey Wallet Demo';
const RP_IDS = (process.env.RP_ID || 'localhost').split(',').map((s) => s.trim()).filter(Boolean);
const ORIGINS = process.env.ORIGIN ? process.env.ORIGIN.split(',').map((o) => o.trim()).filter(Boolean) : ['http://localhost:' + PORT, 'http://127.0.0.1:' + PORT];
function rpIdFor(req) {
  const h = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().split(':')[0].toLowerCase();
  return RP_IDS.includes(h) ? h : RP_IDS[0];
}
function isHttps(req) { return String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https'; }
const NETWORK = 'Base Sepolia (simulated)';
const BLOCK_MS = 2000;
const REQUIRED_CONF = 2;

const DATA_DIR = path.join(__dirname, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'wallet.db'));
db.exec(`
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, username TEXT UNIQUE NOT NULL, address TEXT UNIQUE NOT NULL, balance INTEGER NOT NULL DEFAULT 0, created_at INTEGER);
CREATE TABLE IF NOT EXISTS credentials (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, public_key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT, device_type TEXT, backed_up INTEGER, created_at INTEGER, last_used_at INTEGER);
CREATE TABLE IF NOT EXISTS sessions (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER, expires_at INTEGER);
CREATE TABLE IF NOT EXISTS challenges (id TEXT PRIMARY KEY, challenge TEXT NOT NULL, kind TEXT NOT NULL, user_id TEXT, payload TEXT, created_at INTEGER);
CREATE TABLE IF NOT EXISTS txs (id TEXT PRIMARY KEY, hash TEXT UNIQUE, from_addr TEXT, to_addr TEXT, amount INTEGER, kind TEXT, status TEXT, confirmations INTEGER DEFAULT 0, approved_by TEXT, created_at INTEGER, confirmed_at INTEGER);
CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, ts INTEGER, user_id TEXT, source TEXT, message TEXT);
`);
const q = (sql, ...a) => db.prepare(sql).all(...a);
const one = (sql, ...a) => db.prepare(sql).get(...a);
const run = (sql, ...a) => db.prepare(sql).run(...a);
const now = () => Date.now();
const rid = (p) => p + '_' + crypto.randomBytes(8).toString('hex');
const hex = (n) => '0x' + crypto.randomBytes(n).toString('hex');
const usdc = (m) => (m / 1e6).toFixed(2);
const b64u = (buf) => Buffer.from(buf).toString('base64url');

function log(userId, source, message) { run('INSERT INTO events (ts, user_id, source, message) VALUES (?,?,?,?)', now(), userId, source, message); }
function meta(k, v) { run('INSERT INTO meta (k, v) VALUES (?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v', k, String(v)); }
function block() { return Number(one("SELECT v FROM meta WHERE k='block'")?.v || 18_420_000); }

// Embedded smart account address: derived from the passkey credential id, so the account is bound to the passkey.
function deriveAddress(credentialId) { return '0x' + crypto.createHash('sha256').update('maximum-demo-embedded-account:' + credentialId).digest('hex').slice(0, 40); }

function newChallenge(kind, challenge, userId = null, payload = null) {
  run('DELETE FROM challenges WHERE created_at < ?', now() - 5 * 60 * 1000);
  const id = rid('ch');
  run('INSERT INTO challenges (id, challenge, kind, user_id, payload, created_at) VALUES (?,?,?,?,?,?)', id, challenge, kind, userId, payload ? JSON.stringify(payload) : null, now());
  return id;
}
function takeChallenge(id, kind) {
  const c = one('SELECT * FROM challenges WHERE id=? AND kind=?', id || '', kind);
  if (c) run('DELETE FROM challenges WHERE id=?', id);
  return c;
}

// ---------- ledger on the simulated test network ----------
function recordTx({ from, to, amount, kind, approvedBy }) {
  const id = rid('tx');
  run('INSERT INTO txs (id, hash, from_addr, to_addr, amount, kind, status, confirmations, approved_by, created_at) VALUES (?,?,?,?,?,?,?,?,?,?)',
    id, hex(32), from, to, amount, kind, 'pending', 0, approvedBy || null, now());
  return one('SELECT * FROM txs WHERE id=?', id);
}
function tick() {
  meta('block', block() + 1);
  for (const t of q("SELECT * FROM txs WHERE status='pending'")) {
    const c = t.confirmations + 1;
    run('UPDATE txs SET confirmations=? WHERE id=?', c, t.id);
    if (c >= REQUIRED_CONF) {
      run("UPDATE txs SET status='confirmed', confirmed_at=? WHERE id=?", now(), t.id);
      const owner = one('SELECT id FROM users WHERE address=?', t.to_addr);
      if (owner && (t.kind !== 'send' || t.from_addr !== owner.address)) run('UPDATE users SET balance = balance + ? WHERE id=?', t.amount, owner.id);
      if (owner) log(owner.id, 'chain', (t.kind === 'send' ? 'Outgoing transfer of ' + usdc(t.amount) + ' USDC ' : 'Incoming ' + usdc(t.amount) + ' USDC ') + t.hash.slice(0, 12) + '… confirmed (' + REQUIRED_CONF + '/' + REQUIRED_CONF + ')');
    }
  }
}
setInterval(tick, BLOCK_MS).unref();

// Demo contacts (fictional) that can send test USDC to the user
const CONTACTS = [
  { name: 'Demo Faucet', address: '0x' + 'fa'.repeat(20) },
  { name: 'Acme Studio (demo client)', address: '0x' + 'ac'.repeat(20) },
  { name: 'Orbit Media (demo client)', address: '0x' + '0b'.repeat(20) },
];

// ---------- sessions ----------
function cookies(req) { return Object.fromEntries(String(req.headers.cookie || '').split(';').map((s) => s.trim().split('=')).filter((p) => p[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))])); }
function currentUser(req) {
  const sid = cookies(req).mx_session;
  if (!sid) return null;
  const s = one('SELECT * FROM sessions WHERE id=? AND expires_at > ?', sid, now());
  return s ? one('SELECT * FROM users WHERE id=?', s.user_id) : null;
}
function startSession(req, res, userId) {
  const sid = crypto.randomBytes(24).toString('base64url');
  run('INSERT INTO sessions (id, user_id, created_at, expires_at) VALUES (?,?,?,?)', sid, userId, now(), now() + 12 * 3600 * 1000);
  res.setHeader('set-cookie', 'mx_session=' + sid + '; HttpOnly; SameSite=Lax; Path=' + (BASE_PATH || '/') + '; Max-Age=43200' + (isHttps(req) ? '; Secure' : ''));
}

// ---------- http helpers ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };
function sendJson(res, code, obj) { const h = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }; const sc = res.getHeader('set-cookie'); if (sc) h['set-cookie'] = sc; res.writeHead(code, h); res.end(JSON.stringify(obj)); }
function readBody(req) { return new Promise((resolve, reject) => { let b = ''; req.on('data', (c) => { b += c; if (b.length > 1e6) reject(new Error('too large')); }); req.on('end', () => { try { resolve(b ? JSON.parse(b) : {}); } catch (e) { reject(new Error('Bad JSON')); } }); req.on('error', reject); }); }
function serveFile(res, file) { if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); } res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-cache' }); fs.createReadStream(file).pipe(res); }
function serveHtml(res, file) {
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404); return res.end('Not found'); }
  let html = fs.readFileSync(file, 'utf8');
  if (BASE_PATH) {
    html = html.replace('</head>', '<script>window.BASE_PATH=' + JSON.stringify(BASE_PATH) + ';</script></head>')
      .replace(/(href|src)="\/(favicon\.svg|shared\/|vendor\/|public\/)/g, '$1="' + BASE_PATH + '/$2')
      .replace('<a class="brand" href="/">', '<a class="brand" href="' + BASE_PATH + '/">')
      .replace('<p class="note">Use <span class="mono">http://localhost:4182</span>: browsers allow passkeys only on localhost or HTTPS.</p>', '<p class="note">Passkeys require HTTPS (or localhost). Your browser verifies the domain before signing.</p>');
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' });
  res.end(html);
}
const credView = (c) => ({ id: c.id, short_id: c.id.slice(0, 10) + '…', device_type: c.device_type, backed_up: !!c.backed_up, counter: c.counter, created_at: c.created_at, last_used_at: c.last_used_at, transports: JSON.parse(c.transports || '[]') });

function cabinet(user) {
  const creds = q('SELECT * FROM credentials WHERE user_id=? ORDER BY created_at', user.id);
  const txs = q('SELECT * FROM txs WHERE from_addr=? OR to_addr=? ORDER BY created_at DESC LIMIT 40', user.address, user.address)
    .map((t) => ({ ...t, direction: t.from_addr === user.address ? 'out' : 'in', counterparty: t.from_addr === user.address ? t.to_addr : t.from_addr }));
  const pendingIn = txs.filter((t) => t.direction === 'in' && t.status === 'pending').reduce((s, t) => s + t.amount, 0);
  return {
    user: { username: user.username, address: user.address, balance: user.balance, pending_in: pendingIn, created_at: user.created_at },
    credentials: creds.map(credView), txs, contacts: CONTACTS, network: NETWORK, block: block(),
    events: q('SELECT * FROM events WHERE user_id=? OR user_id IS NULL ORDER BY id DESC LIMIT 40', user.id),
  };
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost:' + PORT);
    const p = url.pathname;
    if (p === '/favicon.svg') return serveFile(res, path.join(__dirname, '..', 'shared', 'favicon.svg'));
    if (p.startsWith('/shared/')) return serveFile(res, path.join(__dirname, '..', 'shared', path.basename(p)));
    if (p === '/vendor/simplewebauthn.js') return serveFile(res, path.join(__dirname, '..', 'node_modules/@simplewebauthn/browser/dist/bundle/index.umd.min.js'));

    // ----- registration -----
    if (p === '/api/register/options' && req.method === 'POST') {
      const { username } = await readBody(req);
      const name = String(username || '').trim().slice(0, 32);
      if (!/^[\w.@+-]{3,32}$/.test(name)) return sendJson(res, 400, { error: 'Username: 3–32 letters, digits or . _ @ + -' });
      if (one('SELECT id FROM users WHERE username=?', name)) return sendJson(res, 409, { error: 'This username already exists in the demo. Sign in with its passkey.' });
      const userId = rid('usr');
      const options = await generateRegistrationOptions({
        rpName: RP_NAME, rpID: rpIdFor(req), userName: name, userDisplayName: name, userID: new TextEncoder().encode(userId),
        attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      });
      const ch = newChallenge('register', options.challenge, userId, { username: name });
      return sendJson(res, 200, { options, challenge_id: ch });
    }
    if (p === '/api/register/verify' && req.method === 'POST') {
      const { challenge_id, response } = await readBody(req);
      const c = takeChallenge(challenge_id, 'register');
      if (!c) return sendJson(res, 400, { error: 'Registration challenge expired, try again' });
      const v = await verifyRegistrationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: ORIGINS, expectedRPID: rpIdFor(req), requireUserVerification: true });
      if (!v.verified) return sendJson(res, 400, { error: 'Passkey could not be verified' });
      const info = v.registrationInfo;
      const { username } = JSON.parse(c.payload);
      const address = deriveAddress(info.credential.id);
      run('INSERT INTO users (id, username, address, balance, created_at) VALUES (?,?,?,?,?)', c.user_id, username, address, 0, now());
      run('INSERT INTO credentials (id, user_id, public_key, counter, transports, device_type, backed_up, created_at, last_used_at) VALUES (?,?,?,?,?,?,?,?,?)',
        info.credential.id, c.user_id, Buffer.from(info.credential.publicKey), info.credential.counter, JSON.stringify(response.response?.transports || []), info.credentialDeviceType, info.credentialBackedUp ? 1 : 0, now(), now());
      log(c.user_id, 'passkey', 'Passkey registered (' + info.credentialDeviceType + (info.credentialBackedUp ? ', synced' : '') + '). Only the public key is stored.');
      log(c.user_id, 'account', 'Embedded smart account created: ' + address + ' (derived from the passkey, no seed phrase)');
      // welcome test funds from the demo faucet
      recordTx({ from: CONTACTS[0].address, to: address, amount: 250e6, kind: 'faucet' });
      log(c.user_id, 'chain', 'Demo faucet sent 250.00 test USDC to the new account');
      startSession(req, res, c.user_id);
      return sendJson(res, 200, { ok: true });
    }

    // ----- sign in (discoverable passkey, no username needed) -----
    if (p === '/api/login/options' && req.method === 'POST') {
      const options = await generateAuthenticationOptions({ rpID: rpIdFor(req), userVerification: 'required' });
      return sendJson(res, 200, { options, challenge_id: newChallenge('login', options.challenge) });
    }
    if (p === '/api/login/verify' && req.method === 'POST') {
      const { challenge_id, response } = await readBody(req);
      const c = takeChallenge(challenge_id, 'login');
      if (!c) return sendJson(res, 400, { error: 'Sign-in challenge expired, try again' });
      const cred = one('SELECT * FROM credentials WHERE id=?', response?.id || '');
      if (!cred) return sendJson(res, 404, { error: 'Unknown passkey. Create an account first.' });
      const v = await verifyAuthenticationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: ORIGINS, expectedRPID: rpIdFor(req),
        credential: { id: cred.id, publicKey: new Uint8Array(cred.public_key), counter: cred.counter }, requireUserVerification: true });
      if (!v.verified) return sendJson(res, 401, { error: 'Passkey could not be verified' });
      run('UPDATE credentials SET counter=?, last_used_at=? WHERE id=?', v.authenticationInfo.newCounter, now(), cred.id);
      log(cred.user_id, 'passkey', 'Signed in with passkey ' + cred.id.slice(0, 10) + '… (user verified)');
      startSession(req, res, cred.user_id);
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/logout' && req.method === 'POST') {
      const sid = cookies(req).mx_session; if (sid) run('DELETE FROM sessions WHERE id=?', sid);
      res.setHeader('set-cookie', 'mx_session=; HttpOnly; SameSite=Lax; Path=' + (BASE_PATH || '/') + '; Max-Age=0' + (isHttps(req) ? '; Secure' : ''));
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/me' && req.method === 'GET') {
      const u = currentUser(req);
      if (!u) return sendJson(res, 401, { error: 'Not signed in' });
      return sendJson(res, 200, cabinet(u));
    }

    // ----- send: prepare, approve with passkey, execute -----
    if (p === '/api/send/options' && req.method === 'POST') {
      const u = currentUser(req); if (!u) return sendJson(res, 401, { error: 'Not signed in' });
      const { to, amount } = await readBody(req);
      const dest = String(to || '').trim().toLowerCase();
      if (!/^0x[0-9a-f]{40}$/.test(dest)) return sendJson(res, 400, { error: 'Recipient must be a 0x address (40 hex characters)' });
      if (dest === u.address) return sendJson(res, 400, { error: 'Cannot send to your own account' });
      const micro = Math.round(Number(amount) * 1e6);
      if (!Number.isFinite(micro) || micro <= 0) return sendJson(res, 400, { error: 'Enter an amount greater than 0' });
      const pendingOut = one("SELECT COALESCE(SUM(amount),0) AS s FROM txs WHERE from_addr=? AND status='pending'", u.address).s;
      if (micro + pendingOut > u.balance) return sendJson(res, 400, { error: 'Insufficient balance' });
      const creds = q('SELECT id, transports FROM credentials WHERE user_id=?', u.id);
      const options = await generateAuthenticationOptions({ rpID: rpIdFor(req), userVerification: 'required', allowCredentials: creds.map((c) => ({ id: c.id, transports: JSON.parse(c.transports || '[]') })) });
      const ch = newChallenge('send', options.challenge, u.id, { to: dest, amount: micro });
      return sendJson(res, 200, { options, challenge_id: ch, summary: { to: dest, amount: usdc(micro) } });
    }
    if (p === '/api/send/verify' && req.method === 'POST') {
      const u = currentUser(req); if (!u) return sendJson(res, 401, { error: 'Not signed in' });
      const { challenge_id, response } = await readBody(req);
      const c = takeChallenge(challenge_id, 'send');
      if (!c || c.user_id !== u.id) return sendJson(res, 400, { error: 'Approval expired, start again' });
      const cred = one('SELECT * FROM credentials WHERE id=? AND user_id=?', response?.id || '', u.id);
      if (!cred) return sendJson(res, 403, { error: 'This passkey does not belong to the signed-in account' });
      const v = await verifyAuthenticationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: ORIGINS, expectedRPID: rpIdFor(req),
        credential: { id: cred.id, publicKey: new Uint8Array(cred.public_key), counter: cred.counter }, requireUserVerification: true });
      if (!v.verified) { log(u.id, 'passkey', 'Transfer approval rejected: passkey verification failed'); return sendJson(res, 401, { error: 'Passkey approval failed' }); }
      run('UPDATE credentials SET counter=?, last_used_at=? WHERE id=?', v.authenticationInfo.newCounter, now(), cred.id);
      const { to, amount } = JSON.parse(c.payload);
      if (amount > u.balance) return sendJson(res, 400, { error: 'Insufficient balance' });
      run('UPDATE users SET balance = balance - ? WHERE id=?', amount, u.id);
      const t = recordTx({ from: u.address, to, amount, kind: 'send', approvedBy: cred.id });
      log(u.id, 'passkey', 'Transfer of ' + usdc(amount) + ' USDC approved with passkey ' + cred.id.slice(0, 10) + '…');
      log(u.id, 'chain', 'Transfer ' + t.hash.slice(0, 12) + '… submitted to ' + NETWORK);
      return sendJson(res, 200, { ok: true, tx: t });
    }

    // ----- demo: receive test USDC -----
    if (p === '/api/receive' && req.method === 'POST') {
      const u = currentUser(req); if (!u) return sendJson(res, 401, { error: 'Not signed in' });
      const { from, amount } = await readBody(req);
      const src = CONTACTS.find((x) => x.address === from) || CONTACTS[1];
      const micro = Math.round(Number(amount || 100) * 1e6);
      if (!Number.isFinite(micro) || micro <= 0 || micro > 1e10) return sendJson(res, 400, { error: 'Bad amount' });
      const t = recordTx({ from: src.address, to: u.address, amount: micro, kind: 'receive' });
      log(u.id, 'chain', src.name + ' sent ' + usdc(micro) + ' test USDC (' + t.hash.slice(0, 12) + '…)');
      return sendJson(res, 202, { tx: t });
    }

    // ----- add another passkey to the same account -----
    if (p === '/api/passkeys/options' && req.method === 'POST') {
      const u = currentUser(req); if (!u) return sendJson(res, 401, { error: 'Not signed in' });
      const existing = q('SELECT id, transports FROM credentials WHERE user_id=?', u.id);
      const options = await generateRegistrationOptions({ rpName: RP_NAME, rpID: rpIdFor(req), userName: u.username, userID: new TextEncoder().encode(u.id),
        attestationType: 'none', authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
        excludeCredentials: existing.map((c) => ({ id: c.id, transports: JSON.parse(c.transports || '[]') })) });
      return sendJson(res, 200, { options, challenge_id: newChallenge('addkey', options.challenge, u.id) });
    }
    if (p === '/api/passkeys/verify' && req.method === 'POST') {
      const u = currentUser(req); if (!u) return sendJson(res, 401, { error: 'Not signed in' });
      const { challenge_id, response } = await readBody(req);
      const c = takeChallenge(challenge_id, 'addkey');
      if (!c || c.user_id !== u.id) return sendJson(res, 400, { error: 'Challenge expired' });
      const v = await verifyRegistrationResponse({ response, expectedChallenge: c.challenge, expectedOrigin: ORIGINS, expectedRPID: rpIdFor(req), requireUserVerification: true });
      if (!v.verified) return sendJson(res, 400, { error: 'Passkey could not be verified' });
      const info = v.registrationInfo;
      run('INSERT INTO credentials (id, user_id, public_key, counter, transports, device_type, backed_up, created_at, last_used_at) VALUES (?,?,?,?,?,?,?,?,?)',
        info.credential.id, u.id, Buffer.from(info.credential.publicKey), info.credential.counter, JSON.stringify(response.response?.transports || []), info.credentialDeviceType, info.credentialBackedUp ? 1 : 0, now(), now());
      log(u.id, 'passkey', 'Additional passkey added: ' + info.credential.id.slice(0, 10) + '…');
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/api/reset' && req.method === 'POST') {
      db.exec('DELETE FROM users; DELETE FROM credentials; DELETE FROM sessions; DELETE FROM challenges; DELETE FROM txs; DELETE FROM events;');
      return sendJson(res, 200, { ok: true });
    }

    if (p === '/' || p === '/cabinet') return serveHtml(res, path.join(__dirname, 'public', 'index.html'));
    if (p.startsWith('/public/')) return serveFile(res, path.join(__dirname, 'public', path.basename(p)));
    res.writeHead(404); res.end('Not found');
  } catch (e) {
    sendJson(res, 400, { error: e.message });
  }
});
server.listen(PORT, HOST, () => console.log('Passkey wallet demo: http://' + HOST + ':' + PORT + '/'));

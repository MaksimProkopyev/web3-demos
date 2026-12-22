/* shared helpers for MAXIMUM Web3 Modules */
window.D = {
  $: (s, r) => (r || document).querySelector(s),
  $$: (s, r) => Array.from((r || document).querySelectorAll(s)),
  esc: (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
  short: (a, n = 6) => (a && a.length > 2 * n + 2 ? a.slice(0, n + 2) + '…' + a.slice(-n) : a || ''),
  usdc: (micro) => (Number(micro) / 1e6).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 6 }),
  time: (ts) => new Date(ts).toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit' }),
  dt: (ts) => new Date(ts).toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }),
  async api(path, opts = {}) {
    const url = path.startsWith('/') ? (window.BASE_PATH || '') + path : path;
    const r = await fetch(url, { headers: { 'content-type': 'application/json' }, credentials: 'same-origin', ...opts, body: opts.body ? JSON.stringify(opts.body) : undefined });
    let data = null; try { data = await r.json(); } catch (e) {}
    if (!r.ok) { const err = new Error((data && data.error) || ('HTTP ' + r.status)); err.status = r.status; err.data = data; throw err; }
    return data;
  },
  toast(msg) { const t = D.$('#toast'); if (!t) return; t.textContent = msg; t.classList.add('show'); clearTimeout(D._tt); D._tt = setTimeout(() => t.classList.remove('show'), 2600); },
  copy(text) { navigator.clipboard && navigator.clipboard.writeText(text).then(() => D.toast('Copied')); },
};

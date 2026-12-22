(() => {
  const { $, esc, short, usdc, time, dt, api, toast } = D;
  const WA = SimpleWebAuthnBrowser;
  let me = null, pendingSend = null;

  const show = (sel, on) => $(sel).classList.toggle('hidden', !on);
  function errText(e) { return e && e.name === 'NotAllowedError' ? 'Passkey prompt was cancelled or timed out' : (e.message || String(e)); }

  async function register() {
    try {
      $('#auth-msg').textContent = '';
      const r = await api('/api/register/options', { method: 'POST', body: { username: $('#username').value } });
      const response = await WA.startRegistration({ optionsJSON: r.options });
      await api('/api/register/verify', { method: 'POST', body: { challenge_id: r.challenge_id, response } });
      toast('Account created with a passkey'); await load();
    } catch (e) { $('#auth-msg').textContent = errText(e); }
  }
  async function login() {
    try {
      $('#auth-msg').textContent = '';
      const r = await api('/api/login/options', { method: 'POST', body: {} });
      const response = await WA.startAuthentication({ optionsJSON: r.options });
      await api('/api/login/verify', { method: 'POST', body: { challenge_id: r.challenge_id, response } });
      toast('Signed in with a passkey'); await load();
    } catch (e) { $('#auth-msg').textContent = errText(e); }
  }

  function render() {
    const signed = !!me;
    show('#auth', !signed); show('#cab', signed); show('#who', signed); show('#logout', signed);
    if (!signed) return;
    const u = me.user;
    $('#who').textContent = u.username;
    $('#bal').textContent = usdc(u.balance);
    $('#addr').textContent = u.address;
    $('#pending').textContent = u.pending_in ? 'INCOMING, PENDING: ' + usdc(u.pending_in) + ' USDC' : 'ACCOUNT CREATED ' + dt(u.created_at).toUpperCase();
    $('#blk').textContent = 'BLOCK ' + me.block.toLocaleString('en-US');
    if (!$('#from').options.length) {
      $('#from').innerHTML = me.contacts.map((c) => '<option value="' + esc(c.address) + '">' + esc(c.name) + '</option>').join('');
      $('#from').selectedIndex = 1;
      $('#contacts').innerHTML = me.contacts.slice(1).map((c) => '<button type="button" class="small" data-contact="' + esc(c.address) + '">' + esc(c.name) + '</button>').join('');
    }
    $('#txs tbody').innerHTML = me.txs.map((t) => '<tr><td class="mono" title="' + esc(t.hash) + '">' + short(t.hash, 5) + '<div class="muted" style="font-size:11px">' + time(t.created_at) + '</div></td><td>' + (t.direction === 'out' ? 'Sent' : t.kind === 'faucet' ? 'Faucet' : 'Received') + '</td><td class="mono" title="' + esc(t.counterparty) + '">' + short(t.counterparty, 4) + '</td><td class="num ' + (t.direction === 'out' ? 'tx-out' : 'tx-in') + '">' + (t.direction === 'out' ? '−' : '+') + usdc(t.amount) + '</td><td><span class="st ' + (t.status === 'confirmed' ? 'ok' : 'confirming') + '">' + esc(t.status === 'confirmed' ? 'confirmed' : t.confirmations + '/2') + '</span></td><td class="mono">' + (t.approved_by ? 'passkey ' + esc(t.approved_by.slice(0, 8)) + '…' : '<span class="muted">—</span>') + '</td></tr>').join('') || '<tr><td colspan="6" class="muted">No transactions yet</td></tr>';
    $('#keys tbody').innerHTML = me.credentials.map((c) => '<tr><td class="mono">' + esc(c.short_id) + '</td><td>' + esc(c.device_type === 'multiDevice' ? 'synced passkey' : 'device-bound') + (c.backed_up ? ', backed up' : '') + '</td><td class="num">' + c.counter + '</td><td class="mono">' + (c.last_used_at ? time(c.last_used_at) : '—') + '</td></tr>').join('');
    $('#log').innerHTML = me.events.map((e) => '<li><time>' + time(e.ts) + '</time><span class="src ' + esc(e.source) + '">' + esc(e.source.toUpperCase()) + '</span><span>' + esc(e.message) + '</span></li>').join('');
  }
  async function load() { try { me = await api('/api/me'); } catch (e) { me = null; } render(); }

  $('#tab-reg').onclick = () => { $('#tab-reg').classList.add('on'); $('#tab-login').classList.remove('on'); show('#pane-reg', true); show('#pane-login', false); };
  $('#tab-login').onclick = () => { $('#tab-login').classList.add('on'); $('#tab-reg').classList.remove('on'); show('#pane-reg', false); show('#pane-login', true); };
  $('#btn-reg').onclick = register; $('#btn-login').onclick = login;
  $('#logout').onclick = async () => { await api('/api/logout', { method: 'POST' }); me = null; render(); };

  document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-contact]'); if (b) $('#to').value = b.dataset.contact; });
  $('#btn-recv').onclick = async () => { try { await api('/api/receive', { method: 'POST', body: { from: $('#from').value, amount: $('#ramt').value } }); toast('Incoming transfer broadcast'); load(); } catch (e) { toast(e.message); } };

  $('#btn-send').onclick = async () => {
    $('#send-msg').textContent = '';
    try {
      const r = await api('/api/send/options', { method: 'POST', body: { to: $('#to').value, amount: $('#amt').value } });
      pendingSend = r; $('#m-amt').textContent = r.summary.amount + ' USDC'; $('#m-to').textContent = r.summary.to; show('#modal', true);
    } catch (e) { $('#send-msg').textContent = e.message; }
  };
  $('#m-cancel').onclick = () => { pendingSend = null; show('#modal', false); };
  $('#m-ok').onclick = async () => {
    if (!pendingSend) return;
    const r = pendingSend;
    try {
      const response = await WA.startAuthentication({ optionsJSON: r.options });
      await api('/api/send/verify', { method: 'POST', body: { challenge_id: r.challenge_id, response } });
      show('#modal', false); pendingSend = null; toast('Transfer approved and submitted'); load();
    } catch (e) { show('#modal', false); pendingSend = null; $('#send-msg').textContent = errText(e); load(); }
  };
  $('#btn-addkey').onclick = async () => {
    try {
      const r = await api('/api/passkeys/options', { method: 'POST', body: {} });
      const response = await WA.startRegistration({ optionsJSON: r.options });
      await api('/api/passkeys/verify', { method: 'POST', body: { challenge_id: r.challenge_id, response } });
      toast('Passkey added'); load();
    } catch (e) { toast(errText(e)); }
  };

  load(); setInterval(() => { if (me) load(); }, 2000);
})();

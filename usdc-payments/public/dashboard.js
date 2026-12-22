(() => {
  const { $, esc, short, usdc, time, api, toast } = D;
  let S = null;
  const st = (s) => '<span class="st ' + esc(s) + '">' + esc(s) + '</span>';

  function render() {
    const inv = S.invoices, txs = S.transfers, dl = S.deliveries;
    const paid = inv.filter((i) => i.status === 'paid' || i.status === 'late').length;
    const exc = inv.filter((i) => ['underpaid', 'overpaid', 'expired'].includes(i.status)).length + txs.filter((t) => t.match_status === 'unmatched' || t.match_status === 'duplicate').length;
    const received = inv.reduce((s, i) => s + i.received, 0);
    const delivered = dl.filter((d) => d.status === 'delivered').length;
    $('#kpis').innerHTML = [
      ['Invoices', inv.length], ['Paid', paid], ['Exceptions to review', exc + inv.filter((i) => i.status === 'late').length], ['Received, USDC', usdc(received)],
    ].map(([k, v]) => '<div class="kpi"><span>' + k + '</span><b>' + v + '</b></div>').join('');
    $('#blk').textContent = 'BLOCK ' + S.block.toLocaleString('en-US');
    $('#ep').textContent = S.endpoint_down ? 'ENDPOINT DOWN (SIMULATED)' : 'ENDPOINT OK · ' + delivered + '/' + dl.length + ' DELIVERED';
    $('#secret').textContent = S.webhook_secret;
    $('#sim-down').textContent = S.endpoint_down ? 'Restore merchant endpoint' : 'Make merchant endpoint fail (test retries)';

    $('#inv tbody').innerHTML = inv.map((i) => '<tr><td class="mono">' + esc(i.number) + '<div class="muted" style="font-size:11px">' + esc(i.description) + '</div></td><td>' + esc(i.customer) + '</td><td class="num">' + usdc(i.amount) + '</td><td class="num">' + usdc(i.received) + '</td><td>' + st(i.status) + '</td><td class="mono" title="' + esc(i.address) + '">' + short(i.address, 4) + '</td><td><a class="btn small" href="' + (window.BASE_PATH || '') + '/pay/' + esc(i.id) + '" target="_blank" rel="noopener">Payment link ↗</a></td></tr>').join('') || '<tr><td colspan="7" class="muted">No invoices yet</td></tr>';

    $('#txs tbody').innerHTML = txs.map((t) => '<tr><td class="mono" title="' + esc(t.tx_hash) + '">' + short(t.tx_hash, 5) + '<div class="muted" style="font-size:11px">' + time(t.detected_at) + '</div></td><td class="num">' + usdc(t.amount) + '</td><td class="mono" title="' + esc(t.to_addr) + '">' + short(t.to_addr, 4) + '</td><td class="mono">' + t.confirmations + '/' + S.required_confirmations + '</td><td class="mono">' + esc(t.invoice_number || '—') + '</td><td>' + st(t.confirmed_at ? t.match_status : 'detected') + '</td></tr>').join('') || '<tr><td colspan="6" class="muted">No transfers yet</td></tr>';

    $('#dlv tbody').innerHTML = dl.map((d) => '<tr><td class="mono">' + esc(d.event_id) + '<div class="muted" style="font-size:11px">' + time(d.created_at) + '</div></td><td class="mono">' + esc(d.type) + '</td><td class="mono">' + esc(d.invoice_number || '—') + '</td><td class="num">' + d.attempt + '</td><td class="mono">' + (d.response_code ?? '—') + '</td><td>' + (d.verified === 1 ? '<span class="st ok">verified</span>' : d.verified === 0 ? st('invalid') : '<span class="muted">—</span>') + '</td><td>' + st(d.status) + (d.note && d.status !== 'delivered' ? '<div class="muted" style="font-size:11px">' + esc(d.note) + '</div>' : '') + '</td><td>' + (d.status !== 'delivered' ? '<button class="small" data-retry="' + esc(d.id) + '">Retry</button>' : '') + '</td></tr>').join('') || '<tr><td colspan="8" class="muted">No webhooks yet</td></tr>';
    if (dl[0]) $('#payload').textContent = 'X-MX-Signature: ' + dl[0].signature + '\n\n' + JSON.stringify(JSON.parse(dl[0].payload), null, 2);

    $('#log').innerHTML = S.events.map((e) => '<li><time>' + time(e.ts) + '</time><span class="src ' + esc(e.source) + '">' + esc(e.source.toUpperCase()) + '</span><span>' + esc(e.message) + '</span></li>').join('');
  }

  async function refresh() { try { S = await api('/api/state'); render(); } catch (e) { /* server restarting */ } }
  refresh(); setInterval(refresh, 1500);

  $('#newinv').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    try {
      const r = await api('/api/invoices', { method: 'POST', body: { customer: $('#customer').value, description: $('#description').value, amount: $('#amount').value } });
      $('#created').classList.remove('hidden'); $('#paylink').value = r.pay_url; $('#openpay').href = r.pay_url;
      toast('Invoice ' + r.invoice.number + ' created'); refresh();
    } catch (e) { toast(e.message); }
  });
  $('#sim-unknown').onclick = async () => { await api('/api/sim/unknown', { method: 'POST', body: { amount: 75 } }); toast('Unknown transfer broadcast'); refresh(); };
  $('#sim-down').onclick = async () => { await api('/api/sim/endpoint', { method: 'POST', body: { down: !S.endpoint_down } }); refresh(); };
  $('#reset').onclick = async () => { await api('/api/reset', { method: 'POST' }); $('#created').classList.add('hidden'); toast('Sample data reset'); refresh(); };
  document.addEventListener('click', async (ev) => { const b = ev.target.closest('[data-retry]'); if (b) { await api('/api/deliveries/' + b.dataset.retry + '/retry', { method: 'POST' }); refresh(); } });
})();

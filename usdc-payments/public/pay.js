(() => {
  const { $, esc, short, usdc, dt, api, toast } = D;
  const id = location.pathname.split('/').pop();
  const text = {
    pending: 'Waiting for payment', confirming: 'Payment detected, waiting for confirmations', paid: 'Paid. Thank you!',
    underpaid: 'Partially paid: send the remaining amount', overpaid: 'Overpaid: the merchant will review the extra amount',
    late: 'Paid after the invoice expired: merchant review', expired: 'Invoice expired',
  };
  async function refresh() {
    let r; try { r = await api('/api/invoices/' + id); } catch (e) { $('#sttext').textContent = 'Invoice not found'; return; }
    const i = r.invoice;
    $('#num').textContent = '✳ ' + i.number;
    $('#amt').textContent = usdc(i.amount); $('#desc').textContent = i.description || '—'; $('#customer').textContent = i.customer;
    $('#network').textContent = r.network; $('#contract').textContent = r.usdc_contract; $('#exp').textContent = dt(i.expires_at);
    if (!$('#qr').innerHTML) $('#qr').innerHTML = r.qr_svg;
    $('#addr').value = i.address;
    $('#st').className = 'st ' + i.status; $('#st').textContent = i.status;
    $('#sttext').textContent = text[i.status] || i.status;
    const last = r.transfers[r.transfers.length - 1];
    const conf = last ? last.confirmations : 0;
    const pct = i.received >= i.amount && i.amount ? 100 : last && !last.confirmed_at ? 20 + (60 * conf) / r.required_confirmations : Math.min(100, (100 * i.received) / i.amount);
    $('#bar').style.width = pct + '%';
    $('#conf').textContent = 'Received ' + usdc(i.received) + ' of ' + usdc(i.amount) + ' USDC' + (last ? ' · ' + conf + '/' + r.required_confirmations + ' confirmations' : '');
    $('#txs').innerHTML = r.transfers.map((t) => '<div class="mono muted">tx ' + esc(short(t.tx_hash, 6)) + ' · ' + usdc(t.amount) + ' USDC · ' + esc(t.confirmed_at ? t.match_status : 'confirming') + '</div>').join('');
    $('#rest').classList.toggle('hidden', i.status !== 'underpaid');
  }
  refresh(); setInterval(refresh, 1200);
  $('#copy').onclick = () => D.copy($('#addr').value);
  document.addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-sim]'); if (!b) return;
    b.disabled = true;
    try { await api('/api/invoices/' + id + '/simulate', { method: 'POST', body: { scenario: b.dataset.sim } }); toast('Transfer broadcast to the simulated test network'); refresh(); }
    catch (e) { toast(e.message); }
    setTimeout(() => (b.disabled = false), 1500);
  });
})();

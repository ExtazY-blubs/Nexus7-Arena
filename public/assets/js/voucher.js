/* Voucher (§14): every field, QR code, PDF download and print. Only issued after approval. */
(async function () {
  'use strict';
  const { t, h, $, api, svg, money, pick, digits, qs, badge, fmtDateTime } = NX7;
  const ref = qs('ref') || '';
  const main = $('#main');
  main.innerHTML = `<section class="band tight"><div class="wrap mid" id="box">${NX7.skeleton(1)}</div></section>`;
  await NX7.shell({ active: '/account/' });
  NX7.load($('#box'), async () => {
    let d;
    // v8.26.2 no request without a booking ID (it used to ask for /api/vouchers/ and get a 404)
    if (!ref) { $('#box').innerHTML = NX7.emptyState({ icon: 'ticket', level: 1, title: t('no_voucher'), action: `<a class="btn btn-primary" href="/account/#/bookings">${h(t('nav_my_bookings'))}</a>` }); return; }
    try { d = await api.get('/api/vouchers/' + encodeURIComponent(ref)); }
    catch (e) { if (e.status === 404) { $('#box').innerHTML = NX7.emptyState({ icon: 'ticket', level: 1, title: t('no_voucher'), text: e.message, action: `<a class="btn btn-primary" href="/booking.html?ref=${encodeURIComponent(ref)}">${h(t('view_booking'))}</a>` }); return; } throw e; }
    const b = d.booking;
    $('#box').innerHTML = `<h1 class="sr-only">${h(t('booking_voucher'))} ${h(d.voucher_no)}</h1><div class="ticket"><div class="t-head"><span data-logo data-on-dark></span><div class="t-id"><span class="t-kind">${h(t('booking_voucher'))}</span><b class="num">${h(d.voucher_no)}</b></div></div>
      <div class="t-body"><dl class="kv"><dt>${h(t('voucher_no'))}</dt><dd class="num">${h(d.voucher_no)}</dd><dt>${h(t('booking_id'))}</dt><dd class="num">${h(b.reference)}</dd><dt>${h(t('customer'))}</dt><dd>${h(d.customer.name)}</dd><dt>${h(t('customer_id'))}</dt><dd class="num">${h(d.customer.customer_code || t('guest'))}</dd><dt>${h(t('mobile'))}</dt><dd class="num">${h(d.customer.mobile)}</dd>
        <dt>${h(t('facility'))}</dt><dd>${h(pick(b, 'activity_name'))}</dd><dt>${h(t('resource'))}</dt><dd>${h(b.units.map((u) => pick(u, 'name')).join(', ') || b.unit_labels)}</dd><dt>${h(t('date'))}</dt><dd>${h(b.date_label)}</dd><dt>${h(t('start_end'))}</dt><dd class="num">${h(b.time_label)}</dd>
        <dt>${h(t('total'))}</dt><dd class="num">${money(b.total)}</dd><dt>${h(t('advance_paid'))}</dt><dd class="num">${money(b.paid)}</dd><dt>${h(t('due'))}</dt><dd class="num">${money(b.due)}</dd>
        <dt>${h(t('payment_status'))}</dt><dd>${badge(b.payment_status)}</dd><dt>${h(t('booking_status'))}</dt><dd>${badge(b.booking_status)}</dd><dt>${h(t('voucher_status'))}</dt><dd>${badge(d.voucher_status)}</dd>
        <dt>${h(t('approved_by'))}</dt><dd>${h(d.approval.approved_by || '—')} ${d.approval.approved_at ? '· ' + h(fmtDateTime(d.approval.approved_at)) : ''}</dd></dl>
        <div style="display:grid;justify-items:center;gap:8px"><div class="qr">${d.qr_svg}</div><small class="muted">${h(t('scan_to_validate'))}</small></div></div>
      <div class="perf"></div><div class="t-body" style="display:block"><p class="small" style="margin:0 0 8px"><b>${h(t('address'))}:</b> ${NX7.venueAddress(NX7.settingsNow())}</p><div class="row no-print" style="margin-bottom:8px">${NX7.mapButtons()}</div><p class="small muted">${h(pick(d, 'terms'))}</p></div></div>
      <div class="row no-print" style="margin-top:16px"><a class="btn btn-primary" href="/api/vouchers/${encodeURIComponent(ref)}/pdf" target="_blank" rel="noopener">${svg('download')} ${h(t('download_pdf'))}</a><button class="btn btn-glass" type="button" id="printBtn">${svg('print')} ${h(t('print'))}</button><a class="btn btn-ghost" href="/booking.html?ref=${encodeURIComponent(ref)}">${h(t('view_booking'))}</a></div>`;
    NX7.paintLogos();
    $('#printBtn').addEventListener('click', () => print());
  });
})();

/* v8.2 Master voucher for a recurring booking: ONE QR and every date (dd/mm/yy) with its status, PDF and print. */
(async function () {
  'use strict';
  if (NX7.stale(document.currentScript)) return; // v8.26 a newer page was opened before this one arrived
  const { t, h, $, api, svg, money, pick, digits, qs, badge } = NX7;
  const code = qs('code') || '';
  const main = $('#main');
  main.innerHTML = `<section class="band tight"><div class="wrap mid" id="box">${NX7.skeleton(1)}</div></section>`;
  await NX7.shell({ active: '/account/' });
  NX7.load($('#box'), async () => {
    let d;
    // v8.26.2 no request without a series code (it used to ask for /api/me/recurring//voucher)
    if (!code) { $('#box').innerHTML = NX7.emptyState({ icon: 'ticket', level: 1, title: t('no_voucher'), action: `<a class="btn btn-primary" href="/account/#/recurring">${h(t('nav_recurring'))}</a>` }); return; }
    try { d = await api.get('/api/me/recurring/' + encodeURIComponent(code) + '/voucher'); }
    catch (e) { if (e.status === 404 || e.status === 401) { $('#box').innerHTML = NX7.emptyState({ icon: 'ticket', level: 1, title: t('no_voucher'), text: e.message, action: `<a class="btn btn-primary" href="/account/#/recurring">${h(t('nav_recurring'))}</a>` }); return; } throw e; }
    const st = (x) => x.cancellation === 'requested' ? badge('pending', t('cx_requested')) : x.cancellation === 'refund_pending' ? badge('cancelled', t('cx_refund_pending')) : x.cancellation === 'refunded' ? badge('ok', t('cx_refunded')) : badge(x.status);
    $('#box').innerHTML = `<h1 class="sr-only">${h(t('mv_title'))} ${h(d.code)}</h1><div class="ticket mv"><div class="t-head"><span data-logo data-on-dark></span><div class="t-id"><span class="t-kind">${h(t('mv_title'))}</span><b class="num">${h(d.code)}</b></div></div>
      <div class="t-body"><dl class="kv"><dt>${h(t('customer'))}</dt><dd>${h(d.customer.name)}</dd><dt>${h(t('customer_id'))}</dt><dd class="num">${h(d.customer.customer_code || '')}</dd>
        <dt>${h(t('facility'))}</dt><dd>${h(pick(d, 'facility'))}${d.unit_code ? ' · ' + h(d.unit_code) : ''}</dd><dt>${h(t('time'))}</dt><dd class="num">${h(d.time_label)}</dd>
        <dt>${h(t('mv_dates'))}</dt><dd class="num">${h(digits(d.start_label))} – ${h(digits(d.end_label))} · ${h(t('mv_sessions', { n: digits(d.sessions) }))}</dd>
        <dt>${h(t('total'))}</dt><dd class="num">${money(d.total)}</dd><dt>${h(t('advance_paid'))}</dt><dd class="num">${money(d.paid)}</dd><dt>${h(t('due'))}</dt><dd class="num">${money(d.due)}</dd>
        <dt>${h(t('payment_status'))}</dt><dd>${badge(d.payment_status)}</dd><dt>${h(t('booking_status'))}</dt><dd>${badge(d.status)} ${NX7.sampleTag(d.is_sample)}</dd></dl>
        <div style="display:grid;justify-items:center;gap:8px"><div class="qr">${d.qr_svg}</div><small class="muted" style="max-width:220px;text-align:center">${h(t('mv_qr_note'))}</small></div></div>
      <div class="perf"></div>
      <div class="t-body" style="display:block"><div class="table-wrap mv-dates"><table class="table"><thead><tr><th>#</th><th>${h(t('date'))}</th><th>${h(t('time'))}</th><th>${h(t('booking_id'))}</th><th>${h(t('status'))}</th></tr></thead>
        <tbody>${d.dates.map((x, i) => `<tr class="${['cancelled', 'rejected', 'expired'].includes(x.status) ? 'is-off' : ''}"><td class="num">${h(digits(i + 1))}</td><td class="num"><b>${h(digits(x.date))}</b></td><td class="num">${h(x.time)}</td><td class="num small">${h(x.reference)}</td><td>${st(x)}</td></tr>`).join('')}</tbody></table></div>
        <p class="small muted" style="margin-top:12px">${h(pick(d, 'terms'))}</p></div></div>
      <div class="row no-print" style="margin-top:16px"><a class="btn btn-primary" href="/api/me/recurring/${encodeURIComponent(d.code)}/voucher.pdf" target="_blank" rel="noopener">${svg('download')} ${h(t('download_pdf'))}</a><button class="btn btn-glass" type="button" id="printBtn">${svg('print')} ${h(t('print'))}</button><a class="btn btn-ghost" href="/account/#/recurring/${encodeURIComponent(d.code)}">${h(t('nav_recurring'))}</a></div>`;
    NX7.paintLogos();
    $('#printBtn').addEventListener('click', () => print());
  });
})();

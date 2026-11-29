/* Admin modules A–G: Dashboard, Booking Management, Facility Management, Customers, Payments, Recurring, Vouchers. */
(function () {
  'use strict';
  const { h, $, $$, api, svg, money, toast, actIcon } = NX7;
  const A = window.ADM;

  // =============================================================== A. Dashboard (§20.2)
  A.page('', { title: 'Overview', perm: 'overview.view', async render(v) {
    const d = await api.get('/api/admin/overview');
    const k = d.kpis;
    const showMoney = k.today_revenue !== undefined;
    const qa = [['#/bookings/new', 'plus', 'New booking', 'bookings.create'], ['#/approvals', 'check', 'Approvals', 'bookings.view'], ['#/payments/verify', 'wallet', 'Verify payments', 'payments.view'], ['#/pos', 'coffee', 'POS sale', 'pos.sell'], ['#/checkin', 'qr', 'QR check-in', 'vouchers.checkin'], ['#/calendar', 'cal', 'Calendar', 'calendar.view']].filter((x) => A.can(x[3]));
    v.innerHTML = A.head(`Good ${new Date().getHours() < 12 ? 'morning' : 'day'}, ${A.me.full_name.split(' ')[0]}`, `Business day ${A.d(d.today)} · 06:00 – 03:00`, A.can('bookings.create') ? `<a class="btn btn-primary" href="#/bookings/new">${svg('plus')} New booking</a>` : '') +
      `${d.sample_data ? `<p class="note warn" style="margin-bottom:16px">${svg('warn')} This database contains SAMPLE data for trying the system. Before going live run <code class="k">npm run reset:clean</code> (see README).</p>` : ''}
      <div class="row" style="margin-bottom:16px">${qa.map(([href, ic, l]) => `<a class="chip" href="${href}">${svg(ic)} ${h(l)}</a>`).join('')}</div>
      <div class="grid g-kpi">${A.kpi('cal', k.total_bookings, 'Total bookings', { href: '#/bookings' })}${A.kpi('clock', k.today_bookings, "Today's bookings", { href: '#/calendar' })}
        ${showMoney ? A.kpi('cash', k.today_revenue, "Today's revenue", { isMoney: true, href: '#/finance' }) + A.kpi('chart', k.monthly_revenue, 'Monthly revenue', { isMoney: true, href: '#/finance' }) : ''}
        ${A.kpi('check', k.pending_approvals, 'Pending approvals', { href: '#/approvals' })}${A.kpi('wallet', k.pending_payments, 'Pending payments', { href: '#/payments/verify' })}
        ${A.kpi('users', k.total_customers, 'Total customers', { href: '#/customers' })}${A.kpi('grid', k.available_facilities, 'Available facilities', { href: '#/facilities', sub: `${k.units_free_now}/${k.units_total} areas free now` })}
        ${A.kpi('bolt', k.active_bookings, 'Active bookings now', { sub: `${k.upcoming_today} more today` })}${showMoney ? A.kpi('receipt', k.today_expenses, "Today's expenses", { isMoney: true, href: '#/expenses' }) + A.kpi('coffee', k.items_sales_today, 'Additional items sales', { isMoney: true, href: '#/items/sales' }) : ''}
        ${A.kpi('trophy', k.upcoming_tournaments, 'Upcoming tournaments', { href: '#/tournaments' })}${k.refunds_pending ? A.kpi('refresh', k.refunds_pending, 'Refunds to approve', { href: '#/refunds' }) : ''}${k.low_stock ? A.kpi('warn', k.low_stock, 'Low stock items', { href: '#/items/inventory?status=low' }) : ''}
        ${d.sms_to_check !== undefined ? A.kpi('mail', d.sms_to_check, 'SMS to check', { href: '#/sms' }) : ''}</div>
      <div class="split" style="margin-top:20px"><div class="stack">
        ${d.chart_revenue ? `<div class="card"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">Revenue · last 14 days</h2>${A.csv('revenue', A.addDays(d.today, -13), d.today)}</div>${NX7.barChart(d.chart_revenue.map((x) => ({ label: x.date, short: x.date.slice(8), booking: x.booking, sales: x.sales, expenses: x.expenses })), { keys: ['booking', 'sales', 'expenses'], labels: ['Bookings', 'Additional items', 'Expenses'], fmt: (n) => '৳' + NX7.num(n) })}</div>` : ''}
        <div class="card"><div class="row between"><h2 style="font-size:var(--fs-h3);margin:0">Coming up</h2><a href="#/calendar">Calendar</a></div>${A.table([['When', (b) => `<b>${h(b.date_label)}</b><br><span class="small muted num">${h(b.time_label)}</span>`], ['Facility', (b) => `${actIcon(b.activity)} ${h(b.activity_name_en)} <span class="small muted">${h(b.unit_labels)}</span>`], ['Customer', (b) => h(b.customer.full_name)], ['Status', (b) => A.badge(b.display_status)], ['', (b) => `<a class="btn btn-sm btn-glass" href="#/bookings/${b.id}">Open</a>`, { cls: 'actions' }]], d.upcoming, { empty: A.empty('cal', 'Nothing coming up', 'New bookings appear here.') })}</div>
      </div><div class="stack">
        <div class="card"><h2 style="font-size:var(--fs-h3)"><span class="live-dot"></span> Live right now</h2><ul class="list">${d.live.map((u) => `<li><span class="ico-circle">${svg(u.state === 'free' ? 'check' : u.state === 'maintenance' ? 'tool' : 'bolt')}</span><div style="flex:1"><b>${h(u.name_en)}</b><div class="small muted">${u.state === 'free' ? 'Free' : u.state === 'maintenance' ? `Maintenance until ${h(u.until)}` : `In use${u.activity ? ' · ' + h(A.act(u.activity).name_en) : ''} until ${h(u.until)}`}</div></div>${A.badge(u.state === 'free' ? 'available' : u.state === 'maintenance' ? 'unavailable' : 'active', u.state === 'free' ? 'Free' : u.state === 'maintenance' ? 'Maintenance' : 'In use')}</li>`).join('')}</ul></div>
        ${d.chart_facilities.length ? `<div class="card"><h2 style="font-size:var(--fs-h3)">Bookings by facility · 30 days</h2>${NX7.donut(d.chart_facilities.map((x) => ({ label: A.act(x.activity).name_en, value: x.n })))}</div>` : ''}
      </div></div>`;
  } });

  // =============================================================== B. Booking Management
  function bookingRows(list) {
    return A.table([
      ['Booking', (b) => `<a href="#/bookings/${b.id}"><b class="num">${h(b.reference)}</b></a> ${A.sample(b.is_sample)}<div class="small muted">${h(A.label(b.source))}${b.recurring_code ? ' · ' + h(b.recurring_code) : ''}</div>`],
      ['When', (b) => `${h(b.date_label)}<div class="small muted num">${h(b.time_label)}</div>`],
      ['Facility', (b) => `${actIcon(b.activity)} ${h(b.activity_name_en)}<div class="small muted">${h(b.unit_labels)}</div>`],
      ['Customer', (b) => `${h(b.customer.full_name)}<div class="small muted">${h(b.customer.mobile || '')} ${b.customer.type === 'guest' ? '· guest' : ''}</div>`],
      ['Booking', (b) => A.badge(b.display_status)], ['Payment', (b) => A.badge(b.payment_status)],
      ['Total / due', (b) => `<b class="num">${money(b.total)}</b><div class="small muted num">due ${money(b.due)}</div>`],
      ['', (b) => `<a class="btn btn-sm btn-glass" href="#/bookings/${b.id}">Open</a>`, { cls: 'actions' }],
    ], list, { empty: A.empty('cal', 'No bookings match', 'Try other filters.') });
  }
  A.page('bookings', { title: 'All bookings', perm: 'bookings.view', async render(v, p, q) {
    const f = Object.fromEntries(q.entries());
    const page = +(f.page || 1);
    const qs = new URLSearchParams({ ...f, page }).toString();
    const d = await api.get('/api/admin/bookings?' + qs);
    const acts = A.meta.activities;
    v.innerHTML = A.head(f.status === 'history' ? 'Booking history' : 'All bookings', `${d.total} booking(s)`, `${A.csv('bookings', f.from, f.to)}${A.can('bookings.create') ? `<a class="btn btn-primary" href="#/bookings/new">${svg('plus')} New booking</a>` : ''}`) +
      `<form class="toolbar" id="flt"><input class="input" name="q" placeholder="Search ref, name, mobile, customer ID" value="${h(f.q || '')}" aria-label="Search">
        <select class="input" name="status" aria-label="Status"><option value="">Any status</option>${['active', 'history', 'pending', 'on_hold', 'approved', 'completed', 'cancelled', 'rejected', 'expired', 'no_show'].map((s) => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${A.label(s)}</option>`).join('')}</select>
        <select class="input" name="payment_status" aria-label="Payment"><option value="">Any payment</option>${['unpaid', 'pending_verification', 'partially_paid', 'paid', 'covered_by_series', 'refunded', 'partially_refunded', 'rejected'].map((s) => `<option value="${s}" ${f.payment_status === s ? 'selected' : ''}>${A.label(s)}</option>`).join('')}</select>
        <select class="input" name="activity" aria-label="Facility"><option value="">All facilities</option>${acts.map((a) => `<option value="${a.code}" ${f.activity === a.code ? 'selected' : ''}>${h(a.name_en)}</option>`).join('')}</select>
        <select class="input" name="source" aria-label="Source"><option value="">Any source</option>${['online', 'guest', 'admin', 'phone', 'walk_in', 'recurring', 'tournament'].map((s) => `<option value="${s}" ${f.source === s ? 'selected' : ''}>${A.label(s)}</option>`).join('')}</select>
        <input class="input" type="date" name="from" value="${h(f.from || '')}" aria-label="From"><input class="input" type="date" name="to" value="${h(f.to || '')}" aria-label="To">
        <button class="btn btn-glass" type="submit">${svg('filter')} Filter</button><a class="btn btn-ghost" href="#/bookings">Clear</a></form>
      <div class="card pad-sm">${bookingRows(d.bookings)}</div>
      <div class="row between" style="margin-top:12px"><span class="small muted">Page ${page} of ${Math.max(1, Math.ceil(d.total / d.size))}</span><div class="row">${page > 1 ? `<a class="btn btn-sm btn-glass" href="#/bookings?${new URLSearchParams({ ...f, page: page - 1 })}">Previous</a>` : ''}${page * d.size < d.total ? `<a class="btn btn-sm btn-glass" href="#/bookings?${new URLSearchParams({ ...f, page: page + 1 })}">Next</a>` : ''}</div></div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); const o = Object.fromEntries([...new FormData(e.target)].filter(([, x]) => x)); A.go('#/bookings?' + new URLSearchParams(o)); });
  } });

  A.page('bookings/:id', { title: 'Booking', perm: 'bookings.view', async render(v, [id]) {
    const b = await api.get('/api/admin/bookings/' + id);
    const tr = b.allowed_transitions || [];
    const permFor = { approved: 'bookings.approve', rejected: 'bookings.approve', on_hold: 'bookings.approve', pending: 'bookings.approve', cancelled: 'bookings.cancel', completed: 'bookings.edit', no_show: 'bookings.edit' };
    const btn = { approved: ['btn-primary', 'check', 'Approve'], rejected: ['btn-danger', 'ban', 'Reject'], on_hold: ['btn-glass', 'clock', 'Put on hold'], pending: ['btn-glass', 'refresh', 'Back to pending'], cancelled: ['btn-danger', 'ban', 'Cancel'], completed: ['btn-ok', 'flag', 'Mark completed'], no_show: ['btn-danger', 'ban', 'No-show'] };
    v.innerHTML = A.head(`${b.activity_name_en} · ${b.reference}`, `${A.label(b.source)} booking ${A.sample(b.is_sample)}`, `<a class="btn btn-glass" href="#/bookings">${svg('back')} Back</a>`) +
      `<div class="split"><div class="stack">
        <div class="card stack"><div class="row between"><div class="row">${A.badge(b.display_status)} ${A.badge(b.payment_status)} ${b.voucher ? A.badge(b.voucher.status, 'Voucher ' + b.voucher.status) : ''}</div><div class="row">${tr.filter((t2) => A.can(permFor[t2])).map((t2) => `<button class="btn btn-sm ${btn[t2][0]}" type="button" data-to="${t2}">${svg(btn[t2][1])} ${btn[t2][2]}</button>`).join('')}</div></div>
          ${b.status_reason ? `<p class="note warn">${svg('info')} ${h(b.status_reason)}</p>` : ''}
          <dl class="kv"><dt>Date</dt><dd>${h(b.date_label)}</dd><dt>Time</dt><dd class="num">${h(b.time_label)} (${b.hours} h)</dd><dt>Resource</dt><dd>${h(b.unit_labels)}</dd>${b.quantity > 1 ? `<dt>Swimmers</dt><dd>${b.quantity}</dd>` : ''}${b.players ? `<dt>Players</dt><dd>${b.players}</dd>` : ''}
            <dt>Customer</dt><dd>${b.customer.type === 'guest' ? `${h(b.customer.full_name)} · ${h(b.customer.mobile)} <span class="badge">Guest</span>` : `<a href="#/customers/${b.customer.id}">${h(b.customer.full_name)}</a> · ${h(b.customer.mobile)} · <span class="num">${h(b.customer.customer_code)}</span>`}</dd>
            ${b.recurring_id ? `<dt>Recurring</dt><dd><a href="#/recurring/${b.recurring_id}">${h(b.recurring_code)}</a></dd>` : ''}<dt>Created by</dt><dd>${h(b.created_by || (b.source === 'guest' ? 'Guest (website)' : 'Customer (website)'))} · ${A.dt(b.created_at)}</dd>
            ${b.approved_by ? `<dt>Approved by</dt><dd>${h(b.approved_by)} · ${A.dt(b.approved_at)}</dd>` : ''}${b.customer_note ? `<dt>Customer note</dt><dd>${h(b.customer_note)}</dd>` : ''}</dl>
          <div class="divider"></div>
          ${b.segments.map((s) => `<div class="sum-row"><span>${A.label(s.label)} ${h(s.from)}–${h(s.to)} @ ${money(s.rate_per_hour)}/h</span><span class="num">${money(s.amount)}</span></div>`).join('')}
          ${(b.discount_lines || []).map((l) => `<div class="sum-row" style="color:var(--ok)"><span>${h(l.name)}</span><span class="num">−${money(l.amount)}</span></div>`).join('')}
          <div class="sum-row total"><span>Total</span><b class="num">${money(b.total)}</b></div><div class="sum-row"><span>Advance required</span><span class="num">${money(b.advance)}</span></div><div class="sum-row"><span>Paid (verified, net of refunds)</span><span class="num">${money(b.paid)}</span></div><div class="sum-row"><span><b>Due</b></span><b class="num">${money(b.due)}</b></div>
          <div class="row">${A.can('bookings.reschedule') && ['pending', 'on_hold', 'approved'].includes(b.booking_status) ? `<button class="btn btn-glass btn-sm" type="button" id="resch">${svg('cal')} Reschedule</button>` : ''}
            ${A.can('payments.record') && !b.recurring_id && ['pending', 'on_hold', 'approved', 'completed'].includes(b.booking_status) && b.due > 0 ? `<button class="btn btn-glass btn-sm" type="button" id="recPay">${svg('cash')} Record payment</button> <button class="btn btn-ok btn-sm" type="button" id="collectDue">${svg('cash')} Collect full due ${money(b.due)} (cash)</button>` : ''}
            ${A.can('refunds.request') && b.paid > 0 ? `<button class="btn btn-glass btn-sm" type="button" id="refund">${svg('refresh')} Refund</button>` : ''}
            ${b.voucher ? `<a class="btn btn-glass btn-sm" href="/api/admin/vouchers/${b.id}/pdf" target="_blank" rel="noopener">${svg('download')} Voucher PDF</a>` : ''}
            ${A.can('vouchers.manage') && b.booking_status === 'approved' ? `<button class="btn btn-ghost btn-sm" type="button" data-vact="reissue">${svg('refresh')} Re-issue voucher QR</button>` : ''}</div></div>
        ${b.payments ? `<div class="card"><h2 style="font-size:var(--fs-h3)">Payments</h2>${A.table([['Method', (p) => h(p.method)], ['Amount', (p) => `<b class="num">${money(p.amount)}</b>`], ['TrxID / sender', (p) => `<span class="num">${h(p.trx_id || '—')}</span><div class="small muted">${h(p.sender_number || '')}</div>`],
          ['Status', (p) => `${A.badge(p.status)}${p.review_status ? A.badge('needs_review', 'Needs review') : ''}<div class="small muted">${h(p.verified_via ? 'via ' + p.verified_via : '')} ${h(p.decision_reason || '')}</div>`], ['Receipt', (p) => `<span class="num">${h(p.receipt_no || '—')}</span>`],
          ['', (p) => p.status === 'pending_verification' && A.can('payments.verify') ? `<button class="btn btn-sm btn-ok" type="button" data-pv="${p.id}" data-d="verified">Verify</button> <button class="btn btn-sm btn-danger" type="button" data-pv="${p.id}" data-d="rejected">Reject</button>` : '', { cls: 'actions' }]], b.payments, { empty: '<p class="muted">No payments yet.</p>' })}</div>` : ''}
      </div><div class="stack">
        <div class="card"><h3>Internal note</h3><textarea class="input" id="note" ${A.can('bookings.edit') ? '' : 'disabled'} placeholder="Only staff can see this">${h(b.internal_note || '')}</textarea>${A.can('bookings.edit') ? `<button class="btn btn-sm btn-glass" type="button" id="saveNote" style="margin-top:8px">Save note</button>` : ''}</div>
        ${b.reservation ? `<div class="card"><h3>Reserved units</h3><ul class="list">${b.reservation.units.map((u) => `<li>${svg('lock')} ${h(u.name_en)} ${u.quantity > 1 ? `× ${u.quantity}` : ''}</li>`).join('')}</ul></div>` : ''}
        <div class="card"><h3>History</h3><ul class="list">${b.history.map((x) => `<li><span class="ico-circle">${svg('log')}</span><div><b>${h(A.label(x.action.replace('booking.', '')))}</b><div class="small muted">${h(x.actor_name || x.actor_type)} · ${A.dt(x.created_at)}</div>${x.reason ? `<div class="small">${h(x.reason)}</div>` : ''}</div></li>`).join('')}</ul></div>
      </div></div>`;
    $$('[data-to]', v).forEach((bt) => bt.addEventListener('click', async () => {
      const to = bt.dataset.to; let reason = null;
      if (['rejected', 'on_hold', 'cancelled', 'no_show'].includes(to)) { reason = await A.reason(`${btn[to][2]} booking`, { cls: to === 'on_hold' ? 'btn-primary' : 'btn-danger' }); if (reason == null) return; }
      else if (!(await A.confirm(`${btn[to][2]} booking?`, to === 'approved' ? 'The slot is re-checked and the voucher is issued.' : 'This changes the booking status.'))) return;
      A.act$(() => api.post(`/api/admin/bookings/${id}/status`, { to, reason }), 'Booking updated');
    }));
    $$('[data-pv]', v).forEach((bt) => bt.addEventListener('click', () => decidePayment(+bt.dataset.pv, bt.dataset.d)));
    $('#saveNote')?.addEventListener('click', () => A.act$(() => api.post(`/api/admin/bookings/${id}/note`, { internal_note: $('#note').value }), 'Note saved'));
    $('#recPay')?.addEventListener('click', () => recordPayment(`/api/admin/bookings/${id}/payments`, b.due));
    // One click (from the AI Studio site): the customer paid the whole remaining due in cash at the counter.
    $('#collectDue')?.addEventListener('click', async () => {
      if (!(await A.confirm(`Collect ${money(b.due)} in cash?`, 'Records a verified cash payment for the full remaining due, with a receipt number. Use "Record payment" for other methods or part payments.', 'Collect'))) return;
      A.act$(() => api.post(`/api/admin/bookings/${id}/payments`, { method: 'cash', amount: b.due, note: 'Full due collected at the counter' }), 'Due collected — receipt issued');
    });
    $('#refund')?.addEventListener('click', () => A.form({ title: 'Refund', intro: `<p class="note">${svg('info')} Refunds never edit the original payment. Without "approve refunds" permission this creates a request for approval.</p>`,
      fields: [{ name: 'amount', label: 'Amount (৳)', type: 'money', value: b.paid, required: true }, { name: 'method', label: 'Paid back by', type: 'select', options: A.meta.payment_methods.map((m) => [m.code, m.name_en]) }, { name: 'reason', label: 'Reason', type: 'textarea', required: true, full: true }],
      submit: async (f) => { await api.post(`/api/admin/bookings/${id}/refunds`, f); toast('Refund saved'); A.reload(); } }));
    $('#resch')?.addEventListener('click', () => reschedule(b));
    $$('[data-vact]', v).forEach((bt) => bt.addEventListener('click', async () => { const r = await A.reason('Re-issue voucher QR', { text: 'The old QR code stops working.' }); if (r) A.act$(() => api.post(`/api/admin/vouchers/${id}/reissue`, { reason: r }), 'Voucher re-issued'); }));
  } });

  async function decidePayment(pid, decision) {
    let reason = null;
    if (decision === 'rejected') { reason = await A.reason('Reject payment', { cls: 'btn-danger', text: 'The customer sees this reason and gets a new 15-minute window to submit a correct payment.' }); if (reason == null) return; }
    else if (!(await A.confirm('Verify payment?', 'Only verify after you have checked the money arrived (business phone / bank). Verification cannot be undone.', 'Verify', 'btn-ok'))) return;
    A.act$(() => api.post(`/api/admin/payments/${pid}/decide`, { decision, reason }), decision === 'verified' ? 'Payment verified' : 'Payment rejected');
  }
  A.decidePayment = decidePayment;
  function recordPayment(url, due) {
    return A.form({ title: 'Record payment received', intro: `<p class="note">${svg('info')} For money you received yourself (cash at the counter or a wallet payment you checked on the business phone). It is saved as verified with a receipt number.</p>`,
      fields: [{ name: 'method', label: 'Method', type: 'select', options: A.meta.payment_methods.map((m) => [m.code, m.name_en]) }, { name: 'amount', label: 'Amount (৳)', type: 'money', value: due, required: true },
        { name: 'trx_id', label: 'Transaction ID (not for cash)', placeholder: 'e.g. 8N7A6B5C4D' }, { name: 'sender_number', label: 'Sender number (optional)', type: 'tel' }, { name: 'note', label: 'Note', full: true }],
      submit: async (f) => { await api.post(url, f); toast('Payment recorded'); A.reload(); } });
  }
  A.recordPayment = recordPayment;
  function reschedule(b) {
    const a = A.act(b.activity);
    return A.form({ title: 'Reschedule booking', intro: '<p class="muted">The new time is reserved first; the old time is only released if the new one is free.</p>',
      fields: [{ name: 'date', label: 'Date', type: 'date', value: b.booking_date, required: true }, { name: 'start_minute', label: 'Start', type: 'minute', from: a.open_minute, to: a.close_minute - a.slot_minutes, step: a.slot_minutes, value: Math.round((b.start_at - NX7.toEpoch(b.booking_date)) / 60) },
        { name: 'duration_minutes', label: 'Duration', type: 'select', options: [60, 120, 180, 240].filter((x) => x >= a.min_minutes && x <= a.max_minutes).map((x) => [x, `${x / 60} h`]), value: (b.end_at - b.start_at) / 60 },
        ...(a.unit_mode === 'one_unit' ? [{ name: 'unit_code', label: 'Resource', type: 'select', options: [['', 'Any free'], ...a.units.map((u) => [u.code, u.name_en])] }] : []),
        { name: 'reprice', label: 'Recalculate the price for the new time', type: 'checkbox', value: true }, { name: 'reason', label: 'Reason', type: 'textarea', required: true, full: true }],
      submit: async (f) => { await api.post(`/api/admin/bookings/${b.id}/reschedule`, { ...f, start_minute: +f.start_minute, duration_minutes: +f.duration_minutes }); toast('Rescheduled'); A.reload(); } });
  }

  // ---- New booking (walk-in / phone / admin), same engine and conflict check
  A.page('bookings/new', { title: 'New booking', perm: 'bookings.create', async render(v) {
    const acts = A.meta.activities.filter((a) => a.active);
    v.innerHTML = A.head('New booking', 'Walk-in, phone or admin booking — the same price engine and conflict check as the website.') + `<div class="split"><form class="card stack" id="nb" novalidate>
      <h2 style="font-size:var(--fs-h3)">Customer</h2><div class="field"><label for="cs">Find customer (name, mobile, ID)</label><input id="cs" class="input" autocomplete="off" placeholder="Type to search"><div id="csr" class="stack-sm"></div></div>
      <input type="hidden" name="customer_id"><div class="form-grid" id="newCust"><div class="field"><label for="cn">Or new customer: name</label><input id="cn" name="customer_name" class="input"></div><div class="field"><label for="cm">Mobile</label><input id="cm" name="customer_mobile" class="input" inputmode="tel"></div></div>
      <h2 style="font-size:var(--fs-h3)">Booking</h2><div class="form-grid"><div class="field"><label for="ac">Facility</label><select id="ac" name="activity" class="input">${acts.map((a) => `<option value="${a.code}">${h(a.name_en)}</option>`).join('')}</select></div>
        <div class="field"><label for="dt">Date</label><input id="dt" name="date" type="date" class="input" value="${A.today()}"></div><div class="field"><label for="src">Source</label><select id="src" name="source" class="input"><option value="walk_in">Walk-in</option><option value="phone">Phone</option><option value="admin">Admin</option></select></div>
        <div class="field" id="unitF"><label for="un">Resource</label><select id="un" name="unit_code" class="input"></select></div><div class="field" id="qtyF"><label for="qt">Swimmers</label><input id="qt" name="quantity" type="number" min="1" value="1"></div>
        <div class="field"><label for="cp">Coupon (optional)</label><input id="cp" name="coupon_code" class="input"></div>${A.can('pricing.edit') ? `<div class="field"><label for="po">Price override (৳, optional)</label><input id="po" name="price_override" type="number" min="0"><span class="hint">Audited. Leave empty to use the rate card.</span></div>` : ''}
        <div class="field full"><label for="in">Internal note</label><input id="in" name="internal_note" class="input"></div></div>
      <div id="slotPick"></div>
      ${A.can('bookings.approve') ? `<label class="switch"><input type="checkbox" name="approve" checked><span class="track"></span>Approve immediately (issues the voucher)</label>` : ''}
      ${A.can('payments.record') ? `<details class="card solid pad-sm"><summary><b>Record a payment now (optional)</b></summary><div class="form-grid" style="margin-top:12px"><div class="field"><label for="pm">Method</label><select id="pm" class="input">${A.meta.payment_methods.map((m) => `<option value="${m.code}">${h(m.name_en)}</option>`).join('')}</select></div><div class="field"><label for="pa">Amount</label><input id="pa" type="number" min="0"></div><div class="field"><label for="pt">TrxID (not for cash)</label><input id="pt" class="input"></div></div></details>` : ''}
      <p class="form-err" hidden></p><button class="btn btn-primary btn-lg" type="submit" id="go" disabled>${svg('check')} Create booking</button></form>
      <aside class="card summary"><h2 style="font-size:var(--fs-h3)">Quote</h2><div id="quote"><p class="muted">Pick a start time.</p></div></aside></div>`;
    const st = { minute: null, dur: 60 };
    let custSearch = null;
    $('#cs').addEventListener('input', (e) => { clearTimeout(custSearch); const q = e.target.value.trim(); if (q.length < 2) { $('#csr').innerHTML = ''; return; } custSearch = setTimeout(async () => {
      const d = await api.get('/api/admin/customers?q=' + encodeURIComponent(q));
      $('#csr').innerHTML = d.customers.map((c) => `<button type="button" class="unit" data-c="${c.id}" data-n="${h(c.full_name)}"><b>${h(c.full_name)}</b> · ${h(c.mobile)} <span class="small muted num">${h(c.customer_code)}</span> ${c.status !== 'active' ? A.badge('blocked') : ''}</button>`).join('') || '<p class="small muted">No match — enter a new customer below.</p>';
    }, 250); });
    $('#csr').addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; $('[name="customer_id"]').value = b.dataset.c; $('#csr').innerHTML = `<p class="note ok">${svg('check')} ${h(b.dataset.n)} <button class="linkbtn" type="button" id="clr">change</button></p>`; $('#newCust').hidden = true; $('#clr').addEventListener('click', () => { $('[name="customer_id"]').value = ''; $('#csr').innerHTML = ''; $('#newCust').hidden = false; }); });
    const act = () => acts.find((a) => a.code === $('#ac').value);
    async function slots() {
      const a = act();
      $('#unitF').hidden = a.unit_mode !== 'one_unit'; $('#qtyF').hidden = a.unit_mode !== 'capacity';
      $('#un').innerHTML = `<option value="">Any free</option>` + a.units.map((u) => `<option value="${u.code}">${h(u.name_en)}</option>`).join('');
      st.minute = null; st.dur = a.min_minutes;
      const av = await api.get(`/api/admin/availability?activity=${a.code}&date=${$('#dt').value}`);
      st.av = av;
      $('#slotPick').innerHTML = `<div class="row between"><span class="label">Start time</span><div class="stepper"><button type="button" id="dm">−</button><output id="do">${st.dur / 60} h</output><button type="button" id="dp">+</button></div></div><div class="slots" style="margin-top:8px">${av.slots.map((s) => `<button type="button" class="slot ${s.state !== 'open' ? s.state : ''}" data-m="${s.minute}" ${s.state === 'open' ? '' : 'disabled'}><b>${h(NX7.fmtTime(s.start_at))}</b><small>${s.state === 'open' ? (s.price != null ? money(s.price) : 'no price') : A.label(s.state)}</small></button>`).join('')}</div>`;
      $('#slotPick .slots').addEventListener('click', (e) => { const b = e.target.closest('[data-m]'); if (!b) return; st.minute = +b.dataset.m; $$('#slotPick .slot').forEach((x) => x.classList.toggle('sel', x === b)); quote(); });
      $('#dm').addEventListener('click', () => { if (st.dur > a.min_minutes) { st.dur -= a.slot_minutes; $('#do').textContent = st.dur / 60 + ' h'; quote(); } });
      $('#dp').addEventListener('click', () => { if (st.dur < a.max_minutes) { st.dur += a.slot_minutes; $('#do').textContent = st.dur / 60 + ' h'; quote(); } });
      quote();
    }
    async function quote() {
      $('#go').disabled = st.minute == null;
      if (st.minute == null) { $('#quote').innerHTML = '<p class="muted">Pick a start time.</p>'; return; }
      try {
        const q = await api.post('/api/admin/quote', { activity: act().code, date: $('#dt').value, start_minute: st.minute, duration_minutes: st.dur, quantity: +$('#qt').value || 1, customer_id: $('[name="customer_id"]').value || null, coupon_code: $('#cp').value || null });
        $('#quote').innerHTML = q.price_set ? `${q.segments.map((s) => `<div class="sum-row"><span>${A.label(s.label)} ${h(s.from)}–${h(s.to)}</span><span class="num">${money(s.amount)}</span></div>`).join('')}${(q.discount_lines || []).map((l) => `<div class="sum-row" style="color:var(--ok)"><span>${h(l.name)}</span><span>−${money(l.amount)}</span></div>`).join('')}${q.coupon_error ? `<p class="small" style="color:var(--bad)">${h(q.coupon_error)}</p>` : ''}<div class="sum-row total"><span>Total</span><b>${money(q.total)}</b></div><div class="sum-row"><span>Advance</span><span>${money(q.advance)}</span></div>` : '<p class="note warn">Price not set for this facility.</p>';
      } catch (e) { $('#quote').innerHTML = `<p class="note bad">${h(e.message)}</p>`; }
    }
    ['#ac', '#dt'].forEach((s) => $(s).addEventListener('change', slots)); ['#qt', '#cp'].forEach((s) => $(s).addEventListener('change', quote));
    slots();
    NX7.bindForm($('#nb'), async (f) => {
      const body = { ...f, start_minute: st.minute, duration_minutes: st.dur, approve: !!f.approve, quantity: +f.quantity || 1 };
      if ($('#pa') && +$('#pa').value > 0) body.payment = { method: $('#pm').value, amount: +$('#pa').value, trx_id: $('#pt').value };
      const out = await api.post('/api/admin/bookings', body);
      NX7.confetti(); toast('Booking created'); A.go('#/bookings/' + out.booking.id);
    });
  } });

  // ---- Calendar by unit (business day 06:00–03:00)
  A.page('calendar', { title: 'Booking calendar', perm: 'calendar.view', async render(v, p, q) {
    const from = q.get('date') || A.today();
    const d = await api.get(`/api/admin/calendar?from=${from}&days=1`);
    const start = NX7.toEpoch(from, 360), span = 21 * 3600, now = Math.floor(Date.now() / 1000);
    v.innerHTML = A.head('Booking calendar', 'Every unit on one timeline · business day 06:00 – 03:00', `<a class="btn btn-glass btn-sm" href="#/calendar?date=${A.addDays(from, -1)}">${svg('back')}</a><input type="date" class="input" id="cd" value="${from}" style="max-width:170px" aria-label="Date"><a class="btn btn-glass btn-sm" href="#/calendar?date=${A.addDays(from, 1)}">${svg('arrow')}</a><a class="btn btn-ghost btn-sm" href="#/calendar">Today</a>`) +
      `<div class="legend" style="margin-bottom:10px"><span><i style="background:var(--accent)"></i>Approved</span><span><i style="background:var(--warn-bg);border:1px dashed var(--warn)"></i>Pending / on hold</span><span><i style="background:var(--bad-bg)"></i>Maintenance / closed</span><span><i style="background:var(--info-bg)"></i>Tournament match</span></div>
      <div class="cal-grid"><div class="cal-hours"><div class="cal-unit">Unit</div><div class="h">${Array.from({ length: 21 }, (_, i) => `<span>${NX7.fmtMinute(360 + i * 60).replace(':00', '')}</span>`).join('')}</div></div>
      ${d.units.map((u) => `<div class="cal-row"><div class="cal-unit">${h(u.name_en)}<div class="small muted">${h(A.label(u.kind))}</div></div><div class="cal-track">${now > start && now < start + span ? `<span class="cal-now" style="left:${((now - start) / span) * 100}%"></span>` : ''}
        ${d.blocks.filter((b) => b.unit_id === u.id).map((b) => { const l = Math.max(0, (b.start_at - start) / span) * 100, w = Math.max(1.5, ((Math.min(b.end_at, start + span) - Math.max(b.start_at, start)) / span) * 100);
          const cls = b.kind === 'booking' ? (b.booking_status || '') : b.kind;
          return `<button type="button" class="cal-block ${cls}" style="left:${l}%;width:${w}%" ${b.booking_id ? `data-b="${b.booking_id}"` : `data-r="${b.reservation_id}"`} title="${h(b.label)} ${h(b.reference || b.note || '')}">${h(b.kind === 'booking' ? `${b.customer_name || ''} · ${A.act(b.activity).name_en}` : A.label(b.kind) + (b.note ? ': ' + b.note : ''))}</button>`; }).join('')}</div></div>`).join('')}</div>
      <p class="small muted" style="margin-top:10px">Tap a block to open it. ${A.can('maintenance.manage') ? 'Block time in <a href="#/slots">Slot management</a>.' : ''}</p>`;
    $('#cd').addEventListener('change', (e) => A.go('#/calendar?date=' + e.target.value));
    $$('[data-b]', v).forEach((b) => b.addEventListener('click', () => A.go('#/bookings/' + b.dataset.b)));
    $$('[data-r]', v).forEach((b) => b.addEventListener('click', () => A.go('#/slots')));
  } });

  // ---- Slot management: maintenance & closures (same reserve() as bookings)
  A.page('slots', { title: 'Slot management', perm: 'facilities.view', async render(v) {
    const d = await api.get('/api/admin/facilities');
    v.innerHTML = A.head('Slot management & maintenance', 'Blocks use the same conflict check as bookings, so they cannot be placed over an existing booking.', A.can('maintenance.manage') ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} Block time</button>` : '') +
      `<div class="card">${A.table([['When', (m) => h(m.label)], ['Units', (m) => h(m.units)], ['Type', (m) => A.badge(m.kind === 'closure' ? 'closed' : 'unavailable', A.label(m.kind))], ['Note', (m) => h(m.note || '')], ['By', (m) => h(m.created_by_name || '')],
        ['', (m) => A.can('maintenance.manage') ? `<button class="btn btn-sm btn-danger" type="button" data-rel="${m.id}">Release</button>` : '', { cls: 'actions' }]], d.maintenance, { empty: A.empty('tool', 'No maintenance or closures scheduled') })}</div>`;
    $('#add')?.addEventListener('click', () => A.form({ title: 'Block time (maintenance / closure)', fields: [
      { name: 'unit_code', label: 'Area', type: 'select', options: d.resources.filter((r) => r.active).map((r) => [r.code, r.name_en + (r.bookable ? '' : ' (both halves)')]) },
      { name: 'kind', label: 'Type', type: 'select', options: [['maintenance', 'Maintenance'], ['closure', 'Closure']] }, { name: 'date', label: 'Business date', type: 'date', value: A.today(), required: true },
      { name: 'start_minute', label: 'From', type: 'minute', from: 360, to: 1620, step: 30, value: 360 }, { name: 'end_minute', label: 'To', type: 'minute', from: 390, to: 1620, step: 30, value: 480 }, { name: 'note', label: 'What maintenance / why', full: true, required: true }],
    submit: async (f) => { await api.post('/api/admin/maintenance', f); toast('Time blocked'); A.reload(); } }));
    $$('[data-rel]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Release block', { optional: true }); if (r != null) A.act$(() => api.del('/api/admin/maintenance/' + b.dataset.rel, { reason: r }), 'Released'); }));
  } });

  // ---- Approval center: bookings, recurring series, tournament teams, refunds
  A.page('approvals', { title: 'Approval center', perm: 'bookings.view', async render(v) {
    const d = await api.get('/api/admin/approvals');
    const ck = (ok, l) => `<li class="${ok ? 'ok' : 'no'}">${svg(ok ? 'check' : 'x')} ${h(l)}</li>`;
    v.innerHTML = A.head('Approval center', 'Payment verification and booking approval are separate steps.') +
      `<div class="grid g-kpi" style="margin-bottom:16px">${A.kpi('cal', d.items.length, 'Bookings waiting')}${A.kpi('repeat', d.series.length, 'Recurring series')}${A.kpi('trophy', d.teams.length, 'Tournament teams')}${A.kpi('refresh', d.refunds.length, 'Refund requests')}</div>
      <div class="kanban">${d.items.map((b) => `<div class="card stack-sm"><div class="row between"><a href="#/bookings/${b.id}"><b class="num">${h(b.reference)}</b></a>${A.badge(b.display_status)}</div>
        <div>${actIcon(b.activity)} <b>${h(b.activity_name_en)}</b> · ${h(b.unit_labels)}<div class="small muted">${h(b.date_label)} · ${h(b.time_label)}</div><div class="small">${h(b.customer.full_name)} · ${h(b.customer.mobile || '')}</div></div>
        <ul class="check-list list">${ck(b.checks.slot_held && b.checks.conflict_free, 'Slot still free')}${ck(b.checks.customer_ok, 'Customer active')}${ck(b.checks.advance_covered, `Advance verified (${money(b.paid)} / ${money(b.advance)})`)}${ck(b.checks.in_future, 'In the future')}</ul>
        ${A.can('bookings.approve') ? `<div class="row"><button class="btn btn-sm btn-primary" type="button" data-ap="${b.id}" ${b.checks.conflict_free && b.checks.in_future ? '' : 'disabled'}>${svg('check')} Approve</button><button class="btn btn-sm btn-danger" type="button" data-rj="${b.id}">Reject</button><a class="btn btn-sm btn-glass" href="#/bookings/${b.id}">Open</a></div>` : ''}</div>`).join('') || ''}
        ${d.series.map((s) => `<div class="card stack-sm"><div class="row between"><a href="#/recurring/${s.id}"><b class="num">${h(s.code)}</b></a>${A.badge('pending')}</div><div>${svg('repeat')} ${h(A.act(s.activity).name_en)} · ${h(A.label(s.pattern))} · ${s.occurrences} sessions</div><ul class="check-list list">${ck(s.paid >= s.advance, `Advance verified (${money(s.paid)} / ${money(s.advance)})`)}</ul><a class="btn btn-sm btn-glass" href="#/recurring/${s.id}">Review series</a></div>`).join('')}
        ${d.teams.map((x) => `<div class="card stack-sm"><div class="row between"><b>${h(x.name)}</b>${A.badge(x.payment_status)}</div><div class="small">${svg('trophy')} ${h(x.tournament)} · captain ${h(x.captain_name)}</div><a class="btn btn-sm btn-glass" href="#/tournaments/${x.tournament_id}">Review team</a></div>`).join('')}
        ${d.refunds.map((x) => `<div class="card stack-sm"><div class="row between"><b>Refund ${money(x.amount)}</b>${A.badge('requested')}</div><div class="small">${h(x.reference || 'Team refund')} · ${h(x.reason)}</div><a class="btn btn-sm btn-glass" href="#/refunds">Review refunds</a></div>`).join('')}</div>
      ${!d.items.length && !d.series.length && !d.teams.length && !d.refunds.length ? A.empty('check', 'All clear', 'Nothing is waiting for approval.') : ''}`;
    $$('[data-ap]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/bookings/${b.dataset.ap}/status`, { to: 'approved' }), 'Approved — voucher issued')));
    $$('[data-rj]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Reject booking', { cls: 'btn-danger' }); if (r) A.act$(() => api.post(`/api/admin/bookings/${b.dataset.rj}/status`, { to: 'rejected', reason: r }), 'Rejected'); }));
  } });

  A.page('cancellations', { title: 'Cancellations', perm: 'bookings.view', async render(v) {
    const d = await api.get('/api/admin/cancellations');
    v.innerHTML = A.head('Cancellations', 'Customer cancellations with the 72-hour refund decision.') + `<div class="card">${A.table([['Booking', (c) => `<a href="#/bookings/${c.booking_id}" class="num">${h(c.reference)}</a>`], ['Slot', (c) => h(c.when)], ['Customer', (c) => h(c.customer_name)], ['Hours before', (c) => `${c.hours_before} h`],
      ['Refund', (c) => c.refund_eligible ? (c.refund_status ? `${A.badge(c.refund_status)} ${money(c.refund_amount)}` : 'Eligible (nothing paid)') : A.badge('rejected', 'Not eligible (<72 h)')], ['Reason', (c) => h(c.reason || '')], ['When', (c) => A.dt(c.created_at)]], d.cancellations, { empty: A.empty('ban', 'No cancellations') })}</div>`;
  } });

  // =============================================================== C. Facility Management
  A.page('facilities', { title: 'Facilities', perm: 'facilities.view', async render(v) {
    const d = await api.get('/api/admin/facilities');
    v.innerHTML = A.head('Facility management', 'Football, Cricket, Mini Bar, Swimming Pool, Badminton, 8-Ball Pool') + `<div class="grid g3">${d.activities.map((a) => `<a class="card fac-card card-hover card-link" href="#/facilities/${a.code}"><div class="media wide">${NX7.picture('activity-' + a.code, { fallback: a.code })}<div class="fac-badges">${A.badge(a.active ? 'open' : 'closed', a.active ? 'Open' : 'Closed')}</div><span class="fac-icon">${actIcon(a.code)}</span></div>
      <div class="body"><h3>${h(a.name_en)}</h3><p class="small muted" style="margin:0">${NX7.fmtMinute(a.open_minute)} – ${NX7.fmtMinute(a.close_minute)} · ${a.units.length} unit(s) · ${a.rates.price_set ? 'from ' + money(a.rates.from) : 'price not set'}</p></div></a>`).join('')}</div>`;
  } });
  A.page('facilities/:id', { title: 'Facility', perm: 'facilities.view', async render(v, [code]) {
    const d = await api.get('/api/admin/facilities');
    const a = d.activities.find((x) => x.code === code);
    if (!a) { v.innerHTML = A.empty('search', 'Facility not found'); return; }
    const can = A.can('facilities.edit');
    const fields = [{ name: 'name_en', label: 'Name (English)', value: a.name_en }, { name: 'name_bn', label: 'Name (Bangla)', value: a.name_bn },
      { name: 'open_minute', label: 'Opening time', type: 'minute', from: 0, to: 1440, step: 30, value: a.open_minute }, { name: 'close_minute', label: 'Closing time', type: 'minute', from: 60, to: 1800, step: 30, value: a.close_minute, hint: 'After midnight counts as the same business day (e.g. 3:00 AM next day).' },
      { name: 'min_minutes', label: 'Minimum booking', type: 'select', options: [[30, '30 min'], [60, '1 h'], [90, '1.5 h'], [120, '2 h']], value: a.min_minutes }, { name: 'max_minutes', label: 'Maximum booking', type: 'select', options: [[60, '1 h'], [120, '2 h'], [180, '3 h'], [240, '4 h'], [360, '6 h']], value: a.max_minutes },
      { name: 'players_min', label: 'Min players (optional)', type: 'number', value: a.players_min ?? '' }, { name: 'players_max', label: 'Max players (optional)', type: 'number', value: a.players_max ?? '' },
      ...(a.unit_mode === 'capacity' ? [{ name: 'booking_mode', label: 'Group / individual', type: 'select', options: [['both', 'Group or individual'], ['individual', 'Individual only'], ['group', 'Group only']], value: a.booking_mode }] : []),
      { name: 'description_en', label: 'Description (English)', type: 'textarea', full: true, value: a.description_en }, { name: 'description_bn', label: 'Description (Bangla)', type: 'textarea', full: true, value: a.description_bn },
      { name: 'features_en', label: 'Features (English, separate with ·)', full: true, value: a.features_en }, { name: 'features_bn', label: 'Features (Bangla)', full: true, value: a.features_bn },
      { name: 'rules_en', label: 'Booking rules (English)', type: 'textarea', full: true, value: a.rules_en }, { name: 'rules_bn', label: 'Booking rules (Bangla)', type: 'textarea', full: true, value: a.rules_bn }];
    v.innerHTML = A.head(a.name_en, `${A.label(a.unit_mode)} · units: ${a.units.map((u) => u.name_en).join(', ')}`, `<a class="btn btn-glass" href="#/pricing?activity=${a.code}">${svg('cash')} Pricing</a><a class="btn btn-glass" href="/facility.html?code=${a.code}" target="_blank">${svg('eye')} View page</a>`) +
      `<div class="split"><form class="card stack" id="ff" novalidate>${A.fields(fields)}${can ? '<button class="btn btn-primary" type="submit">Save facility</button>' : ''}<p class="form-err" hidden></p></form>
      <div class="stack"><div class="card stack"><h3>Open / temporarily close</h3><p class="muted">${a.active ? 'Open for booking.' : `Closed: ${h(a.closed_reason || '')}`}</p>${can ? `<button class="btn ${a.active ? 'btn-danger' : 'btn-primary'}" type="button" id="tog">${a.active ? 'Temporarily close' : 'Re-open'}</button>` : ''}</div>
      <div class="card"><h3>Units</h3><ul class="list">${a.units.map((u) => `<li>${actIcon(a.code)} <b style="flex:1">${h(u.name_en)}</b>${a.unit_mode === 'capacity' ? `<span class="chip">capacity ${u.capacity}</span>` : ''}</li>`).join('')}</ul><a href="#/resources">Manage resources</a></div>
      <div class="card"><h3>Photos</h3><p class="muted small">Card photo and gallery are managed in <a href="#/media">Media</a>.</p><div class="media wide">${NX7.picture('activity-' + a.code, { fallback: a.code })}</div></div></div></div>`;
    if (can) NX7.bindForm($('#ff'), async () => { const f = A.read($('#ff'), fields); await api.patch('/api/admin/activities/' + code, f); toast('Facility saved'); A.reload(); });
    else $$('#ff input, #ff select, #ff textarea').forEach((x) => (x.disabled = true));
    $('#tog')?.addEventListener('click', async () => {
      if (a.active) { const r = await A.reason('Temporarily close ' + a.name_en, { text: 'Customers see this reason. Existing bookings are not cancelled automatically.', cls: 'btn-danger' }); if (r == null) return; A.act$(() => api.patch('/api/admin/activities/' + code, { active: false, closed_reason: r }), 'Facility closed'); }
      else A.act$(() => api.patch('/api/admin/activities/' + code, { active: true }), 'Facility open');
    });
  } });
  A.page('resources', { title: 'Resources', perm: 'facilities.view', async render(v) {
    const d = await api.get('/api/admin/facilities');
    v.innerHTML = A.head('Resource management', 'Bookable units. Football and Cricket take both turf halves; Mini Bar 01/02 are the halves; one reservation system checks them all.') + `<div class="card">${A.table([['Code', (r) => `<code class="k">${h(r.code)}</code>`], ['Name', (r) => `<b>${h(r.name_en)}</b><div class="small muted">${h(r.name_bn)}</div>`], ['Kind', (r) => A.label(r.kind)], ['Capacity', (r) => r.capacity], ['Bookable', (r) => (r.bookable ? 'Yes' : 'Group (both halves)')], ['Status', (r) => A.badge(r.active ? 'active' : 'disabled')],
      ['', (r) => A.can('facilities.edit') && r.bookable ? `<button class="btn btn-sm btn-glass" type="button" data-e="${r.code}">Edit</button>` : '', { cls: 'actions' }]], d.resources)}</div>`;
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const r = d.resources.find((x) => x.code === b.dataset.e); A.form({ title: 'Edit ' + r.name_en, fields: [{ name: 'name_en', label: 'Name (English)', value: r.name_en }, { name: 'name_bn', label: 'Name (Bangla)', value: r.name_bn }, { name: 'capacity', label: r.kind === 'swimming_pool' ? 'Capacity (swimmers per slot)' : 'Capacity (exclusive = 1)', type: 'number', value: r.capacity }, { name: 'active', label: 'Active', type: 'checkbox', value: !!r.active }], submit: async (f) => { await api.patch('/api/admin/resources/' + r.code, f); toast('Saved'); A.reload(); } }); }));
  } });
  A.page('holidays', { title: 'Holidays & events', perm: 'facilities.view', async render(v) {
    const d = await api.get('/api/admin/holidays');
    v.innerHTML = A.head('Holidays, special events & closed days', 'Holiday/event days can carry special prices (Pricing). Closed days block all bookings.', A.can('pricing.edit') ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} Add day</button>` : '') +
      `<div class="card">${A.table([['Date', (x) => A.d(x.date)], ['Name', (x) => `<b>${h(x.name_en)}</b><div class="small muted">${h(x.name_bn || '')}</div>`], ['Type', (x) => A.badge(x.kind === 'closed' ? 'closed' : 'active', A.label(x.kind))], ['', (x) => A.can('pricing.edit') ? `<button class="btn btn-sm btn-danger" type="button" data-del="${x.date}">Remove</button>` : '', { cls: 'actions' }]], d.holidays, { empty: A.empty('flag', 'No special days') })}</div>`;
    $('#add')?.addEventListener('click', () => A.form({ title: 'Add special day', fields: [{ name: 'date', label: 'Date', type: 'date', required: true }, { name: 'kind', label: 'Type', type: 'select', options: [['holiday', 'Holiday (holiday pricing)'], ['event', 'Special event'], ['closed', 'Closed (no bookings)']] }, { name: 'name_en', label: 'Name (English)', required: true }, { name: 'name_bn', label: 'Name (Bangla)' }], submit: async (f) => { await api.post('/api/admin/holidays', f); toast('Saved'); A.reload(); } }));
    $$('[data-del]', v).forEach((b) => b.addEventListener('click', async () => { if (await A.confirm('Remove day?', A.d(b.dataset.del), 'Remove', 'btn-danger')) A.act$(() => api.del('/api/admin/holidays/' + b.dataset.del), 'Removed'); }));
  } });
  A.page('pricing', { title: 'Pricing', perm: 'pricing.view', async render(v, p, q) {
    const code = q.get('activity') || A.meta.activities[0].code;
    const d = await api.get('/api/admin/pricing/' + code);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const mask = (m) => (m === 127 ? 'Every day' : days.filter((_, i) => m & (1 << i)).join(', '));
    v.innerHTML = A.head('Pricing management', 'Normal, peak, weekend, holiday, special event and custom prices. The most specific rule wins; quotes and bookings always use the server.', A.can('pricing.edit') ? `<button class="btn btn-primary" type="button" id="add">${svg('plus')} Add price rule</button>` : '') +
      `<div class="row" style="margin-bottom:12px">${A.meta.activities.map((a) => `<a class="chip ${a.code === code ? 'on' : ''}" href="#/pricing?activity=${a.code}">${actIcon(a.code)} ${h(a.name_en)}</a>`).join('')}</div>
      <div class="card">${A.table([['Type', (r) => `${A.badge(r.active ? 'active' : 'disabled', A.label(r.label))} ${A.sample(r.is_sample)}<div class="small muted">${h(r.name || '')}</div>`], ['Rate / hour', (r) => `<b class="num">${money(r.rate_per_hour)}</b>`], ['Time', (r) => `${NX7.fmtMinute(r.start_minute)} – ${NX7.fmtMinute(r.end_minute)}`], ['Days', (r) => mask(r.days_mask) + (r.holiday_only ? ' · holidays only' : '')],
        ['Unit', (r) => (r.unit_id ? h((d.units.find((u) => u.id === r.unit_id) || {}).name_en || r.unit_id) : 'All')], ['Effective', (r) => `${r.valid_from ? A.d(r.valid_from) : 'any'} → ${r.valid_to ? A.d(r.valid_to) : 'open'}`], ['Priority', (r) => r.priority],
        ['', (r) => A.can('pricing.edit') ? `<button class="btn btn-sm btn-glass" type="button" data-e="${r.id}">Edit</button>${r.active ? ` <button class="btn btn-sm btn-danger" type="button" data-x="${r.id}">Disable</button>` : ''}` : '', { cls: 'actions' }]], d.rules, { empty: A.empty('cash', 'No price set', 'Bookings are blocked until a price exists.') })}</div>
      <p class="small muted" style="margin-top:12px">Blueprint reference prices: Football ৳1,500 normal / ৳1,800 peak (7–11 PM); Cricket ৳1,200 / ৳1,500 (2–7 PM). Mini Bar, Swimming, Badminton and 8-Ball Pool prices are set by you.</p>`;
    const ruleFields = (r = {}) => [{ name: 'label', label: 'Pricing type', type: 'select', options: [['normal', 'Normal hour'], ['peak', 'Peak hour'], ['weekend', 'Weekend'], ['holiday', 'Holiday'], ['event', 'Special event'], ['custom', 'Custom'], ['offer', 'Offer']], value: r.label || 'normal' },
      { name: 'name', label: 'Name (optional)', value: r.name || '' }, { name: 'rate_per_hour', label: 'Rate per hour (৳)', type: 'money', value: r.rate_per_hour ?? '', required: true },
      { name: 'unit_id', label: 'Resource', type: 'select', options: [['', 'All units'], ...d.units.map((u) => [u.id, u.name_en])], value: r.unit_id || '' },
      { name: 'start_minute', label: 'From', type: 'minute', from: 0, to: 1410, step: 30, value: r.start_minute ?? 0 }, { name: 'end_minute', label: 'To', type: 'minute', from: 30, to: 1440, step: 30, value: r.end_minute ?? 1440, hint: 'Clock time of day (e.g. 7:00 PM – 11:00 PM). Over midnight: from 22:00 to 2:00 works.' },
      ...days.map((dn, i) => ({ name: 'd' + i, label: dn, type: 'checkbox', value: r.days_mask == null ? true : !!(r.days_mask & (1 << i)) })),
      { name: 'holiday_only', label: 'Only on holiday / event days', type: 'checkbox', value: !!r.holiday_only }, { name: 'valid_from', label: 'Effective from', type: 'date', value: r.valid_from || '' }, { name: 'valid_to', label: 'Effective to', type: 'date', value: r.valid_to || '' },
      { name: 'active', label: 'Active', type: 'checkbox', value: r.active == null ? true : !!r.active }, { name: 'reason', label: 'Reason for change (audit)', full: true }];
    const pack = (f) => ({ ...f, unit_id: f.unit_id ? +f.unit_id : null, days_mask: days.reduce((m, _, i) => m | (f['d' + i] ? 1 << i : 0), 0), start_minute: +f.start_minute, end_minute: +f.end_minute });
    $('#add')?.addEventListener('click', () => A.form({ title: 'New price rule', wide: true, fields: ruleFields(), submit: async (f) => { await api.post('/api/admin/pricing/' + code + '/rules', pack(f)); toast('Price saved'); A.reload(); } }));
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const r = d.rules.find((x) => x.id === +b.dataset.e); A.form({ title: 'Edit price rule', wide: true, fields: ruleFields(r), submit: async (f) => { await api.patch('/api/admin/pricing/rules/' + r.id, pack(f)); toast('Price saved'); A.reload(); } }); }));
    $$('[data-x]', v).forEach((b) => b.addEventListener('click', async () => { if (await A.confirm('Disable this rule?', 'Existing bookings keep their price.', 'Disable', 'btn-danger')) A.act$(() => api.del('/api/admin/pricing/rules/' + b.dataset.x), 'Disabled'); }));
  } });

  // =============================================================== D. Customers
  A.page('customers', { title: 'Customers', perm: 'customers.view', async render(v, p, q) {
    const d = await api.get(`/api/admin/customers/all?q=${encodeURIComponent(q.get('q') || '')}&status=${q.get('status') || ''}&tier=${q.get('tier') || ''}`);
    const tierBar = `<div class="row" style="margin-bottom:12px"><a class="chip ${!q.get('tier') ? 'on' : ''}" href="#/customers">All tiers</a>${d.tiers.map((x) => `<a class="chip ${q.get('tier') === x.code ? 'on' : ''}" href="#/customers?tier=${x.code}"><span class="tier-chip ${x.code}">${svg('crown')} ${h(x.name_en)}</span> ${d.tier_counts[x.code] || 0}</a>`).join('')}</div>`;
    v.innerHTML = A.head('All customers', `${d.customers.length} shown`, A.csv('customers')) + tierBar + `<form class="toolbar" id="flt"><input class="input" name="q" value="${h(q.get('q') || '')}" placeholder="Name, mobile, email, customer ID" aria-label="Search"><select class="input" name="status" aria-label="Status"><option value="">Any status</option><option value="active" ${q.get('status') === 'active' ? 'selected' : ''}>Active</option><option value="blocked" ${q.get('status') === 'blocked' ? 'selected' : ''}>Blocked</option></select><button class="btn btn-glass" type="submit">${svg('search')} Search</button></form>
      <div class="card pad-sm">${A.table([['Customer', (c) => `<a href="#/customers/${c.id}"><b>${h(c.full_name)}</b></a> ${A.sample(c.is_sample)}<div class="small muted num">${h(c.customer_code)} <span class="tier-chip ${h(c.tier)}">${svg('crown')} ${h(c.tier_name)}</span></div>`], ['Mobile', (c) => `${h(c.mobile)} ${c.mobile_verified_at ? A.badge('verified', 'Verified') : ''}`], ['Account', (c) => (c.has_login ? 'Online account' : 'Walk-in record')], ['Bookings', (c) => c.bookings], ['Spent', (c) => money(c.spent)], ['Due', (c) => money(c.due)], ['Points', (c) => c.points], ['Status', (c) => A.badge(c.status)], ['', (c) => `<a class="btn btn-sm btn-glass" href="#/customers/${c.id}">Open</a>`, { cls: 'actions' }]], d.customers, { empty: A.empty('users', 'No customers found') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/customers?' + new URLSearchParams(new FormData(e.target))); });
  } });
  A.page('customers/guests', { title: 'Guest customers', perm: 'customers.view', async render(v) {
    const d = await api.get('/api/admin/customers/guests');
    v.innerHTML = A.head('Guest customers', 'People who booked without an account (grouped by mobile). Guest bookings move to an account when the customer registers and links them after verifying the mobile.') + `<div class="card pad-sm">${A.table([['Name', (g) => `<b>${h(g.name)}</b>`], ['Mobile', (g) => `${h(g.mobile)} ${g.verified ? A.badge('verified', 'OTP verified') : ''}`], ['Bookings', (g) => g.bookings], ['Paid', (g) => money(g.spent)], ['Last booking', (g) => A.dt(g.last_at)], ['Account', (g) => (g.customer_id ? `<a href="#/customers/${g.customer_id}">Has account</a>` : '—')], ['', (g) => `<a class="btn btn-sm btn-glass" href="#/bookings?q=${encodeURIComponent(g.mobile)}">Bookings</a>`, { cls: 'actions' }]], d.guests, { empty: A.empty('users', 'No guest bookings yet') })}</div>`;
  } });
  A.page('customers/:id', { title: 'Customer', perm: 'customers.view', async render(v, [id]) {
    const d = await api.get('/api/admin/customers/' + id);
    const c = d.customer, s = d.summary;
    v.innerHTML = A.head(c.full_name, `<span class="num">${h(c.customer_code)}</span> · member since ${A.dt(c.created_at)} ${A.sample(c.is_sample)}`, `<a class="btn btn-glass" href="#/customers">${svg('back')} Back</a>`) +
      `<div class="split"><div class="stack"><div class="grid g-kpi">${A.kpi('cal', s.total, 'Bookings')}${A.kpi('flag', s.completed || 0, 'Completed')}${A.kpi('ban', (s.cancelled || 0) + (s.no_show || 0), 'Cancelled / no-show')}${A.kpi('cash', s.spent, 'Paid', { isMoney: true })}${A.kpi('gift', d.loyalty.balance, 'Loyalty points')}</div>
        <div class="card"><h2 style="font-size:var(--fs-h3)">Booking history</h2>${A.table([['Ref', (b) => `<a href="#/bookings/${b.id}" class="num">${h(b.reference)}</a>`], ['When', (b) => `${h(b.date_label)} · ${h(b.time_label)}`], ['Facility', (b) => h(b.activity_name_en)], ['Status', (b) => A.badge(b.display_status)], ['Total', (b) => money(b.total)]], d.bookings, { empty: A.empty('cal', 'No bookings yet') })}</div>
        ${d.recurring.length ? `<div class="card"><h3>Recurring</h3>${A.table([['Code', (r) => `<a href="#/recurring/${r.id}">${h(r.code)}</a>`], ['Facility', (r) => h(A.act(r.activity).name_en)], ['Status', (r) => A.badge(r.status)], ['Paid', (r) => `${money(r.paid_amount)} / ${money(r.total_amount)}`]], d.recurring)}</div>` : ''}
        ${d.payments ? `<div class="card"><h3>Payments</h3>${A.table([['For', (p) => h(p.ref)], ['Method', (p) => h(p.method)], ['Amount', (p) => money(p.amount)], ['Status', (p) => A.badge(p.status)], ['When', (p) => A.dt(p.submitted_at)]], d.payments, { empty: '<p class="muted">No payments.</p>' })}</div>` : ''}
        <div class="card"><h3>Loyalty history</h3>${A.table([['When', (x) => A.dt(x.created_at)], ['Type', (x) => A.label(x.kind)], ['Points', (x) => `<b style="color:${x.points > 0 ? 'var(--ok)' : 'var(--bad)'}">${x.points > 0 ? '+' : ''}${x.points}</b>`], ['Note', (x) => h(x.note || '')]], d.loyalty.history, { empty: '<p class="muted">No points yet.</p>' })}</div>
      </div><div class="stack"><div class="card stack"><div class="row nowrap"><span class="avatar lg">${c.photo ? `<img src="${h(c.photo)}" alt="">` : h(c.full_name[0])}</span><div>${A.badge(c.status)}${c.block_reason ? `<div class="small" style="color:var(--bad)">${h(c.block_reason)}</div>` : ''}</div></div>
        <dl class="kv"><dt>Mobile</dt><dd>${h(c.mobile)} ${c.mobile_verified_at ? A.badge('verified', 'Verified') : A.badge('pending', 'Not verified')}</dd><dt>Email</dt><dd>${h(c.email || '—')} ${c.email ? (c.email_verified_at ? A.badge('verified', 'Verified') : A.badge('pending', 'Not verified')) : ''}</dd><dt>Language</dt><dd>${c.language === 'bn' ? 'বাংলা' : 'English'}</dd><dt>Last login</dt><dd>${A.dt(c.last_login_at)}</dd><dt>Staff note</dt><dd>${h(c.staff_note || '—')}</dd></dl>
        <div class="row">${A.can('customers.edit') ? `<button class="btn btn-sm btn-glass" type="button" id="edit">${svg('edit')} Edit</button><button class="btn btn-sm btn-glass" type="button" id="verM">${svg('check')} ${c.mobile_verified_at ? 'Unverify' : 'Verify'} mobile</button><button class="btn btn-sm btn-glass" type="button" id="reset">${svg('key')} Reset link</button>` : ''}
          ${A.can('customers.block') ? `<button class="btn btn-sm ${c.status === 'active' ? 'btn-danger' : 'btn-ok'}" type="button" id="blk">${c.status === 'active' ? 'Block' : 'Unblock'}</button>` : ''}${A.can('loyalty.manage') ? `<button class="btn btn-sm btn-glass" type="button" id="pts">${svg('gift')} Adjust points</button>` : ''}
          ${A.can('bookings.create') ? `<a class="btn btn-sm btn-primary" href="#/bookings/new">${svg('plus')} Book</a>` : ''}</div></div>
        ${d.profile ? `<div class="card"><h3>Player profile</h3><p>${h(d.profile.display_name)} · ${h(A.label(d.profile.experience))} · ${h(d.profile.preferred_sport || '')}</p></div>` : ''}
        ${d.guest_bookings.length ? `<div class="card"><h3>Unlinked guest bookings</h3><p class="small muted">Made with this mobile before the account existed. The customer can link them after verifying the mobile.</p>${d.guest_bookings.map((g) => `<div class="small num">${h(g.reference)} · ${h(g.booking_status)}</div>`).join('')}</div>` : ''}</div></div>`;
    $('#edit')?.addEventListener('click', () => A.form({ title: 'Edit customer', fields: [{ name: 'full_name', label: 'Full name', value: c.full_name, required: true }, { name: 'mobile', label: 'Mobile', value: c.mobile, required: true, hint: 'Changing it removes the verified flag.' }, { name: 'email', label: 'Email', type: 'email', value: c.email || '' }, { name: 'staff_note', label: 'Staff note', type: 'textarea', full: true, value: c.staff_note || '' }], submit: async (f) => { await api.patch('/api/admin/customers/' + id, f); toast('Saved'); A.reload(); } }));
    $('#verM')?.addEventListener('click', () => A.act$(() => api.post(`/api/admin/customers/${id}/verify`, { what: 'mobile', verified: !c.mobile_verified_at }), 'Updated'));
    $('#reset')?.addEventListener('click', async () => { const out = await api.post(`/api/admin/customers/${id}/reset-link`); NX7.modal({ title: 'Password reset link', body: `<p>Give this link to the customer (valid ${out.expires_in_hours} h, one use). It is not sent automatically.</p><p><code class="k">${h(location.origin + out.link)}</code></p>`, actions: [{ label: 'Copy', cls: 'btn-primary', handler: async () => { await navigator.clipboard?.writeText(location.origin + out.link); toast('Copied'); } }] }); });
    $('#blk')?.addEventListener('click', async () => {
      if (c.status === 'active') { const r = await A.reason('Block customer', { cls: 'btn-danger', text: 'They are logged out and cannot book online.' }); if (r) A.act$(() => api.post(`/api/admin/customers/${id}/status`, { status: 'blocked', reason: r }), 'Blocked'); }
      else A.act$(() => api.post(`/api/admin/customers/${id}/status`, { status: 'active' }), 'Unblocked');
    });
    $('#pts')?.addEventListener('click', () => A.form({ title: 'Adjust loyalty points', fields: [{ name: 'points', label: 'Points (+ add / − remove)', type: 'number', required: true }, { name: 'note', label: 'Reason', required: true, full: true }], submit: async (f) => { await api.post(`/api/admin/customers/${id}/points`, f); toast('Points updated'); A.reload(); } }));
  } });

  // =============================================================== E. Payments
  function paymentTable(list) {
    return A.table([['Payment', (p) => `<b class="num">${h(p.receipt_no || '#' + p.id)}</b><div class="small muted">${A.dt(p.submitted_at)}</div>`], ['For', (p) => `${p.booking_id ? `<a href="#/bookings/${p.booking_id}" class="num">${h(p.reference)}</a>` : p.recurring_id ? `<a href="#/recurring/${p.recurring_id}" class="num">${h(p.reference)}</a>` : h(p.reference)}<div class="small muted">${h(A.label(p.payable))} · ${h(p.customer_name || '')}</div>`],
      ['Method', (p) => `${h(p.method)}<div class="small muted">${h(p.source)}</div>`], ['Amount', (p) => `<b class="num">${money(p.amount)}</b>`], ['TrxID / sender', (p) => `<span class="num">${h(p.trx_id || '—')}</span><div class="small muted">${h(p.sender_number || '')}</div>${p.sms_match ? `<div class="small">SMS: ${A.badge(p.sms_match.status)}</div>` : ''}`],
      ['Status', (p) => `${A.badge(p.status)}${p.review_status ? ' ' + A.badge('needs_review', 'Needs review') : ''}<div class="small muted">${h(p.review_reason || p.decision_reason || '')}</div>`],
      ['', (p) => p.status === 'pending_verification' && A.can('payments.verify') ? `<button class="btn btn-sm btn-ok" type="button" data-pv="${p.id}" data-d="verified">Verify</button> <button class="btn btn-sm btn-danger" type="button" data-pv="${p.id}" data-d="rejected">Reject</button>` : '', { cls: 'actions' }]], list, { empty: A.empty('wallet', 'No payments here') });
  }
  async function paymentsPage(v, status, q, title, sub) {
    const d = await api.get(`/api/admin/payments?status=${status}&q=${encodeURIComponent(q.get('q') || '')}&method=${q.get('method') || ''}`);
    v.innerHTML = A.head(title, sub, A.csv('payments')) + `<div class="tabs">${[['pending_verification', 'Pending'], ['needs_review', `Needs review (${d.needs_review})`], ['verified', 'Verified'], ['rejected', 'Rejected'], ['all', 'All']].map(([k, l]) => `<a href="#/payments?status=${k}" class="${k === status ? 'on' : ''}" ${k === status ? 'aria-current="page"' : ''}>${h(l)}</a>`).join('')}</div>
      <form class="toolbar" id="flt"><input class="input" name="q" placeholder="TrxID, receipt, booking, name" value="${h(q.get('q') || '')}" aria-label="Search"><select class="input" name="method" aria-label="Method"><option value="">Any method</option>${A.meta.payment_methods.map((m) => `<option value="${m.code}" ${q.get('method') === m.code ? 'selected' : ''}>${h(m.name_en)}</option>`).join('')}</select><button class="btn btn-glass" type="submit" aria-label="Search">${svg('search')}</button></form>
      <p class="note" style="margin-bottom:12px">${svg('shield')} A TrxID alone never verifies a payment. Check the money on the business phone or bank (or let the SMS auto-match do it) before verifying.</p><div class="card pad-sm">${paymentTable(d.payments)}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go(`#/payments?status=${status}&` + new URLSearchParams(new FormData(e.target))); });
    $$('[data-pv]', v).forEach((b) => b.addEventListener('click', () => decidePayment(+b.dataset.pv, b.dataset.d)));
  }
  A.page('payments', { title: 'Payments', perm: 'payments.view', render: (v, p, q) => paymentsPage(v, q.get('status') || 'all', q, 'All payments', 'Bookings, recurring series and tournament fees.') });
  A.page('payments/verify', { title: 'Payment verification', perm: 'payments.view', render: (v, p, q) => paymentsPage(v, 'pending_verification', q, 'Payment verification', 'Payments waiting for a staff decision.') });
  A.page('dues', { title: 'Due payments', perm: 'payments.view', async render(v) {
    const d = await api.get('/api/admin/dues');
    v.innerHTML = A.head('Due payments', 'Outstanding balances (not revenue until paid).') + `<div class="grid g-kpi">${A.kpi('cal', d.totals.bookings, 'Bookings due', { isMoney: true })}${A.kpi('repeat', d.totals.recurring, 'Recurring due', { isMoney: true })}${A.kpi('trophy', d.totals.tournaments, 'Tournament fees due', { isMoney: true })}${A.kpi('store', d.totals.supplier_payable, 'We owe suppliers', { isMoney: true })}</div>
      <div class="card" style="margin-top:16px">${A.table([['Booking', (b) => `<a href="#/bookings/${b.id}" class="num">${h(b.reference)}</a> ${b.overdue ? A.badge('failed', 'Played, unpaid') : ''}`], ['When', (b) => `${h(b.date_label)} ${h(b.time_label)}`], ['Customer', (b) => `${h(b.customer.full_name)}<div class="small muted">${h(b.customer.mobile || '')}</div>`], ['Total', (b) => money(b.total)], ['Paid', (b) => money(b.paid)], ['Due', (b) => `<b>${money(b.due)}</b>`], ['', (b) => A.can('payments.record') ? `<button class="btn btn-sm btn-glass" type="button" data-rec="${b.id}" data-due="${b.due}">Record</button>` : '', { cls: 'actions' }]], d.bookings, { empty: A.empty('check', 'Nothing due') })}</div>
      ${d.series.length ? `<div class="card" style="margin-top:16px"><h3>Recurring series</h3>${A.table([['Series', (s) => `<a href="#/recurring/${s.id}">${h(s.code)}</a>`], ['Customer', (s) => h(s.customer_name)], ['Total', (s) => money(s.total_amount)], ['Paid', (s) => money(s.paid_amount)], ['Due', (s) => `<b>${money(s.total_amount - s.paid_amount)}</b>`]], d.series)}</div>` : ''}`;
    $$('[data-rec]', v).forEach((b) => b.addEventListener('click', () => recordPayment(`/api/admin/bookings/${b.dataset.rec}/payments`, +b.dataset.due)));
  } });
  A.page('refunds', { title: 'Refunds', perm: 'payments.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get('/api/admin/refunds' + (st ? '?status=' + st : ''));
    v.innerHTML = A.head('Refund management', '72-hour rule: customer cancellations at least 72 hours before start create a refund request; staff approve and then mark it paid. One live refund per booking (database rule).', A.csv('refunds')) +
      `<div class="tabs">${[['', 'All'], ['requested', 'Requested'], ['approved', 'Approved (to pay)'], ['paid', 'Paid'], ['rejected', 'Rejected']].map(([k, l]) => `<a href="#/refunds${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${l}</a>`).join('')}</div>
      <div class="card pad-sm">${A.table([['For', (r) => (r.booking_id ? `<a href="#/bookings/${r.booking_id}" class="num">${h(r.reference)}</a>` : `Team ${h(r.team_name)}`)], ['Customer', (r) => h(r.customer_name || '')], ['Amount', (r) => `<b>${money(r.amount)}</b>`], ['Method', (r) => h(r.method)], ['Origin', (r) => `${A.label(r.origin)}${r.hours_before != null ? ` (${r.hours_before} h before)` : ''}`], ['Reason', (r) => h(r.reason)], ['Status', (r) => `${A.badge(r.status)}<div class="small muted">${h(r.approved_by_name || r.requested_by_name || '')}</div>`],
        ['', (r) => d.can_approve ? (r.status === 'requested' ? `<button class="btn btn-sm btn-ok" type="button" data-r="${r.id}" data-a="approve">Approve</button> <button class="btn btn-sm btn-danger" type="button" data-r="${r.id}" data-a="reject">Reject</button>` : r.status === 'approved' ? `<button class="btn btn-sm btn-primary" type="button" data-r="${r.id}" data-a="paid">Mark paid</button>` : '') : '', { cls: 'actions' }]], d.refunds, { empty: A.empty('refresh', 'No refunds') })}</div>`;
    $$('[data-r]', v).forEach((b) => b.addEventListener('click', async () => { const a = b.dataset.a; const note = await A.reason(`${A.label(a)} refund`, { optional: a !== 'reject', cls: a === 'reject' ? 'btn-danger' : 'btn-primary' }); if (note == null) return; A.act$(() => api.post(`/api/admin/refunds/${b.dataset.r}/${a}`, { note }), 'Refund updated'); }));
  } });
  A.page('payment-methods', { title: 'Payment settings', perm: 'payments.view', async render(v) {
    const d = await api.get('/api/admin/payment-methods');
    v.innerHTML = A.head('Payment settings', 'A wallet only appears on the website when it is enabled AND has a receiving number. Cash can be offered online only if "Pay at venue" is on (General settings).') + `<div class="grid g2">${d.methods.map((m) => `<div class="card stack-sm"><div class="row between"><h3 style="margin:0">${h(m.name_en)}</h3>${A.badge(m.enabled ? 'active' : 'disabled', m.enabled ? 'Enabled' : 'Off')}</div>
      <dl class="kv"><dt>Receiving</dt><dd>${h(m.receiving_number || '—')}</dd><dt>Account name</dt><dd>${h(m.account_name || '—')}</dd><dt>Min / max</dt><dd>${money(m.min_amount)} / ${m.max_amount ? money(m.max_amount) : '—'}</dd></dl>${A.can('payment_methods.edit') ? `<button class="btn btn-sm btn-glass" type="button" data-m="${m.code}">Edit</button>` : ''}</div>`).join('')}</div>`;
    $$('[data-m]', v).forEach((b) => b.addEventListener('click', () => { const m = d.methods.find((x) => x.code === b.dataset.m); A.form({ title: 'Edit ' + m.name_en, fields: [{ name: 'enabled', label: 'Enabled', type: 'checkbox', value: !!m.enabled }, { name: 'receiving_number', label: m.code === 'bank' ? 'Account number' : 'Receiving number', value: m.receiving_number || '' }, { name: 'account_name', label: 'Account name', value: m.account_name || '' }, { name: 'min_amount', label: 'Minimum (৳)', type: 'money', value: m.min_amount }, { name: 'max_amount', label: 'Maximum (৳)', type: 'money', value: m.max_amount || '' }, { name: 'recommended', label: 'Recommended', type: 'checkbox', value: !!m.recommended }], submit: async (f) => { await api.patch('/api/admin/payment-methods/' + m.code, f); toast('Saved'); A.reload(); } }); }));
  } });

  // =============================================================== F. Recurring
  A.page('recurring', { title: 'Recurring bookings', perm: 'recurring.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get('/api/admin/recurring' + (st ? '?status=' + st : ''));
    v.innerHTML = A.head('Recurring bookings', 'Each session is its own booking with its own reservation; advance is at least the price of 3 slots.', `${A.csv('recurring')}${A.can('recurring.manage') ? `<a class="btn btn-primary" href="#/recurring/new">${svg('plus')} New</a>` : ''}`) +
      `<div class="tabs">${[['', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([k, l]) => `<a href="#/recurring${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${l}</a>`).join('')}</div>
      <div class="card pad-sm">${A.table([['Series', (s) => `<a href="#/recurring/${s.id}" class="num"><b>${h(s.code)}</b></a> ${A.sample(s.is_sample)}${s.change_request ? ' ' + A.badge('needs_review', 'Change request') : ''}`], ['Customer', (s) => `${h(s.customer_name)}<div class="small muted">${h(s.customer_mobile)}</div>`], ['Facility', (s) => `${actIcon(s.activity)} ${h(A.act(s.activity).name_en)}`], ['Pattern', (s) => `${A.label(s.pattern)} · ${h(s.time_label)}`], ['Dates', (s) => `${A.d(s.start_date)} → ${A.d(s.end_date)}<div class="small muted">${s.occurrences} sessions</div>`], ['Advance / paid', (s) => `${money(s.advance)} / <b>${money(s.paid)}</b>`], ['Status', (s) => `${A.badge(s.status)} ${A.badge(s.payment_status)}`], ['', (s) => `<a class="btn btn-sm btn-glass" href="#/recurring/${s.id}">Open</a>`, { cls: 'actions' }]], d.series, { empty: A.empty('repeat', 'No recurring bookings') })}</div>`;
  } });
  A.page('recurring/new', { title: 'New recurring', perm: 'recurring.manage', async render(v) {
    const acts = A.meta.activities.filter((a) => a.active);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const fields = [{ name: 'customer_id', label: 'Customer ID (number from the customer page URL)', type: 'number', required: true }, { name: 'activity', label: 'Facility', type: 'select', options: acts.map((a) => [a.code, a.name_en]) },
      { name: 'pattern', label: 'Repeat', type: 'select', options: [['weekly', 'Weekly'], ['daily', 'Daily'], ['every_15_days', 'Every 15 days'], ['monthly', 'Monthly'], ['custom', 'Custom dates']] }, { name: 'start_date', label: 'Start date', type: 'date', value: A.today() }, { name: 'end_date', label: 'End date', type: 'date', value: A.addDays(A.today(), 28) },
      { name: 'start_minute', label: 'Start time', type: 'minute', from: 360, to: 1560, step: 60, value: 1140 }, { name: 'duration_minutes', label: 'Duration', type: 'select', options: [[60, '1 h'], [120, '2 h'], [180, '3 h']] },
      ...days.map((d, i) => ({ name: 'w' + i, label: d, type: 'checkbox' })), { name: 'custom_dates', label: 'Custom dates (comma separated, for "Custom")', full: true }, { name: 'unit_code', label: 'Resource code (optional, e.g. turf_half_a)' }, { name: 'note', label: 'Note', full: true }];
    v.innerHTML = A.head('New recurring booking', 'Preview first; dates that are taken are skipped and listed.') + `<form class="card stack" id="rf" novalidate>${A.fields(fields)}<div class="row"><button class="btn btn-glass" type="button" id="pv">${svg('eye')} Preview</button><button class="btn btn-primary" type="submit">${svg('check')} Create (pending approval)</button></div><div id="out"></div><p class="form-err" hidden></p></form>`;
    const body = () => { const f = A.read($('#rf'), fields); return { ...f, start_minute: +f.start_minute, duration_minutes: +f.duration_minutes, weekdays_mask: days.reduce((m, _, i) => m | (f['w' + i] ? 1 << i : 0), 0), custom_dates: f.custom_dates ? f.custom_dates.split(/[,\s]+/).filter(Boolean) : undefined, unit_code: f.unit_code || null }; };
    $('#pv').addEventListener('click', async () => { try { const p = await api.post('/api/admin/recurring/preview', body()); $('#out').innerHTML = `<div class="row"><span class="chip accent">${p.occurrences} sessions</span><span class="chip">${p.skipped} skipped</span><span class="chip">Total ${money(p.total)}</span><span class="chip">Min advance ${money(p.min_advance)}</span></div>${A.table([['Date', (x) => A.d(x.date)], ['Result', (x) => (x.ok ? `${h(x.time_label)} · ${money(x.price)}` : `<span class="muted">${h(x.reason)}</span>`)]], p.rows)}`; } catch (e) { NX7.showErr($('#rf'), e); } });
    NX7.bindForm($('#rf'), async () => { const out = await api.post('/api/admin/recurring', body()); toast('Series created'); A.go('#/recurring/' + out.series.id); });
  } });
  A.page('recurring/:id', { title: 'Recurring series', perm: 'recurring.view', async render(v, [id]) {
    const d = await api.get('/api/admin/recurring/' + id);
    const s = d.series;
    const can = A.can('recurring.manage');
    v.innerHTML = A.head(`${A.act(s.activity).name_en} · ${A.label(s.pattern)}`, `<span class="num">${h(s.code)}</span> · ${h(d.customer.full_name)} (${h(d.customer.mobile)}) ${A.sample(s.is_sample)}`, `<a class="btn btn-glass" href="#/recurring">${svg('back')} Back</a>`) +
      `<div class="grid g-kpi">${A.kpi('repeat', s.occurrences, 'Sessions')}${A.kpi('cash', s.total, 'Total', { isMoney: true })}${A.kpi('wallet', s.advance, 'Advance required', { isMoney: true })}${A.kpi('check', s.paid, 'Paid (verified)', { isMoney: true })}</div>
      <div class="card stack" style="margin-top:16px"><div class="row">${A.badge(s.status)} ${A.badge(s.payment_status)} <span class="chip">${h(s.time_label)}</span> <span class="chip">${A.d(s.start_date)} → ${A.d(s.end_date)}</span></div>
        ${s.change_request ? `<p class="note warn">${svg('clock')} Customer change request: ${h(s.change_request)} ${can ? '<button class="linkbtn" type="button" id="crDone">Mark handled</button>' : ''}</p>` : ''}${s.status_reason ? `<p class="note bad">${h(s.status_reason)}</p>` : ''}
        <div class="row">${can && s.status === 'pending' ? `<button class="btn btn-primary" type="button" data-a="approve" ${s.paid >= s.advance ? '' : 'disabled title="Advance not verified"'}>${svg('check')} Approve all sessions</button><button class="btn btn-danger" type="button" data-a="reject">Reject</button>` : ''}
          ${can && s.status === 'approved' ? `<button class="btn btn-danger" type="button" data-a="cancel">Cancel future sessions</button>` : ''}${can && ['pending', 'approved'].includes(s.status) ? `<button class="btn btn-glass" type="button" id="adv">${svg('wallet')} Set advance</button>` : ''}
          ${A.can('payments.record') && s.paid < s.total && ['pending', 'approved'].includes(s.status) ? `<button class="btn btn-glass" type="button" id="rec">${svg('cash')} Record payment</button>` : ''}</div></div>
      ${d.payments ? `<div class="card" style="margin-top:16px"><h3>Series payments</h3>${paymentTable(d.payments.map((p) => ({ ...p, reference: s.code, payable: 'recurring', recurring_id: s.id })))}</div>` : ''}
      <div class="card" style="margin-top:16px"><h3>Sessions</h3>${A.table([['Ref', (b) => `<a href="#/bookings/${b.id}" class="num">${h(b.reference)}</a>`], ['Date', (b) => `${h(b.date_label)} · ${h(b.time_label)}`], ['Resource', (b) => h(b.unit_labels)], ['Status', (b) => A.badge(b.display_status)], ['Price', (b) => money(b.total)], ['Covered', (b) => money(b.paid)]], s.sessions)}
      ${s.skipped.length ? `<p class="small muted">Skipped: ${s.skipped.map((x) => `${A.d(x.date)} (${h(x.reason)})`).join(', ')}</p>` : ''}</div>`;
    $$('[data-a]', v).forEach((b) => b.addEventListener('click', async () => { const a = b.dataset.a; let reason = null; if (a !== 'approve') { reason = await A.reason(A.label(a) + ' series', { cls: 'btn-danger' }); if (!reason) return; } else if (!(await A.confirm('Approve all sessions?', 'Each session is re-checked; any that conflict stay pending and are listed.'))) return; const out = await A.act$(() => api.post(`/api/admin/recurring/${id}/${a}`, { reason }), 'Series updated'); if (out && out.failed && out.failed.length) toast(`${out.failed.length} session(s) could not be approved`, 'err'); }));
    $('#adv')?.addEventListener('click', () => A.form({ title: 'Set advance', intro: '<p class="muted">At least the price of the first 3 sessions (setting), at most the total.</p>', fields: [{ name: 'amount', label: 'Advance (৳)', type: 'money', value: s.advance, required: true }], submit: async (f) => { await api.post(`/api/admin/recurring/${id}/advance`, f); toast('Advance updated'); A.reload(); } }));
    $('#rec')?.addEventListener('click', () => recordPayment(`/api/admin/recurring/${id}/payments`, s.advance > s.paid ? s.advance - s.paid : s.total - s.paid));
    $('#crDone')?.addEventListener('click', async () => { const r = await A.reason('Change request handled', { optional: true, text: 'Reschedule individual sessions from their booking pages first.' }); if (r != null) A.act$(() => api.post(`/api/admin/recurring/${id}/clear-request`, { note: r }), 'Marked handled'); });
  } });

  // =============================================================== G. Vouchers & QR check-in
  A.page('vouchers', { title: 'Vouchers', perm: 'vouchers.view', async render(v, p, q) {
    const d = await api.get(`/api/admin/vouchers?q=${encodeURIComponent(q.get('q') || '')}&status=${q.get('status') || ''}`);
    v.innerHTML = A.head('All vouchers', 'Issued only after approval. Each has a random QR token; the public check page shows minimum details.') + `<form class="toolbar" id="flt"><input class="input" name="q" value="${h(q.get('q') || '')}" placeholder="Voucher no, booking ref, name, mobile" aria-label="Search"><select class="input" name="status" aria-label="Status"><option value="">Any status</option>${['approved', 'used', 'expired', 'cancelled'].map((s) => `<option value="${s}" ${q.get('status') === s ? 'selected' : ''}>${A.label(s)}</option>`).join('')}</select><button class="btn btn-glass" type="submit">${svg('search')} Search</button></form>
      <div class="card pad-sm">${A.table([['Voucher', (x) => `<b class="num">${h(x.voucher_no)}</b> ${A.sample(x.is_sample)}<div class="small muted">issued ${A.dt(x.issued_at)} ${h(x.issued_by_name ? 'by ' + x.issued_by_name : '')}</div>`], ['Booking', (x) => `<a href="#/bookings/${x.booking_id}" class="num">${h(x.reference)}</a>`], ['When', (x) => h(x.when)], ['Customer', (x) => `${h(x.customer_name)}<div class="small muted">${h(x.customer_mobile || '')}</div>`], ['Status', (x) => A.badge(x.status)], ['Due', (x) => money(x.due_amount)],
        ['', (x) => `<a class="btn btn-sm btn-glass" href="/api/admin/vouchers/${x.booking_id}/pdf" target="_blank" rel="noopener">${svg('print')} PDF</a>${A.can('vouchers.manage') && x.status === 'approved' ? ` <button class="btn btn-sm btn-danger" type="button" data-c="${x.booking_id}">Cancel</button>` : ''}`, { cls: 'actions' }]], d.vouchers, { empty: A.empty('ticket', 'No vouchers') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/vouchers?' + new URLSearchParams(new FormData(e.target))); });
    $$('[data-c]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Cancel voucher', { cls: 'btn-danger', text: 'The booking stays as it is; only the voucher stops being valid.' }); if (r) A.act$(() => api.post(`/api/admin/vouchers/${b.dataset.c}/cancel`, { reason: r }), 'Voucher cancelled'); }));
  } });
  A.page('checkin', { title: 'QR check-in', perm: 'vouchers.checkin', async render(v) {
    v.innerHTML = A.head('QR check-in', 'Scan the voucher QR with the phone camera (it opens the voucher check page where staff can check in), or paste the link / code here.') + `<form class="card stack" id="cf" novalidate style="max-width:560px"><div class="field"><label for="tk">Voucher link or code</label><input id="tk" name="token" class="input" placeholder="https://…/v/XXXX or XXXX" required></div><button class="btn btn-primary" type="submit">${svg('qr')} Check voucher</button><p class="form-err" hidden></p></form><div id="res" style="margin-top:16px"></div>`;
    NX7.bindForm($('#cf'), async (f) => {
      const tok = f.token.trim().split('/v/').pop().split(/[?#]/)[0];
      $('#res').innerHTML = `<div class="card stack"><p>Open the official check page to see the voucher status, then check in:</p><a class="btn btn-primary" href="/v/${encodeURIComponent(tok)}" target="_blank" rel="noopener">${svg('eye')} Open voucher check</a><button class="btn btn-ok" type="button" id="ci">${svg('check')} Check in now</button></div>`;
      $('#ci').addEventListener('click', () => A.act$(() => api.post('/api/admin/vouchers/checkin/' + encodeURIComponent(tok)), 'Checked in'));
    });
  } });
})();

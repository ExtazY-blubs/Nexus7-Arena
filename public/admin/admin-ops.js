/* Admin modules A–G: Dashboard, Booking Management, Facility Management, Customers, Payments, Recurring, Vouchers. */
(function () {
  'use strict';
  const { h, $, $$, api, svg, money, num, toast, actIcon } = NX7;
  const A = window.ADM;

  // =============================================================== Dashboard
  // Layout from the owner's AI Studio admin: KPI grid, booking trend (7/14/30 days), facility revenue, revenue streams &
  // net position, quick operations, financial summary — plus live status and upcoming bookings from this platform.
  const fmtShort = (iso) => { const [y, m, d] = iso.split('-'); return `${d}/${m}/${y.slice(2)}`; };
  const TILE_IC = { 'Total Bookings': 'cal', "Today's Bookings": 'clock', "Today's Revenue": 'cash', 'Monthly Revenue': 'chart', 'Pending Approvals': 'check', 'Pending Payments': 'wallet',
    'Total Customers': 'users', 'Active Facilities': 'store', 'Active Bookings': 'bolt', "Today's Expenses": 'receipt', 'POS Items Sales': 'coffee', 'Active Tournaments': 'trophy' };
  const tile = (label, value, { cls = '', href = '', sub = '' } = {}) => `<${href ? `a href="${href}"` : 'div'} class="card kpi"><span class="k-ic" aria-hidden="true">${svg(TILE_IC[label] || 'grid')}</span><span class="k-lbl">${h(label)}</span><span class="k-val ${cls}">${value}</span>${sub ? `<span class="k-sub">${sub}</span>` : ''}</${href ? 'a' : 'div'}>`;
  const barsSvg = (w, rows, series, o = {}) => NX7.barsSvg(w, rows, series, { label: o.label, money: o.isMoney, colorOf: o.colorOf ? (i) => o.colorOf(i) : null, aria: o.aria, integer: !o.isMoney });
  const mountChart = NX7.mountChart;
  const SHORT = { football: 'Football', cricket: 'Cricket', mini_bar_football: 'Mini Bar', swimming: 'Swimming', badminton: 'Badminton', pool_8ball: '8-Ball' };

  const greet = () => { const hr = +new Date().toLocaleString('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Dhaka' }); return hr < 5 ? 'Good evening' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening'; };
  // v8.1 SaaS dashboard: KPI tiles with sparklines + change vs the previous period, revenue (or bookings) area chart with a
  // summary strip, booking status donut, facility bars, booking funnel, top facilities / POS items, recent bookings.
  // Every chart uses NX7.mountChart: one tooltip at a time, none on empty columns, closes on scroll or an outside tap.
  const plural = NX7.plural;
  const pctChange = (cur, prev) => (prev > 0 ? Math.round(((cur - prev) / prev) * 100) : cur > 0 ? null : 0);
  const delta = (cur, prev, n) => { const p = pctChange(cur, prev); const cls = p == null || p > 0 ? 'up' : p < 0 ? 'down' : 'flat';
    return `<span class="k-delta ${cls}">${p == null ? 'New' : `${p > 0 ? '▲' : p < 0 ? '▼' : '•'} ${Math.abs(p)}%`}</span><span class="k-vs">vs previous ${plural(n, 'day')}</span>`; };
  // v8.3 Floodlight: one colour per facility, transaction tones, and the insights banner.
  const FAC_COLORS = ['var(--fl-orange)', 'var(--fl-emerald)', 'var(--fl-gold)', 'var(--fl-coral)', 'var(--fl-violet)', 'var(--fl-sky)'];
  const TXN_TONE = { verified: 'ok', pending_verification: 'warn', rejected: 'bad' };
  const TXN_LABEL = { verified: 'Approved', pending_verification: 'Pending', rejected: 'Rejected' };
  function insights(d, fac, showMoney) {
    const k = d.kpis, top = fac.slice().sort((a, b) => (showMoney ? b.revenue - a.revenue : b.bookings - a.bookings))[0];
    const util = (d.utilization || []).slice().sort((a, b) => b.pct - a.pct)[0];
    const bits = [];
    if (top && (showMoney ? top.revenue : top.bookings)) bits.push(`<b>${h(top.label)}</b> leads this month with ${h(showMoney ? money(top.revenue) : plural(top.bookings, 'booking'))}`);
    if (util && util.pct) bits.push(`busiest by hours: <b>${h(util.facility)}</b> at ${h(String(util.pct))}%`);
    if (k.pending_payments) bits.push(`<b>${h(plural(k.pending_payments, 'payment'))}</b> waiting for verification`);
    if (k.pending_approvals) bits.push(`<b>${h(num(k.pending_approvals))}</b> waiting for approval`);
    if (!bits.length) bits.push('All clear — nothing is waiting for you right now');
    return `<section class="dash-insights span-full" data-sec="insights" aria-label="Insights"><span class="di-ic">${svg('bolt')}</span><p><b>Insights</b> · ${bits.join(' · ')}.</p></section>`;
  }
  const STATUS = [['approved', 'Approved', 'var(--c1)'], ['completed', 'Completed', 'var(--c2)'], ['pending', 'Waiting', 'var(--c3)'], ['cancelled', 'Cancelled / no-show', 'var(--c4)']];
  const STATUS_OF = { approved: 'approved', completed: 'completed', pending: 'pending', on_hold: 'pending', cancelled: 'cancelled', rejected: 'cancelled', no_show: 'cancelled' };
  const FUNNEL = { requested: 'Requested', paid_submitted: 'Payment sent', verified: 'Payment verified', approved: 'Approved', checked_in: 'Checked in' };
  A.page('', { title: 'Dashboard', perm: 'overview.view', async render(v) {
    const d = await api.get('/api/admin/overview');
    const k = d.kpis, x = d.extra || {};
    const showMoney = k.today_revenue !== undefined;
    let dp = {}; try { dp = JSON.parse(localStorage.getItem('nx7_dash_prefs') || '{}') || {}; } catch { dp = {}; }
    const hide = new Set(dp.hide || []);
    let range = +(A.LS_range || dp.range || 14);
    const fac = ['football', 'cricket', 'mini_bar_football', 'swimming', 'badminton', 'pool_8ball'].map((c) => { const r = (x.top_facilities || []).find((f) => f.code === c) || {}; return { code: c, short: SHORT[c], label: A.act(c).name_en, bookings: r.bookings || 0, hours: r.hours || 0, revenue: r.revenue || 0 }; });
    const mix = STATUS.map(([key, label, color]) => ({ key, label, color, value: (x.status_mix || []).filter((s) => STATUS_OF[s.s] === key).reduce((a, s) => a + s.n, 0) }));
    const mixTotal = mix.reduce((a, p) => a + p.value, 0);
    const funnel = x.funnel || [], fTop = Math.max(1, (funnel[0] || {}).n || 0);
    v.innerHTML = `${d.sample_data ? `<p class="note warn" style="margin-bottom:16px">${svg('warn')}<span>Some SAMPLE data is still here (shown with a SAMPLE tag). Before going live remove it: SAMPLE shop items with <a href="#/items/products" style="text-decoration:underline;text-underline-offset:3px">Products → Remove SAMPLE items</a>; a fully sample database is wiped with <code class="k">npm run reset:clean</code> (see README).</span></p>` : ''}
      <section class="dash-hello"><div class="dh-text"><h1>${h(greet())}, ${h(((A.me && A.me.full_name) || '').split(' ')[0] || 'there')}</h1><p>Here is your arena at a glance — ${h(NX7.fmtDate(Math.floor(Date.now() / 1000)))}.</p></div>
        <div class="dh-chips" data-sec="stats">${showMoney ? `<a class="dh-chip" href="#/finance"><span class="dh-ic">${svg('cash')}</span><span><small>Today's revenue</small><b>${h(money(k.today_revenue))}</b></span></a><a class="dh-chip" href="#/finance"><span class="dh-ic">${svg('chart')}</span><span><small>This month</small><b>${h(money(k.monthly_revenue))}</b></span></a>` : ''}
          <a class="dh-chip" href="#/approvals"><span class="dh-ic">${svg('check')}</span><span><small>Waiting for approval</small><b>${h(num(k.pending_approvals))}</b></span></a></div>
        <div class="dh-actions">${A.can('bookings.create') ? `<a class="btn btn-primary" href="#/bookings/new">${svg('plus')} New booking</a>` : ''}${A.can('vouchers.checkin') ? `<a class="btn btn-glass" href="#/checkin">${svg('qr')} Gate check-in</a>` : ''}<button type="button" class="btn btn-glass" id="dashCust" aria-label="Customize dashboard">${svg('settings')} Customize</button></div></section>
      <div class="dash-range" data-sec="kpis"><span class="small muted" id="rangeLbl"></span><div class="seg-mini" role="group" aria-label="Period">${[7, 14, 30].map((n) => `<button type="button" data-range="${n}" aria-pressed="${n === range}">${n}D</button>`).join('')}</div></div>
      <div class="grid g-kpi kpi2" data-sec="kpis" id="kpis"></div>
      <div class="dash-grid v81">
        ${insights(d, fac, showMoney)}
        <div class="card dash-card span-2" data-sec="trend"><div class="dc-head"><div><h2>${svg('chart')} ${showMoney ? 'Revenue Overview' : 'Bookings'}</h2><p class="dc-sub" id="areaSub"></p></div>${showMoney && A.can('reports.view') ? `<a class="dc-link" href="#/reports">Reports ↗</a>` : ''}</div>
          <div class="sum-strip" id="sumStrip"></div><div id="areaChart"></div></div>
        <div class="card dash-card" data-sec="mix"><div class="dc-head"><div><h2>${svg('cal')} Bookings this month</h2><p class="dc-sub">By status · ${h(plural(mixTotal, 'booking'))}</p></div></div>
          ${mixTotal ? `<div id="mixChart" class="mix-chart"></div><ul class="mix-legend">${mix.map((p) => `<li><i style="background:${p.color}"></i><span>${h(p.label)}</span><b class="num">${h(num(p.value))}</b><small>${mixTotal ? Math.round((p.value / mixTotal) * 100) : 0}%</small></li>`).join('')}</ul>` : A.empty('cal', 'No bookings this month yet')}</div>
        ${showMoney ? `<div class="card dash-card" data-sec="facdonut"><div class="dc-head"><div><h2>${svg('store')} Facility Breakdown</h2><p class="dc-sub">This month · booking revenue by facility</p></div></div>
          ${(() => { const tot = fac.reduce((a, f) => a + f.revenue, 0); return tot ? `<div id="facDonut" class="mix-chart"></div><ul class="mix-legend fac-legend">${fac.map((f, i) => `<li><i style="background:${FAC_COLORS[i % FAC_COLORS.length]}"></i><span>${h(f.label)}</span><b class="num">${h(money(f.revenue))}</b><small>${Math.round((f.revenue / tot) * 1000) / 10}%</small></li>`).join('')}</ul>` : A.empty('store', 'No booking revenue this month yet'); })()}</div>
        <div class="card dash-card span-2" data-sec="cashflow"><div class="dc-head"><div><h2>${svg('cash')} Cash Flow</h2><p class="dc-sub" id="cashSub"></p></div></div><div id="cashChart"></div></div>` : ''}
        ${(d.utilization || []).length ? `<div class="card dash-card" data-sec="goals"><div class="dc-head"><div><h2>${svg('bolt')} Goals · Utilisation</h2><p class="dc-sub">This month · hours booked of opening hours</p></div></div>
          <div class="goals">${d.utilization.map((u, i) => `<div class="goal"><div class="row between"><span>${h(u.facility)}</span><b class="num">${h(String(u.pct))}%</b></div><span class="goal-t"><i style="--w:${Math.min(1, u.pct / 100).toFixed(3)};background:${FAC_COLORS[i % FAC_COLORS.length]}"></i></span><small class="muted num">${h(String(u.hours))} h of ${h(String(Math.round(u.open)))} h</small></div>`).join('')}</div></div>` : ''}
        ${d.recent_payments ? `<div class="card dash-card" data-sec="txns"><div class="dc-head"><h2>${svg('wallet')} Recent Transactions</h2><a class="dc-link" href="#/payments">All payments ↗</a></div>
          ${d.recent_payments.length ? `<ul class="txn-list">${d.recent_payments.map((p) => `<li><span class="txn-ic ${TXN_TONE[p.status] || ''}">${svg(p.status === 'rejected' ? 'x' : p.status === 'verified' ? 'check' : 'clock')}</span><span class="txn-m"><b>${h(p.customer_name || '—')}</b><small class="num">${h(p.reference || '')} · ${h(A.dt(p.submitted_at))}</small></span><span class="txn-r"><b class="num">${h(money(p.amount))}</b><span class="tag ${TXN_TONE[p.status] || ''}">${h(TXN_LABEL[p.status] || p.status)}</span></span></li>`).join('')}</ul>` : A.empty('wallet', 'No payments yet')}</div>` : ''}
        <div class="card dash-card" data-sec="facility"><div class="dc-head"><div><h2>${svg('store')} By facility</h2><p class="dc-sub">This month · ${showMoney ? 'booking revenue' : 'bookings'}</p></div></div>
          <div class="hbars" role="list">${(() => { const key = showMoney ? 'revenue' : 'bookings', max = Math.max(1, ...fac.map((f) => f[key])); return fac.slice().sort((a, b) => b[key] - a[key]).map((f, i) => `<div class="hb" role="listitem"><span class="hb-l">${h(f.label)}</span><span class="hb-v num">${h(showMoney ? money(f.revenue) : num(f.bookings))}</span><span class="hb-t"><i style="--w:${(f[key] / max).toFixed(3)};background:var(--c${(i % 6) + 1})"></i></span><small class="hb-s">${h(plural(f.bookings, 'booking'))} · ${h(plural(f.hours, 'hour'))}</small></div>`).join(''); })()}</div></div>
        <div class="card dash-card" data-sec="funnel"><div class="dc-head"><div><h2>${svg('filter')} Booking funnel</h2><p class="dc-sub">This month · from request to check-in</p></div></div>
          <ol class="funnel">${funnel.map((s, i) => `<li><span class="fn-l">${h(FUNNEL[s.k] || s.k)}</span><span class="fn-t"><i style="--w:${(s.n / fTop).toFixed(3)}"></i><b class="num">${h(num(s.n))}</b></span><small>${i ? `${funnel[i - 1].n ? Math.round((s.n / funnel[i - 1].n) * 100) : 0}% of previous` : '100%'}</small></li>`).join('')}</ol></div>
        <div class="card dash-card" data-sec="topfac"><div class="dc-head"><h2>${svg('trophy')} Top facilities</h2><a class="dc-link" href="#/facilities">Facilities ↗</a></div>
          ${A.table([['Facility', (f) => `<b>${h(f.label)}</b>`], ['Bookings', (f) => `<span class="num">${h(num(f.bookings))}</span>`], ['Hours', (f) => `<span class="num">${h(String(f.hours))}</span>`], ...(showMoney ? [['Revenue', (f) => `<span class="num">${h(money(f.revenue))}</span>`]] : [])],
            fac.filter((f) => f.bookings).sort((a, b) => b.bookings - a.bookings).slice(0, 5), { empty: A.empty('store', 'No bookings this month yet') })}</div>
        ${showMoney ? `<div class="card dash-card" data-sec="topitems"><div class="dc-head"><h2>${svg('coffee')} Top POS items</h2>${A.can('pos.sell') || A.can('products.view') ? `<a class="dc-link" href="#/items/sales">Sales ↗</a>` : ''}</div>
          ${A.table([['Item', (r) => `<b>${h(r.name)}</b>`], ['Sold', (r) => `<span class="num">${h(num(r.qty))}</span>`], ['Revenue', (r) => `<span class="num">${h(money(r.revenue))}</span>`]], x.top_items || [], { empty: A.empty('coffee', 'No counter sales this month yet') })}</div>` : ''}
        <div class="card dash-card span-2" data-sec="recent"><div class="dc-head"><h2>${svg('clock')} Recent bookings</h2>${A.can('bookings.view') ? `<a class="dc-link" href="#/bookings">All bookings ↗</a>` : ''}</div>
          ${A.table([['Booking', (b) => `<a href="#/bookings/${b.id}"><b class="num">${h(b.reference)}</b></a> ${A.sample(b.is_sample)}`], ['Customer', (b) => h((b.customer && b.customer.full_name) || b.guest_name || '—')], ['Facility', (b) => `${h(b.activity_name_en)}<div class="small muted">${h(b.unit_labels)}</div>`], ['When', (b) => `<span class="num">${h(b.date_label)}</span><div class="small muted num">${h(b.time_label)}</div>`], ['Status', (b) => A.badge(b.display_status)]], d.recent || [], { empty: A.empty('cal', 'No bookings yet') })}</div>
        ${showMoney && d.month ? (() => {
          const m = d.month, r = m.revenue, tot = Math.max(1, r.booking + r.sales + r.tournament + (r.other || 0));
          const pct = (y) => Math.round((y / tot) * 1000) / 10;
          return `<div class="card dash-card" data-sec="streams"><div class="dc-head"><div><h2>${svg('cash')} Revenue Streams & Net Position</h2><p class="dc-sub">This month · Verified booking revenue ${h(money(r.booking))} · Outstanding due ${h(money(m.outstanding_due))}</p></div>${A.can('finance.view') ? `<a class="dc-link" href="#/finance">Ledger ↗</a>` : ''}</div>
            <div class="stream-bar" role="img" aria-label="Revenue split"><i style="width:${pct(r.booking)}%;background:var(--c1)"></i><i style="width:${pct(r.sales)}%;background:var(--c2)"></i><i style="width:${pct(r.tournament)}%;background:var(--c3)"></i><i style="width:${pct(r.other || 0)}%;background:var(--c4)"></i></div>
            <div class="streams"><div><span class="s-lbl"><i style="background:var(--c1)"></i>Booking revenue</span><div class="s-val">${h(money(r.booking))}</div><span class="s-sub">${pct(r.booking)}% share</span></div>
              <div><span class="s-lbl"><i style="background:var(--c2)"></i>POS sales</span><div class="s-val">${h(money(r.sales))}</div><span class="s-sub">Profit ${h(money(m.sales_profit))}</span></div>
              <div><span class="s-lbl"><i style="background:var(--c3)"></i>Tournaments</span><div class="s-val">${h(money(r.tournament))}</div><span class="s-sub">${pct(r.tournament)}% share</span></div>
              <div><span class="s-lbl">Net profit</span><div class="s-val" style="color:${m.net_profit < 0 ? 'var(--bad)' : 'var(--adm-accent-text)'}">${m.net_profit < 0 ? '−' : ''}${h(money(Math.abs(m.net_profit)))}</div><span class="s-sub">Expenses ${h(money(m.expenses))}</span></div></div>
            <div class="fin-sum" style="margin-top:14px">${[['Total revenue', r.total], ['Cost of goods (COGS)', m.cogs], ['Product gross profit', m.sales_profit], ['Total expenses', m.expenses], ['Refunds', m.refunds], ['Outstanding due', m.outstanding_due]].map(([l, y]) => `<div><small>${h(l)}</small><b>${h(money(y))}</b></div>`).join('')}</div></div>`;
        })() : ''}
        <div class="card dash-card" data-sec="quick"><h2 style="margin-bottom:12px">${svg('bolt')} Quick Operations</h2><div class="quick-ops">
          ${[['#/payments/verify', 'Verify Pending Payments', k.pending_payments, 'payments.view'], ['#/approvals', 'Approve Bookings & Issue Vouchers', k.pending_approvals, 'bookings.view'], ['#/refunds', 'Refund Requests', k.refunds_pending, 'payments.view'],
            ['#/bookings/new', 'New Counter Booking', '', 'bookings.create'], ['#/pos', 'Open POS Counter Sales', 'Coffee / Juice', 'pos.sell'], ['#/checkin', 'Gate Check-in (QR)', '', 'vouchers.checkin'],
            ['#/items/inventory?status=low', 'Low Stock Items', k.low_stock, 'products.view'], ['#/sms', 'SMS Payments to Check', d.sms_to_check, 'sms.view']].filter((q) => A.can(q[3]) && q[2] !== undefined)
            .map(([href, l, n]) => `<a href="${href}">${h(l)}<span class="${typeof n === 'number' ? (n > 0 ? 'warn' : '') : ''}">${typeof n === 'number' ? h(num(n)) : h(n)}</span></a>`).join('')}</div></div>
        <div class="card dash-card" data-sec="upcoming"><div class="dc-head"><h2>${svg('cal')} Coming Up</h2><a class="dc-link" href="#/calendar">Calendar ↗</a></div>
          ${d.upcoming.length ? A.table([['When', (b) => `<b class="num">${h(b.date_label)}</b><div class="small muted num">${h(b.time_label)}</div>`], ['Facility', (b) => `${h(b.activity_name_en)}<div class="small muted">${h(b.unit_labels)}</div>`], ['Customer', (b) => h((b.customer && b.customer.full_name) || '—')], ['Status', (b) => A.badge(b.display_status)], ['', (b) => `<a class="btn btn-sm" href="#/bookings/${b.id}">Open</a>`, { cls: 'actions' }]], d.upcoming) : A.empty('cal', 'Nothing coming up')}</div>
        <div class="card dash-card" data-sec="live"><h2>${svg('bolt')} Live Right Now</h2><p class="dc-sub">${h(plural(k.units_free_now, 'area'))} free of ${h(num(k.units_total))} · ${h(plural(k.active_bookings, 'booking'))} playing · ${h(num(k.upcoming_today))} more today</p><div class="live-list" style="margin-top:10px">${d.live.map((u) => `<div><span>${h(u.name_en)}</span>${A.badge(u.state === 'free' ? 'available' : u.state === 'maintenance' ? 'maintenance' : 'approved', u.state === 'free' ? 'Free' : u.state === 'maintenance' ? 'Maintenance' : 'In use' + (u.until ? ' · until ' + u.until : ''))}</div>`).join('')}</div></div>
      </div>`;
    const T = d.trend || [];
    const sum = (rows, key) => rows.reduce((a, r) => a + (r[key] || 0), 0);
    const paint = (n) => {
      const cur = T.slice(-n), prev = T.slice(-2 * n, -n);
      const tot = sum(cur, 'total'), ptot = sum(prev, 'total'), appr = sum(cur, 'approved'), pappr = sum(prev, 'approved');
      const rev = sum(cur, 'revenue'), prev_rev = sum(prev, 'revenue'), nc = sum(cur, 'new_customers'), pnc = sum(prev, 'new_customers');
      const rate = tot ? Math.round((appr / tot) * 100) : 0, prate = ptot ? Math.round((pappr / ptot) * 100) : 0;
      const tile = (label, value, { spark = null, dl = '', href = '', sub = '', cls = '', color = 'var(--chart-1)' } = {}) => `<${href ? `a href="${href}"` : 'div'} class="card kpi"><span class="k-lbl">${h(label)}</span><span class="k-val ${cls}">${value}</span>${spark ? NX7.sparkSvg(spark, { color }) : ''}${dl ? `<span class="k-foot">${dl}</span>` : sub ? `<span class="k-sub">${sub}</span>` : ''}</${href ? 'a' : 'div'}>`;
      $('#kpis').innerHTML = [
        tile('Bookings', h(num(tot)), { spark: cur.map((r) => r.total), dl: delta(tot, ptot, n), href: '#/bookings', color: 'var(--chart-2)' }),
        showMoney ? tile('Revenue', h(money(rev)), { spark: cur.map((r) => r.revenue), dl: delta(rev, prev_rev, n), href: '#/finance' }) : '',
        tile('Approval rate', `${rate}%`, { spark: cur.map((r) => (r.total ? r.approved / r.total : 0)), dl: `<span class="k-delta ${rate >= prate ? 'up' : 'down'}">${rate >= prate ? '▲' : '▼'} ${Math.abs(rate - prate)} pts</span><span class="k-vs">vs previous ${plural(n, 'day')}</span>`, color: 'var(--chart-3, var(--c3))' }),
        tile('New customers', h(num(nc)), { spark: cur.map((r) => r.new_customers || 0), dl: delta(nc, pnc, n), href: '#/customers', color: 'var(--c4)' }),
        tile('Pending approvals', h(num(k.pending_approvals)), { href: '#/approvals', cls: k.pending_approvals ? 'warn' : '', sub: k.pending_approvals ? 'Waiting for you' : 'All clear' }),
        tile('Pending payments', h(num(k.pending_payments)), { href: '#/payments/verify', cls: k.pending_payments ? 'warn' : '', sub: k.pending_payments ? `${h(plural(k.pending_payments, 'payment'))} to check` : 'All clear' }),
      ].join('');
      $('#rangeLbl').textContent = `Last ${plural(n, 'day')}`;
      const best = cur.reduce((p, r) => ((showMoney ? r.revenue : r.total) > (showMoney ? p.revenue : p.total) ? r : p), cur[0] || {});
      const key = showMoney ? 'revenue' : 'total', total = showMoney ? rev : tot, ptotal = showMoney ? prev_rev : ptot, p = pctChange(total, ptotal);
      const fmt = (y) => (showMoney ? money(y) : plural(y, 'booking'));
      $('#sumStrip').innerHTML = [['Total', fmt(total)], ['Average a day', showMoney ? money(Math.round(total / Math.max(1, n))) : `${(total / Math.max(1, n)).toFixed(1)}`], ['Best day', best && best[key] ? `${fmtShort(best.date).slice(0, 5)} · ${fmt(best[key])}` : '—'],
        ['vs previous', `<span class="k-delta ${p == null || p > 0 ? 'up' : p < 0 ? 'down' : 'flat'}">${p == null ? 'New' : `${p > 0 ? '▲' : p < 0 ? '▼' : '•'} ${Math.abs(p)}%`}</span>`]]
        .map(([l, val], i) => `<div><small>${h(l)}</small><b>${i === 3 ? val : h(val)}</b></div>`).join('');
      $('#areaSub').textContent = `Last ${plural(n, 'day')} · ${showMoney ? 'booking + POS revenue by business day' : 'bookings by business day'}`;
      const rows = cur.map((r) => ({ label: fmtShort(r.date).slice(0, 5), v: r[key] || 0, r }));
      if (showMoney && $('#cashChart')) {
        let run = 0; const cum = cur.map((r) => ({ label: fmtShort(r.date).slice(0, 5), v: (run += r.revenue || 0), r }));
        $('#cashSub').textContent = `Last ${plural(n, 'day')} · cumulative cash in · ${money(run)}`;
        mountChart($('#cashChart'), (w) => NX7.areaSvg(w, cum, { money: true, aria: `Cumulative cash in, last ${n} days`, color: 'var(--fl-orange)' }),
          (i) => `<b>${h(fmtShort(cum[i].r.date))}</b><span><i style="background:var(--fl-orange)"></i>${h(money(cum[i].v))} so far</span><span>${h(money(cum[i].r.revenue || 0))} that day</span>`);
      }
      mountChart($('#areaChart'), (w) => NX7.barSvg(w, rows, { money: showMoney, aria: `${showMoney ? 'Revenue' : 'Bookings'}, last ${n} days`, color: 'var(--fl-orange)' }),
        (i) => { const r = rows[i].r; return `<b>${h(fmtShort(r.date))}</b>${showMoney ? `<span><i style="background:var(--chart-1)"></i>${h(money(r.revenue))}</span>` : ''}<span>${h(plural(r.total, 'booking'))} · ${h(num(r.approved))} approved</span>`; });
      $$('[data-range]', v).forEach((b) => b.setAttribute('aria-pressed', String(+b.dataset.range === n)));
    };
    paint(range);
    if ($('#mixChart')) mountChart($('#mixChart'), (w) => NX7.donutSvg(w, mix, { center: num(mixTotal), sub: plural(mixTotal, 'booking', null, { num: false }), aria: 'Bookings this month by status' }),
      (i) => `<b>${h(mix[i].label)}</b><span>${h(plural(mix[i].value, 'booking'))} · ${Math.round((mix[i].value / Math.max(1, mixTotal)) * 100)}%</span>`, { place: 'point' });
    if ($('#facDonut')) { const parts = fac.map((f, i) => ({ label: f.label, value: f.revenue, color: FAC_COLORS[i % FAC_COLORS.length] })), tot = parts.reduce((a, p) => a + p.value, 0);
      mountChart($('#facDonut'), (w) => NX7.donutSvg(w, parts, { center: money(tot), sub: 'this month', aria: 'Booking revenue by facility this month' }),
        (i) => `<b>${h(parts[i].label)}</b><span>${h(money(parts[i].value))} · ${Math.round((parts[i].value / Math.max(1, tot)) * 1000) / 10}%</span>`, { place: 'point' }); }
    $$('[data-sec]', v).forEach((el) => { el.hidden = hide.has(el.dataset.sec); });
    // Customize: which parts of the dashboard show, and the default period.
    const SECTIONS = [['stats', 'Greeting stats (revenue today / this month / waiting)'], ['kpis', 'Figure tiles'], ['insights', 'Insights banner'], ['trend', showMoney ? 'Revenue overview' : 'Bookings chart'], ['facdonut', 'Facility breakdown'], ['cashflow', 'Cash flow'], ['goals', 'Goals · utilisation'], ['txns', 'Recent transactions'], ['mix', 'Bookings by status'], ['facility', 'By facility'], ['funnel', 'Booking funnel'],
      ['topfac', 'Top facilities'], ['topitems', 'Top POS items'], ['recent', 'Recent bookings'], ['streams', 'Revenue streams & net position'], ['quick', 'Quick operations'], ['upcoming', 'Coming up'], ['live', 'Live right now']].filter(([key]) => $(`[data-sec="${key}"]`, v));
    $('#dashCust')?.addEventListener('click', () => A.form({ title: 'Customize dashboard', intro: '<p class="small muted">Saved on this device. Every section stays available from the menu.</p>',
      fields: [...SECTIONS.map(([key, l]) => ({ name: 's_' + key, label: l, type: 'checkbox', value: !hide.has(key), full: true })),
        { name: 'range', label: 'Dashboard opens on', type: 'select', options: [['7', 'Last 7 days'], ['14', 'Last 14 days'], ['30', 'Last 30 days']], value: String(dp.range || 14) }],
      submit: async (f) => {
        const next = { hide: SECTIONS.filter(([key]) => !f['s_' + key]).map(([key]) => key), range: +f.range || 14 };
        try { localStorage.setItem('nx7_dash_prefs', JSON.stringify(next)); } catch { /* storage off: applies this time only */ }
        A.LS_range = next.range; toast('Dashboard updated'); A.reload();
      } }));
    $$('[data-range]', v).forEach((b) => b.addEventListener('click', () => { range = A.LS_range = +b.dataset.range; paint(range); }));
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
    const permFor = { approved: 'bookings.approve', rejected: 'bookings.approve', on_hold: 'bookings.approve', pending: 'bookings.approve', cancelled: 'bookings.cancel', completed: 'bookings.edit', no_show: 'bookings.edit' };
    const btn = { approved: ['btn-primary', 'check', 'Approve'], rejected: ['btn-danger', 'ban', 'Reject'], on_hold: ['btn-glass', 'clock', 'Put on hold'], pending: ['btn-glass', 'refresh', 'Back to pending'], cancelled: ['btn-danger', 'ban', 'Cancel'], completed: ['btn-ok', 'flag', 'Mark completed'], no_show: ['btn-danger', 'ban', 'No-show'] };
    // v8.25 owner's crash "Cannot read properties of undefined (reading '0')": the server listed the system-only 'expired'
    // step, which has no button here (btn.expired[0]). Only steps a person can take get a button.
    const tr = (b.allowed_transitions || []).filter((t2) => btn[t2] && permFor[t2] && A.can(permFor[t2]));
    const ap = b.approval; // verified vs required advance, the same check the server enforces on Approve
    const apBlocked = !!(ap && !ap.ok);
    const m = b.money || {};
    const closed = !!m.closed;
    const cu = b.customer || { type: 'guest' };
    const apBox = !ap ? '' : ap.ok
      ? `<p class="note ok" id="apvWhy">${svg('check')} Advance verified: <b class="num">${money(ap.verified)}</b> of <b class="num">${money(ap.required)}</b>${ap.scope === 'series' ? ` (series ${h(ap.ref)})` : ''}. Ready to approve.</p>`
      : `<div class="note warn" id="apvWhy" role="status">${svg('info')} <div><b>Approval blocked.</b> Verified <b class="num">${money(ap.verified)}</b> · Required <b class="num">${money(ap.required)}</b> · Still needed <b class="num">${money(ap.short)}</b>${ap.pending ? ` · Waiting for verification <b class="num">${money(ap.pending)}</b> (not counted)` : ''}<div class="small">${h(ap.reason)}</div></div></div>`;
    const sumRow = (l, val, o = {}) => `<div class="sum-row${o.cls ? ' ' + o.cls : ''}"${o.style ? ` style="${o.style}"` : ''}><span>${o.b ? `<b>${l}</b>` : l}</span>${o.b ? `<b class="num">${val}</b>` : `<span class="num">${val}</span>`}</div>`;
    const moneyRows = [
      sumRow(closed ? 'Original total (kept as history)' : 'Total', `<b class="num">${money(m.original_total ?? b.total)}</b>`, { cls: 'total' }),
      sumRow('Advance required', money(b.advance)),
      sumRow('Paid (verified, net of refunds)', money(m.net_paid ?? b.paid)),
      m.overpaid ? sumRow('Paid over the total — refund owed to the customer', money(m.overpaid), { style: 'color:var(--warn)' }) : '',
      m.pending_verification ? sumRow('Waiting for verification (not counted)', money(m.pending_verification), { style: 'color:var(--warn)' }) : '',
      m.refund_to_confirm ? sumRow('Refund due once the cancellation is confirmed', money(m.refund_to_confirm)) : '',
      m.refund_requested ? sumRow('Refund requested (waiting for approval)', money(m.refund_requested)) : '',
      m.refund_approved ? sumRow('Refund approved (not paid out yet)', money(m.refund_approved)) : '',
      m.refunded ? sumRow('Refunded (money returned)', money(m.refunded)) : '',
      closed && m.kept_under_policy ? sumRow('Kept under the cancellation policy', money(m.kept_under_policy)) : '',
      sumRow(closed ? `Collectible due <span class="small muted">(${h(A.label(b.booking_status))} — nothing to collect)</span>` : 'Due', money(b.due), { b: true }),
    ].join('');
    v.innerHTML = A.head(`${b.activity_name_en} · ${b.reference}`, `${A.label(b.source)} booking ${A.sample(b.is_sample)}`, `<a class="btn btn-glass" href="#/bookings">${svg('back')} Back</a>`) +
      `<div class="split"><div class="stack">
        <div class="card stack"><div class="row between"><div class="row">${A.badge(b.display_status)} ${A.badge(b.payment_status)} ${b.voucher ? A.badge(b.voucher.status, 'Voucher ' + b.voucher.status) : ''}</div><div class="row">${tr.map((t2) => { const off = t2 === 'approved' && apBlocked; return `<button class="btn btn-sm ${btn[t2][0]}" type="button" data-to="${t2}"${off ? ` disabled aria-describedby="apvWhy" title="${h(ap.reason)}"` : ''}>${svg(btn[t2][1])} ${btn[t2][2]}</button>`; }).join('')}</div></div>
          ${b.status_reason ? `<p class="note warn">${svg('info')} ${h(b.status_reason)}</p>` : ''}${apBox}
          <dl class="kv"><dt>Date</dt><dd>${h(b.date_label)}</dd><dt>Time</dt><dd class="num">${h(b.time_label)} (${b.hours < 1 ? Math.round(b.hours * 60) + ' min' : b.hours + ' h'})</dd><dt>Resource</dt><dd>${h(b.unit_labels)}</dd>${b.quantity > 1 ? `<dt>Swimmers</dt><dd>${b.quantity}</dd>` : ''}${b.players ? `<dt>Players</dt><dd>${b.players}</dd>` : ''}${b.hand_cash ? `<dt>Advance</dt><dd><span class="badge warn">Hand cash promised</span> <span class="small muted">Take the cash, then Record payment → Hand Cash.</span></dd>` : ''}
            <dt>Customer</dt><dd>${cu.type === 'guest' ? `${h(cu.full_name || '—')} · ${h(cu.mobile || '')} <span class="badge">Guest</span>` : cu.id ? `<a href="#/customers/${cu.id}">${h(cu.full_name)}</a> · ${h(cu.mobile)} · <span class="num">${h(cu.customer_code)}</span>` : '<span class="muted">Customer record not found</span>'}</dd>
            ${b.group_id ? `<dt>Multi-slot request</dt><dd><a href="#/agent-requests/${b.group_id}">${h(b.group?.code || 'Open request')}</a> ${b.group ? grpBadge(b.group.status) : ''}</dd>` : ''}${b.recurring_id ? `<dt>Recurring</dt><dd><a href="#/recurring/${b.recurring_id}">${h(b.recurring_code)}</a></dd>` : ''}<dt>Created by</dt><dd>${h(b.created_by || (b.source === 'guest' ? 'Guest (website)' : 'Customer (website)'))} · ${A.dt(b.created_at)}</dd>
            ${b.approved_by ? `<dt>Approved by</dt><dd>${h(b.approved_by)} · ${A.dt(b.approved_at)}</dd>` : ''}${b.customer_note ? `<dt>Customer note</dt><dd>${h(b.customer_note)}</dd>` : ''}</dl>
          <div class="divider"></div>
          ${(b.segments || []).length ? b.segments.map((s) => `<div class="sum-row"><span>${A.label(s.label)} ${h(s.from)}–${h(s.to)} @ ${money(s.rate_per_hour)}/h</span><span class="num">${money(s.amount)}</span></div>`).join('') : '<p class="small muted">No price breakdown was saved for this booking.</p>'}
          ${(b.discount_lines || []).map((l) => `<div class="sum-row" style="color:var(--ok)"><span>${h(l.name)}</span><span class="num">−${money(l.amount)}</span></div>`).join('')}
          ${moneyRows}
          <div class="row">${A.can('bookings.reschedule') && ['pending', 'on_hold', 'approved'].includes(b.booking_status) ? `<button class="btn btn-glass btn-sm" type="button" id="resch">${svg('cal')} Reschedule</button>` : ''}
            ${A.can('payments.record') && !b.recurring_id && ['pending', 'on_hold', 'approved', 'completed'].includes(b.booking_status) && b.due > 0 ? `<button class="btn btn-glass btn-sm" type="button" id="recPay">${svg('cash')} Record payment</button> <button class="btn btn-ok btn-sm" type="button" id="collectDue">${svg('cash')} Collect full due ${money(b.due)} (cash)</button>` : ''}
            ${A.can('refunds.request') && b.paid > 0 ? `<button class="btn btn-glass btn-sm" type="button" id="refund">${svg('refresh')} Refund</button>` : ''}
            ${b.voucher ? `<a class="btn btn-glass btn-sm" href="/api/admin/vouchers/${b.id}/pdf" target="_blank" rel="noopener">${svg('download')} Voucher PDF</a>` : ''}
            ${A.can('vouchers.manage') && b.booking_status === 'approved' ? `<button class="btn btn-ghost btn-sm" type="button" data-vact="reissue">${svg('refresh')} Re-issue voucher QR</button>` : ''}</div></div>
        ${b.payments ? `<div class="card"><h2 style="font-size:var(--fs-h3)">Payments</h2>${A.table([['Method', (p) => h(p.method)], ['Amount', (p) => `<b class="num">${money(p.amount)}</b>`], ['TrxID / sender', (p) => `<span class="num">${h(p.trx_id || '—')}</span><div class="small muted">${h(p.sender_number || '')}</div>${A.shots(p)}`],
          ['Status', (p) => `${A.badge(p.status)}${p.review_status ? A.badge('needs_review', 'Needs review') : ''}<div class="small muted">${h(p.verified_via ? 'via ' + p.verified_via : '')} ${h(p.decision_reason || '')}</div>`], ['Receipt', (p) => `<span class="num">${h(p.receipt_no || '—')}</span>`],
          ['', (p) => p.status === 'pending_verification' ? `${A.can('payments.verify') ? `<button class="btn btn-sm btn-ok" type="button" data-pv="${p.id}" data-d="verified">Approve</button> ` : ''}${A.can('payments.reject') ? `<button class="btn btn-sm btn-danger" type="button" data-pv="${p.id}" data-d="rejected">Reject</button> ` : ''}<button class="btn btn-sm btn-glass" type="button" data-paydet="${p.id}">Details</button>` : `<button class="btn btn-sm btn-glass" type="button" data-paydet="${p.id}">Details</button>`, { cls: 'actions' }]], b.payments, { empty: '<p class="muted">No payments yet.</p>' })}</div>` : ''}
      </div><div class="stack">
        <div class="card"><h3>Internal note</h3><textarea class="input" id="note" ${A.can('bookings.edit') ? '' : 'disabled'} placeholder="Only staff can see this">${h(b.internal_note || '')}</textarea>${A.can('bookings.edit') ? `<button class="btn btn-sm btn-glass" type="button" id="saveNote" style="margin-top:8px">Save note</button>` : ''}</div>
        <div class="card"><h3>Reserved units</h3>${b.reservation && (b.reservation.units || []).length ? `<ul class="list">${b.reservation.units.map((u) => `<li>${svg('lock')} ${h(u.name_en)} ${u.quantity > 1 ? `× ${u.quantity}` : ''}</li>`).join('')}</ul>` : `<p class="small muted">${closed ? 'Released — the slot is free to book again.' : 'No units are held for this booking.'}</p>`}</div>
        <div class="card"><h3>History</h3>${(b.history || []).length ? `<ul class="list">${b.history.map((x) => `<li><span class="ico-circle">${svg('log')}</span><div><b>${h(A.label(String(x.action || '').replace('booking.', '')))}</b><div class="small muted">${h(x.actor_name || x.actor_type)} · ${A.dt(x.created_at)}</div>${x.reason ? `<div class="small">${h(x.reason)}</div>` : ''}</div></li>`).join('')}</ul>` : '<p class="small muted">No history yet.</p>'}</div>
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
      fields: [{ name: 'amount', label: 'Amount (৳)', type: 'money', value: m.overpaid || b.paid, required: true }, { name: 'method', label: 'Paid back by', type: 'select', options: A.meta.payment_methods.map((m2) => [m2.code, m2.name_en]) }, { name: 'reason', label: 'Reason', type: 'textarea', required: true, full: true, value: m.overpaid ? 'Paid over the total after the booking was moved' : '' }],
      submit: async (f) => { await api.post(`/api/admin/bookings/${id}/refunds`, f); toast('Refund saved'); A.reload(); } }));
    $('#resch')?.addEventListener('click', () => reschedule(b));
    $$('[data-vact]', v).forEach((bt) => bt.addEventListener('click', async () => { const r = await A.reason('Re-issue voucher QR', { text: 'The old QR code stops working.' }); if (r) A.act$(() => api.post(`/api/admin/vouchers/${id}/reissue`, { reason: r }), 'Voucher re-issued'); }));
  } });

  const deciding = new Set();
  async function decidePayment(pid, decision) {
    if (deciding.has(pid)) return false;
    let reason = null;
    if (decision === 'rejected') {
      reason = await A.reason('Reject payment', { cls: 'btn-danger', label: 'Reason (required, the customer sees it)', okLabel: 'Reject payment', text: 'The customer sees this reason. They may resubmit the same TrxID for this booking (up to 3 attempts in total).' });
      if (reason == null) return false;
      if (String(reason).trim().length < 3) { toast('Please give a reason for rejecting.', 'err'); return false; }
    } else if (!(await A.confirm('Approve payment?', 'Only approve after you have checked the money arrived (business phone / bank). Approval cannot be undone. Booking approval is a separate step.', 'Approve', 'btn-ok'))) return false;
    deciding.add(pid);
    try {
      const out = await api.post(`/api/admin/payments/${pid}/decide`, { decision, reason });
      toast(out.unchanged ? 'Already decided — nothing changed' : decision === 'verified' ? 'Payment approved' : 'Payment rejected');
      A.reload(); return true;
    } catch (err) { toast(err.message, 'err'); return false; } finally { deciding.delete(pid); }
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
      submit: async (f) => {
        const r = await api.post(`/api/admin/bookings/${b.id}/reschedule`, { ...f, start_minute: +f.start_minute, duration_minutes: +f.duration_minutes });
        const over = r.booking?.money?.overpaid || 0; // v8.26.2 moved to a cheaper time after paying more than the new total
        toast(over ? `Rescheduled — ${money(over)} paid over the new total: refund it to the customer` : 'Rescheduled', over ? 'warn' : undefined); A.reload();
      } });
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
      ${A.can('bookings.approve') ? `<label class="switch"><input type="checkbox" name="approve" checked><span class="track"></span>Approve immediately (issues the voucher)</label><span class="hint">Approval needs the advance: record at least the advance under "Record a payment now" (cash at the counter too), or switch this off to save the booking as pending.</span>` : ''}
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
        const q = await api.post('/api/admin/quote', { activity: act().code, date: $('#dt').value, start_minute: st.minute, duration_minutes: st.dur, quantity: +$('#qt').value || 1, unit_code: (!$('#unitF').hidden && $('#un').value) || null, customer_id: $('[name="customer_id"]').value || null, coupon_code: $('#cp').value || null });
        $('#quote').innerHTML = q.price_set ? `${q.segments.map((s) => `<div class="sum-row"><span>${A.label(s.label)} ${h(s.from)}–${h(s.to)}</span><span class="num">${money(s.amount)}</span></div>`).join('')}${(q.discount_lines || []).map((l) => `<div class="sum-row" style="color:var(--ok)"><span>${h(l.name)}</span><span>−${money(l.amount)}</span></div>`).join('')}${q.coupon_error ? `<p class="small" style="color:var(--bad)">${h(q.coupon_error)}</p>` : ''}<div class="sum-row total"><span>Total</span><b>${money(q.total)}</b></div><div class="sum-row"><span>Advance</span><span>${money(q.advance)}</span></div>` : '<p class="note warn">Price not set for this facility.</p>';
      } catch (e) { $('#quote').innerHTML = `<p class="note bad">${h(e.message)}</p>`; }
    }
    // v8.28 the start times stay true while this form is open: any booking, cancellation or block made elsewhere
    // (website, another staff member) updates the buttons within seconds; typing and the chosen time stay, and if the
    // chosen time was just taken it is cleared with a message (the server's conflict check still has the last word)
    NX7.onSlots(async () => {
      const a = act(), dt = $('#dt').value; if (!a || !$('#slotPick .slots')) return;
      let av; try { av = await api.get(`/api/admin/availability?activity=${a.code}&date=${dt}`); } catch { return; }
      if (act() !== a || $('#dt').value !== dt) return; // changed meanwhile
      st.av = av;
      for (const s of av.slots) {
        const b = $(`#slotPick .slot[data-m="${s.minute}"]`); if (!b) continue;
        const open = s.state === 'open';
        b.className = `slot ${open ? '' : s.state}${st.minute === s.minute && open ? ' sel' : ''}`; b.disabled = !open;
        b.querySelector('small').textContent = open ? (s.price != null ? money(s.price) : 'no price') : A.label(s.state);
      }
      if (st.minute != null && !av.slots.some((s) => s.minute === st.minute && s.state === 'open')) { st.minute = null; toast('That start time was just taken — pick another.', 'warn'); }
      quote();
    });
    ['#ac', '#dt'].forEach((s) => $(s).addEventListener('change', slots)); ['#qt', '#cp', '#un'].forEach((s) => $(s).addEventListener('change', quote)); // v8.26.2 the court's own rate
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
        <ul class="check-list list">${ck(b.checks.slot_held && b.checks.conflict_free, 'Slot still free')}${ck(b.checks.customer_ok, 'Customer active')}${ck(b.checks.advance_covered, `Advance verified (${money(b.approval ? b.approval.verified : b.paid)} / ${money(b.approval ? b.approval.required : b.advance)})`)}${ck(b.checks.in_future, 'In the future')}</ul>
        ${b.approval && !b.approval.ok ? `<p class="small" id="apw${b.id}" style="color:var(--bad)">${h(b.approval.reason)}</p>` : ''}
        ${A.can('bookings.approve') ? `<div class="row"><button class="btn btn-sm btn-primary" type="button" data-ap="${b.id}" ${b.checks.conflict_free && b.checks.in_future && b.checks.advance_covered ? '' : `disabled${b.approval && !b.approval.ok ? ` aria-describedby="apw${b.id}"` : ''}`}>${svg('check')} Approve</button><button class="btn btn-sm btn-danger" type="button" data-rj="${b.id}">Reject</button><a class="btn btn-sm btn-glass" href="#/bookings/${b.id}">Open</a></div>` : ''}</div>`).join('') || ''}
        ${d.series.map((s) => `<div class="card stack-sm"><div class="row between"><a href="#/recurring/${s.id}"><b class="num">${h(s.code)}</b></a>${A.badge('pending')}</div><div>${svg('repeat')} ${h(A.act(s.activity).name_en)} · ${h(A.label(s.pattern))} · ${s.occurrences} sessions</div><ul class="check-list list">${ck(s.paid >= s.advance, `Advance verified (${money(s.paid)} / ${money(s.advance)})`)}</ul><a class="btn btn-sm btn-glass" href="#/recurring/${s.id}">Review series</a></div>`).join('')}
        ${d.teams.map((x) => `<div class="card stack-sm"><div class="row between"><b>${h(x.name)}</b>${A.badge(x.payment_status)}</div><div class="small">${svg('trophy')} ${h(x.tournament)} · captain ${h(x.captain_name)}</div><a class="btn btn-sm btn-glass" href="#/tournaments/${x.tournament_id}">Review team</a></div>`).join('')}
        ${d.refunds.map((x) => `<div class="card stack-sm"><div class="row between"><b>Refund ${money(x.amount)}</b>${A.badge('requested')}</div><div class="small">${h(x.reference || 'Team refund')} · ${h(x.reason)}</div><a class="btn btn-sm btn-glass" href="#/refunds">Review refunds</a></div>`).join('')}</div>
      ${!d.items.length && !d.series.length && !d.teams.length && !d.refunds.length ? A.empty('check', 'All clear', 'Nothing is waiting for approval.') : ''}`;
    $$('[data-ap]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/bookings/${b.dataset.ap}/status`, { to: 'approved' }), 'Approved — voucher issued')));
    $$('[data-rj]', v).forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Reject booking', { cls: 'btn-danger' }); if (r) A.act$(() => api.post(`/api/admin/bookings/${b.dataset.rj}/status`, { to: 'rejected', reason: r }), 'Rejected'); }));
  } });

  function cxBadge(st) {
    return { requested: A.badge('pending', 'Cancellation requested'), refund_pending: A.badge('on_hold', 'Cancelled (Refund Pending)'), refunded: '<span class="badge b-ok cx-ok">✓ Refunded</span>', cancelled: A.badge('cancelled', 'Cancelled') }[st] || A.badge(st);
  }
  // v8.2 Cancellation management — two buttons per request: Confirm Cancellation (slot freed, Cancelled (Refund Pending),
  // slot-freed alert to every player) and Refund Completed (✓) (refund paid, customer told "Refund Completed").
  // Dates a customer cancelled together (recurring bulk) are one request: both buttons act on the whole batch.
  A.page('cancellations', { title: 'Cancellations', perm: 'bookings.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get('/api/admin/cancellations' + (st ? '?status=' + st : ''));
    const seen = new Set();
    const rows = d.cancellations.filter((c) => { if (!c.batch) return true; if (seen.has(c.batch)) return false; seen.add(c.batch); return true; });
    const count = (k) => new Set(d.cancellations.filter((c) => c.status === k).map((c) => c.batch || 'b' + c.id)).size; // one per request (bulk dates count once)
    v.innerHTML = A.head('Cancellations', 'Customer cancellations. Requests are answered within 1 hour: confirm the cancellation, then mark the refund completed once the money is returned.') +
      `<div class="tabs">${[['', 'All'], ['requested', `Requests${!st && count('requested') ? ` (${count('requested')})` : ''}`], ['refund_pending', 'Refund pending'], ['refunded', 'Refunded'], ['cancelled', 'Cancelled (no refund)']].map(([k, l]) => `<a href="#/cancellations${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${l}</a>`).join('')}</div>
      <p class="note">${svg('info')} Customer policy shown on every cancellation: “Cancellation requests are processed within 1 hour maximum. You will receive a notification once your refund is completed.”</p>
      <div class="card pad-sm">${A.table([
        ['Booking', (c) => `<a href="#/bookings/${c.booking_id}" class="num"><b>${h(c.reference)}</b></a>${c.batch_size > 1 ? `<div class="small"><span class="chip accent">${c.batch_size} dates together</span> <a class="num" href="#/recurring/${c.recurring_id}">${h(c.series_code || '')}</a></div>` : c.series_code ? `<div class="small muted num">${h(c.series_code)}</div>` : ''} ${A.sample(c.is_sample)}`],
        ['Slot', (c) => `${h(c.activity_name)}<div class="small muted num">${h(c.when)}</div>`],
        ['Customer', (c) => `${h(c.customer_name || '')}<div class="small muted num">${h(c.customer_mobile || '')}</div>`],
        ['Notice', (c) => `<span class="num">${c.hours_before} h</span>${c.refund_eligible ? '' : `<div>${A.badge('rejected', 'No refund (<72 h)')}</div>`}`],
        ['Refund', (c) => (c.owed ? `<b class="num">${money(c.batch_size > 1 ? d.cancellations.filter((x) => x.batch === c.batch).reduce((a, x) => a + (x.owed || 0), 0) : c.owed)}</b>${c.refund_method ? `<div class="small muted">${h(c.refund_method)}</div>` : ''}` : '<span class="muted">—</span>')],
        ['Status', (c) => `${cxBadge(c.status)}${c.confirmed_at ? `<div class="small muted">Confirmed ${A.dt(c.confirmed_at)}${c.confirmed_by_name ? ' · ' + h(c.confirmed_by_name) : ''}</div>` : `<div class="small muted">Asked ${A.dt(c.created_at)}</div>`}${c.refunded_at ? `<div class="small muted">Refunded ${A.dt(c.refunded_at)}${c.refunded_by_name ? ' · ' + h(c.refunded_by_name) : ''}</div>` : ''}${c.reason ? `<div class="small cx-why">“${h(c.reason)}”</div>` : ''}`],
        ['', (c) => `<div class="cx-btns">${c.status === 'requested' && d.can_confirm ? `<button class="btn btn-sm btn-danger" type="button" data-cx="confirm" data-id="${c.id}" data-n="${c.batch_size}">${svg('ban')} Confirm Cancellation${c.batch_size > 1 ? ` (${c.batch_size})` : ''}</button>` : ''}
          ${['requested', 'refund_pending'].includes(c.status) && d.can_refund ? `<button class="btn btn-sm btn-ok" type="button" data-cx="refunded" data-id="${c.id}" data-n="${c.batch_size}" ${c.status === 'refund_pending' ? '' : 'disabled title="Confirm the cancellation first"'}>${svg('check')} Refund Completed (✓)</button>` : ''}
          ${c.status === 'refunded' ? `<span class="cx-done">${svg('check')} Refunded</span>` : ''}</div>`, { cls: 'actions' }],
      ], rows, { empty: A.empty('ban', st === 'requested' ? 'No open requests' : 'No cancellations') })}</div>`;
    $$('[data-cx]', v).forEach((b) => b.addEventListener('click', async () => {
      const n = +b.dataset.n, confirm = b.dataset.cx === 'confirm';
      const ok = await A.confirm(confirm ? `Confirm cancellation${n > 1 ? ` of ${n} dates` : ''}?` : `Refund completed${n > 1 ? ` for ${n} dates` : ''}?`,
        confirm ? 'The slot is freed now, the status becomes Cancelled (Refund Pending), and every player gets a “slot available” alert once.' : 'Only press this after the money has been returned. The customer is told “Refund Completed”.', confirm ? 'Confirm Cancellation' : 'Refund Completed');
      if (!ok) return;
      b.disabled = true;
      await A.act$(() => api.post(`/api/admin/cancellations/${b.dataset.id}/${b.dataset.cx}`, {}), confirm ? 'Cancellation confirmed — slot freed' : 'Refund completed — customer notified');
    }));
  } });

  // =============================================================== C. Facility Management
  // Facility status: Available (bookable) · On hold (shown as closed, with a reason) · Coming soon (shown, not bookable).
  const FAC_STATUS = [['available', 'Available'], ['on_hold', 'On hold'], ['coming_soon', 'Coming soon']];
  const facStatus = (a) => a.status || (a.active ? 'available' : 'on_hold');
  const facBadge = (a) => A.badge(facStatus(a) === 'available' ? 'open' : facStatus(a), FAC_STATUS.find((x) => x[0] === facStatus(a))[1]);
  async function setFacStatus(a, st) {
    if (st === facStatus(a)) return;
    if (st === 'on_hold') {
      const r = await A.reason('Put ' + a.name_en + ' on hold', { text: 'Customers see this reason. Existing bookings are not cancelled automatically.', cls: 'btn-danger' });
      if (r == null) return A.reload();
      return A.act$(() => api.patch('/api/admin/activities/' + a.code, { status: st, closed_reason: r || 'Temporarily closed' }), 'On hold');
    }
    A.act$(() => api.patch('/api/admin/activities/' + a.code, { status: st }), st === 'available' ? 'Open for booking' : 'Marked coming soon');
  }
  A.page('facilities', { title: 'Facilities', perm: 'facilities.view', async render(v) {
    const d = await api.get('/api/admin/facilities');
    const can = A.can('facilities.edit');
    v.innerHTML = A.head('Facility management', '<span data-status-text>Set each facility Available, On hold or Coming soon.</span> Add new facilities any time.', can ? `<button class="btn btn-primary" type="button" id="addFac">${svg('plus')} Add facility</button>` : '') + `<div class="grid g3">${d.activities.map((a) => `<div class="card fac-card card-hover"><a class="media wide" href="#/facilities/${a.code}" aria-label="${h(a.name_en)}">${NX7.picture('activity-' + a.code, { fallback: a.code })}<div class="fac-badges">${facBadge(a)}</div><span class="fac-icon">${actIcon(a.code)}</span></a>
      <div class="body"><h3><a href="#/facilities/${a.code}">${h(a.name_en)}</a></h3><p class="small muted" style="margin:0">${NX7.fmtMinute(a.open_minute)} – ${NX7.fmtMinute(a.close_minute)} · ${a.units.length} unit(s) · ${a.rates.price_set ? 'from ' + money(a.rates.from) : 'price not set'}</p>
      <div class="row" style="margin-top:10px;gap:8px;flex-wrap:wrap">${can ? `<label class="sr-only" for="st-${a.code}">Status of ${h(a.name_en)}</label><select class="input fac-status" id="st-${a.code}" data-status="${a.code}">${FAC_STATUS.map(([k, l]) => `<option value="${k}" ${k === facStatus(a) ? 'selected' : ''}>${l}</option>`).join('')}</select>` : ''}
      ${A.can('pricing.edit') ? `<button class="btn btn-sm" type="button" data-rates="${a.code}">${svg('edit')} Rates & capacity</button>` : ''}
      ${can ? `<button class="btn btn-sm" type="button" data-fmv="up" data-code="${a.code}" aria-label="Move ${h(a.name_en)} up">↑</button><button class="btn btn-sm" type="button" data-fmv="down" data-code="${a.code}" aria-label="Move ${h(a.name_en)} down">↓</button><button class="btn btn-sm ${a.show_home ? 'btn-primary' : 'btn-glass'}" type="button" data-home="${a.code}" aria-pressed="${a.show_home}">${a.show_home ? 'On home page' : 'Not on home'}</button><button class="btn btn-sm btn-glass" type="button" data-cover="${a.code}">${svg('image')} Cover photo</button>` : ''}</div></div></div>`).join('')}</div>`;
    $$('[data-status]', v).forEach((s) => s.addEventListener('change', () => setFacStatus(d.activities.find((x) => x.code === s.dataset.status), s.value)));
    // v8.19 order, home toggle and cover photo (JPG / PNG / WEBP; compressed to WebP on the server)
    $$('[data-fmv]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/activities/${b.dataset.code}/move`, { dir: b.dataset.fmv }), 'Order saved')));
    $$('[data-home]', v).forEach((b) => b.addEventListener('click', () => { const a = d.activities.find((x) => x.code === b.dataset.home); A.act$(() => api.patch('/api/admin/activities/' + a.code, { show_home: !a.show_home }), a.show_home ? 'Hidden from the home page' : 'Shown on the home page'); }));
    $$('[data-cover]', v).forEach((b) => b.addEventListener('click', () => { const inp = document.createElement('input'); inp.type = 'file'; inp.accept = 'image/jpeg,image/png,image/webp'; inp.addEventListener('change', async () => { const f = inp.files[0]; if (!f) return; b.disabled = true; try { await api.upload(`/api/admin/activities/${b.dataset.cover}/cover`, f); toast('Cover photo saved'); A.reload(); } catch (e) { toast(e.message, 'err'); b.disabled = false; } }); inp.click(); }));
    $('#addFac')?.addEventListener('click', () => A.form({ title: 'Add a new facility',
      intro: '<p class="small muted">It starts as <b>Coming soon</b>: customers see it but cannot book yet. Add its photo (Media) and price (Rates), then set it to Available.</p>',
      fields: [{ name: 'name_en', label: 'Name (English)', required: true, hint: 'e.g. Table Tennis' }, { name: 'name_bn', label: 'Name (Bangla)' },
        { name: 'unit_mode', label: 'How is it booked?', type: 'select', options: [['one_unit', 'Separate courts / tables / boards (one booking each)'], ['capacity', 'One shared space with a number of people']], value: 'one_unit' },
        { name: 'units', label: 'Number of courts / tables', type: 'number', value: 1, hint: 'For separate courts. 1–20.' }, { name: 'unit_label', label: 'Name for each one', value: 'Court', hint: 'e.g. Court, Table, Board, Lane' },
        { name: 'capacity', label: 'People at a time', type: 'number', value: '', hint: 'For a shared space only.' },
        { name: 'icon', label: 'Icon', type: 'select', options: [['badminton', 'Racket'], ['football', 'Football'], ['cricket', 'Cricket'], ['minibar', 'Small goals'], ['pool', 'Pool / board'], ['swim', 'Swimming']] },
        { name: 'description_en', label: 'Short description (English)', type: 'textarea', full: true }],
      submit: async (f) => { const r = await api.post('/api/admin/activities', f); toast('Facility added — coming soon'); A.go('#/facilities/' + r.code); } }));
    // Quick rates (from the AI Studio admin): normal, peak window, weekend (Fri & Sat), capacity, open/closed — one form.
    $$('[data-rates]', v).forEach((b) => b.addEventListener('click', async (e) => {
      e.preventDefault(); e.stopPropagation();
      const r = await api.get(`/api/admin/facilities/${b.dataset.rates}/quick-rates`);
      A.form({ title: `${r.name} · rates & capacity`, intro: '<p class="small muted">Hours count from midnight of the business day (19 = 7 PM, 24 = midnight, 26 = 2 AM). Peak applies every day; weekend applies to non-peak hours on Friday and Saturday. Saved as pricing rules — the Pricing tab shows them in detail.</p>',
        fields: [{ name: 'normal', label: 'Normal rate (৳/hr)', type: 'money', value: r.normal ?? '', required: true }, { name: 'weekend', label: 'Weekend rate (৳/hr, Fri & Sat)', type: 'money', value: r.weekend ?? '' },
          { name: 'peak', label: 'Peak rate (৳/hr)', type: 'money', value: r.peak ?? '' }, { name: 'peak_start', label: 'Peak from (hour 6–26)', type: 'number', value: r.peak_start }, { name: 'peak_end', label: 'Peak until (hour 7–27)', type: 'number', value: r.peak_end },
          ...(r.capacity_editable ? [{ name: 'capacity', label: 'Capacity (people per session)', type: 'number', value: r.capacity }] : []), { name: 'active', label: 'Open for booking', type: 'checkbox', value: r.active }],
        submit: async (f) => { await api.post(`/api/admin/facilities/${r.code}/quick-rates`, f); toast('Rates saved'); A.reload(); } });
    }));
  } });
  A.page('facilities/:id', { title: 'Facility', perm: 'facilities.view', async render(v, [code]) {
    const d = await api.get('/api/admin/facilities');
    const a = d.activities.find((x) => x.code === code);
    if (!a) { v.innerHTML = A.empty('search', 'Facility not found'); return; }
    const can = A.can('facilities.edit');
    const fields = [{ name: 'name_en', label: 'Name (English)', value: a.name_en }, { name: 'name_bn', label: 'Name (Bangla)', value: a.name_bn },
      { name: 'open_minute', label: 'Opening time', type: 'minute', from: 0, to: 1440, step: 30, value: a.open_minute }, { name: 'close_minute', label: 'Closing time', type: 'minute', from: 60, to: 1800, step: 30, value: a.close_minute, hint: 'After midnight counts as the same business day (e.g. 3:00 AM next day).' },
      { name: 'min_minutes', label: 'Minimum booking', type: 'select', options: [[30, '30 min'], [60, '1 h'], [90, '1.5 h'], [120, '2 h']], value: a.min_minutes }, { name: 'max_minutes', label: 'Maximum booking', type: 'select', options: [[60, '1 h'], [120, '2 h'], [180, '3 h'], [240, '4 h'], [360, '6 h']], value: a.max_minutes },
      { name: 'show_home', label: 'Show on the home page', type: 'checkbox', value: a.show_home !== false }, { name: 'advance_amount', label: 'Advance for this sport ৳ (empty = general rule)', type: 'number', value: a.advance_amount ?? '' }, { name: 'players_min', label: 'Min players (optional)', type: 'number', value: a.players_min ?? '' }, { name: 'players_max', label: 'Max players (optional)', type: 'number', value: a.players_max ?? '' },
      ...(a.unit_mode === 'capacity' ? [{ name: 'booking_mode', label: 'Group / individual', type: 'select', options: [['both', 'Group or individual'], ['individual', 'Individual only'], ['group', 'Group only']], value: a.booking_mode }] : []),
      { name: 'description_en', label: 'Description (English)', type: 'textarea', full: true, value: a.description_en }, { name: 'description_bn', label: 'Description (Bangla)', type: 'textarea', full: true, value: a.description_bn },
      { name: 'features_en', label: 'Features (English, separate with ·)', full: true, value: a.features_en }, { name: 'features_bn', label: 'Features (Bangla)', full: true, value: a.features_bn },
      { name: 'rules_en', label: 'Booking rules (English)', type: 'textarea', full: true, value: a.rules_en }, { name: 'rules_bn', label: 'Booking rules (Bangla)', type: 'textarea', full: true, value: a.rules_bn }];
    v.innerHTML = A.head(a.name_en, `${A.label(a.unit_mode)} · units: ${a.units.map((u) => u.name_en).join(', ')}`, `<a class="btn btn-glass" href="#/pricing?activity=${a.code}">${svg('cash')} Pricing</a><a class="btn btn-glass" href="/facility.html?code=${a.code}" target="_blank">${svg('eye')} View page</a>`) +
      `<div class="split"><form class="card stack" id="ff" novalidate>${A.fields(fields)}${can ? '<button class="btn btn-primary" type="submit">Save facility</button>' : ''}<p class="form-err" hidden></p></form>
      <div class="stack"><div class="card stack"><h3>Status</h3><p class="muted">${facStatus(a) === 'available' ? 'Available — open for booking.' : facStatus(a) === 'coming_soon' ? 'Coming soon — shown to customers, not bookable yet.' : `On hold: ${h(a.closed_reason || '')}`}</p>
        ${can ? `<div class="row" style="gap:8px;flex-wrap:wrap" role="group" aria-label="Facility status">${FAC_STATUS.map(([k, l]) => `<button class="btn btn-sm ${k === facStatus(a) ? 'btn-primary' : 'btn-glass'}" type="button" data-st="${k}" aria-pressed="${k === facStatus(a)}">${l}</button>`).join('')}</div>` : facBadge(a)}</div>
      <div class="card"><h3>Units</h3><ul class="list">${a.units.map((u) => `<li>${actIcon(a.code)} <b style="flex:1">${h(u.name_en)}</b>${a.unit_mode === 'capacity' ? `<span class="chip">capacity ${u.capacity}</span>` : ''}</li>`).join('')}</ul><a href="#/resources">Manage resources</a></div>
      <div class="card"><h3>Photos</h3><p class="muted small">Card photo and gallery are managed in <a href="#/media">Media</a>.</p><div class="media wide">${NX7.picture('activity-' + a.code, { fallback: a.code })}</div></div></div></div>`;
    if (can) NX7.bindForm($('#ff'), async () => { const f = A.read($('#ff'), fields); await api.patch('/api/admin/activities/' + code, f); toast('Facility saved'); A.reload(); });
    else $$('#ff input, #ff select, #ff textarea').forEach((x) => (x.disabled = true));
    $$('[data-st]', v).forEach((b) => b.addEventListener('click', () => setFacStatus(a, b.dataset.st)));
  } });
  A.page('resources', { title: 'Resources', perm: 'facilities.view', async render(v) {
    const d = await api.get('/api/admin/facilities');
    v.innerHTML = A.head('Resource management', 'Bookable units. Football and Cricket take both turf halves; Mini Bar 01/02 are the halves; one reservation system checks them all.') + `<div class="card">${A.table([['Code', (r) => `<code class="k">${h(r.code)}</code>`], ['Name', (r) => `<b>${h(r.name_en)}</b><div class="small muted">${h(r.name_bn)}</div>`], ['Kind', (r) => A.label(r.kind)], ['Capacity', (r) => r.capacity], ['Bookable', (r) => (r.bookable ? 'Yes' : 'Group (both halves)')], ['Status', (r) => A.badge(r.active ? 'active' : 'disabled')],
      ['', (r) => A.can('facilities.edit') && r.bookable ? `<button class="btn btn-sm btn-glass" type="button" data-e="${r.code}">Edit</button>` : '', { cls: 'actions' }]], d.resources)}</div>`;
    $$('[data-e]', v).forEach((b) => b.addEventListener('click', () => { const r = d.resources.find((x) => x.code === b.dataset.e); A.form({ title: 'Edit ' + r.name_en, fields: [{ name: 'name_en', label: 'Name (English)', value: r.name_en }, { name: 'name_bn', label: 'Name (Bangla)', value: r.name_bn }, { name: 'capacity', label: r.kind === 'swimming_pool' ? 'Max swimmers per hour (default 20; existing bookings are kept)' : 'Capacity (exclusive = 1)', type: 'number', value: r.capacity }, { name: 'active', label: 'Active', type: 'checkbox', value: !!r.active }], submit: async (f) => { await api.patch('/api/admin/resources/' + r.code, f); toast('Saved'); A.reload(); } }); }));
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
    const tierOn = d.tiers.find((x) => x.code === q.get('tier'));
    const tierBar = tierOn ? `<div class="row" style="margin-bottom:12px"><span class="chip on">${svg('crown')} ${h(tierOn.name_en)} only</span><a class="btn btn-sm" href="#/customers">Show all tiers</a></div>` : '';
    const pool = d.customers.reduce((a, c) => a + Math.max(0, c.points || 0), 0);
    const loyaltyKpis = `<div class="grid g-kpi cust-kpis" style="margin-bottom:16px">${A.kpi('users', d.customers.length, 'Registered customers')}${A.kpi('gift', pool, 'Active points pool', { sub: '1 pt = ৳1' })}${d.tiers.slice().reverse().map((x) => A.kpi('crown', d.tier_counts[x.code] || 0, `${x.name_en} (${x.min}+ pts)`, { href: `#/customers?tier=${x.code}` })).join('')}</div>`;
    v.innerHTML = A.head('All customers', `${d.customers.length} shown`, `${A.csv('customers')}${A.can('reports.export') ? `<a class="btn btn-sm" href="/api/admin/reports/loyalty?format=csv">${svg('download')} Loyalty CSV</a>` : ''}`) + loyaltyKpis + tierBar + `<form class="toolbar cust-flt" id="flt"><input class="input" type="search" name="q" value="${h(q.get('q') || '')}" placeholder="Name, mobile, email, customer ID" aria-label="Search"><select class="input" name="status" aria-label="Status"><option value="">Any status</option><option value="active" ${q.get('status') === 'active' ? 'selected' : ''}>Active</option><option value="blocked" ${q.get('status') === 'blocked' ? 'selected' : ''}>Blocked</option></select><button class="btn btn-glass" type="submit">${svg('search')} Search</button></form>
      <div class="card pad-sm">${A.table([['Customer', (c) => `<div class="cust-hd"><span class="cust-l1"><a href="#/customers/${c.id}"><b>${h(c.full_name)}</b></a><span class="tier-chip ${h(c.tier)}">${svg('crown')} ${h(c.tier_name)}</span></span><span class="cust-l2 small muted num">${h(c.customer_code)} ${A.sample(c.is_sample)}</span></div>`], ['Mobile', (c) => `${h(c.mobile)} ${c.mobile_verified_at ? A.badge('verified', 'Verified') : ''}`], ['Account', (c) => (c.has_login ? 'Online account' : 'Walk-in record')], ['Bookings', (c) => c.bookings], ['Spent', (c) => money(c.spent)], ['Due', (c) => money(c.due)], ['Points', (c) => c.points], ['Status', (c) => A.badge(c.status)], ['', (c) => `<a class="btn btn-sm btn-glass" href="#/customers/${c.id}">Open</a>`, { cls: 'actions' }]], d.customers, { empty: A.empty('users', 'No customers found') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/customers?' + new URLSearchParams(new FormData(e.target))); });
    // Points (AI Studio admin): award or redeem with a reason, straight from the list.
    if (A.can('loyalty.manage')) {
      $$('#view table tbody tr', v).forEach((tr, i) => {
        const c = d.customers[i]; if (!c) return;
        const td = tr.querySelector('td:last-child'); if (!td) return;
        td.insertAdjacentHTML('beforeend', ` <button class="btn btn-sm" type="button" data-pts="${c.id}" title="Award or redeem points">${svg('gift')} Points</button>`);
      });
      $$('[data-pts]', v).forEach((b) => b.addEventListener('click', () => {
        const c = d.customers.find((x) => x.id === +b.dataset.pts);
        A.form({ title: `Loyalty points · ${c.full_name}`, intro: `<p class="small muted">Balance ${num(c.points || 0)} pts (${h(c.tier_name)}). Use a negative number to redeem or correct. Every change is logged.</p>`,
          fields: [{ name: 'points', label: 'Points (+ award / − redeem)', type: 'number', required: true }, { name: 'note', label: 'Reason', required: true, full: true }],
          submit: async (f) => { await api.post(`/api/admin/customers/${c.id}/points`, f); toast('Points updated'); A.reload(); } });
      }));
    }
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

  // =============================================================== E. Payments — v8.3 verification dashboard
  // KPIs, search / filters / sort / pagination (pending highlighted, cards on phones), a details panel with a zoom /
  // fullscreen screenshot viewer (or "Screenshot Expired – Automatically Deleted"), duplicate TrxID / screenshot warnings,
  // the resubmission chain and the full history. Approve / Reject ask for confirmation; Reject needs a reason.
  const PSTAT = [['all', 'All'], ['pending', 'Pending'], ['needs_review', 'Needs review'], ['approved', 'Approved'], ['rejected', 'Rejected'], ['expired', 'Expired screenshots']];
  const shotTag = (p) => (p.screenshot === 'expired' ? `<span class="pv-shot exp">${svg('clock')} Expired</span>` : p.screenshot === 'stored' ? `<span class="pv-shot ok">${svg('image')} Screenshot</span>` : p.legacy_screenshots ? `<span class="pv-shot ok">${svg('image')} ${p.legacy_screenshots} (v8.2)</span>` : '<span class="pv-shot none">No screenshot</span>');
  // v8.4 in-app screenshot agent: green badge when the TrxID read from the screenshot equals the TrxID entered (staff still verify)
  const agentTag = (p) => (p.agent_verified ? `<span class="badge agent-ok" title="Read from the screenshot: ${h(p.agent_extracted_trx_id || '')}">✓ Agent Verified: Screenshot TrxID Matched</span>` : '');
  const flags = (p) => `${agentTag(p) ? ' ' + agentTag(p) : ''}${p.previous_payment_id ? ` ${A.badge('pending', 'Resubmission')}` : ''}${p.trx_other_uses ? ` ${A.badge('failed', 'TrxID used before')}` : ''}${p.duplicate_screenshot_of ? ` ${A.badge('failed', 'Same screenshot')}` : ''}`;
  function paymentTable(list) {
    return A.table([['Payment', (p) => `<b class="num">${h(p.receipt_no || '#' + p.id)}</b><div class="small muted">${A.dt(p.submitted_at)}</div>`],
      ['For', (p) => `${p.booking_id ? `<a href="#/bookings/${p.booking_id}" class="num">${h(p.reference)}</a>` : p.recurring_id ? `<a href="#/recurring/${p.recurring_id}" class="num">${h(p.reference)}</a>` : h(p.reference)}<div class="small muted">${h(A.label(p.payable))} · ${h(p.customer_name || '')}</div>`],
      ['Method', (p) => `${h(p.method)}<div class="small muted">${h(p.source)}</div>`], ['Amount', (p) => `<b class="num">${money(p.amount)}</b>`],
      ['TrxID / contact', (p) => `<span class="num">${h(p.raw_trx_id || p.trx_id || '—')}</span><div class="small muted num">${h(p.contact_number || p.sender_number || '')}</div><div class="small">${shotTag(p)}</div>${p.sms_match ? `<div class="small">SMS: ${A.badge(p.sms_match.status)}</div>` : ''}`],
      ['Status', (p) => `${A.badge(p.status)}${p.review_status ? ' ' + A.badge('needs_review', 'Needs review') : ''}${flags(p)}<div class="small muted">${h(p.review_reason || p.decision_reason || '')}</div>`],
      ['', (p) => `<button class="btn btn-sm ${p.status === 'pending_verification' ? 'btn-primary' : 'btn-glass'}" type="button" data-paydet="${p.id}">${svg('eye')} ${p.status === 'pending_verification' && (A.can('payments.verify') || A.can('payments.reject')) ? 'Review' : 'Details'}</button>`, { cls: 'actions' }]],
    list, { empty: A.empty('wallet', 'No payments here'), rowAttr: (p) => `class="${p.status === 'pending_verification' ? 'pv-pending' : ''}"` });
  }
  async function paymentsPage(v, status, q, title, sub) {
    const want = new URLSearchParams();
    for (const k of ['q', 'method', 'payable', 'flag', 'from', 'to', 'sort', 'dir', 'page', 'size']) if (q.get(k)) want.set(k, q.get(k));
    want.set('status', status);
    const [d, st] = await Promise.all([api.get('/api/admin/payments?' + want), api.get('/api/admin/payments/stats')]);
    const k = st.stats;
    const link = (patch) => { const u = new URLSearchParams(want); for (const [a, b] of Object.entries(patch)) (b == null || b === '' ? u.delete(a) : u.set(a, b)); return '#/payments?' + u; };
    const sortVal = `${q.get('sort') || ''}:${q.get('dir') || ''}`;
    v.innerHTML = A.head(title, sub, A.csv('payments')) +
      `<div class="grid g-kpi pv-kpis">${A.kpi('list', k.total, 'Total submissions', { href: '#/payments?status=all' })}${A.kpi('clock', k.pending, 'Pending', { href: '#/payments?status=pending', sub: k.needs_review ? `${k.needs_review} need review` : '' })}${A.kpi('check', k.approved, 'Approved', { href: '#/payments?status=approved' })}${A.kpi('ban', k.rejected, 'Rejected', { href: '#/payments?status=rejected' })}${A.kpi('image', k.expired_screenshots, 'Expired screenshots', { href: '#/payments?status=expired' })}${A.kpi('cash', k.total_amount, 'Total amount', { isMoney: true, sub: `৳${num(k.approved_amount)} approved` })}</div>
      <div class="tabs" style="margin-top:16px">${PSTAT.map(([key, l]) => `<a href="${link({ status: key, page: null })}" class="${key === status ? 'on' : ''}" ${key === status ? 'aria-current="page"' : ''}>${h(l)}${key === 'needs_review' && d.needs_review ? ` (${d.needs_review})` : ''}</a>`).join('')}</div>
      <form class="toolbar pv-filters" id="flt" role="search"><input class="input" name="q" type="search" placeholder="TrxID, contact, receipt, booking, name" value="${h(q.get('q') || '')}" aria-label="Search payments">
        <select class="input" name="method" aria-label="Method"><option value="">Any method</option>${A.meta.payment_methods.map((m) => `<option value="${m.code}" ${q.get('method') === m.code ? 'selected' : ''}>${h(m.name_en)}</option>`).join('')}</select>
        <select class="input" name="payable" aria-label="For"><option value="">Any type</option>${['booking', 'recurring', 'tournament'].map((x) => `<option value="${x}" ${q.get('payable') === x ? 'selected' : ''}>${h(A.label(x))}</option>`).join('')}</select>
        <select class="input" name="flag" aria-label="Flags"><option value="">No flag filter</option><option value="duplicate" ${q.get('flag') === 'duplicate' ? 'selected' : ''}>Duplicate TrxID / screenshot</option><option value="resubmission" ${q.get('flag') === 'resubmission' ? 'selected' : ''}>Resubmissions</option></select>
        <label class="pv-date"><span class="small muted">From</span><input class="input" type="date" name="from" value="${h(q.get('from') || '')}"></label><label class="pv-date"><span class="small muted">To</span><input class="input" type="date" name="to" value="${h(q.get('to') || '')}"></label>
        <select class="input" name="sortdir" aria-label="Sort">${[[':', 'Pending first'], ['submitted_at:desc', 'Newest'], ['submitted_at:asc', 'Oldest'], ['amount:desc', 'Amount: high to low'], ['amount:asc', 'Amount: low to high'], ['status:asc', 'Status']].map(([val, l]) => `<option value="${val}" ${sortVal === val ? 'selected' : ''}>${h(l)}</option>`).join('')}</select>
        <button class="btn btn-glass" type="submit">${svg('search')} Apply</button>${[...want.keys()].some((x) => !['status', 'page'].includes(x)) ? `<a class="btn btn-ghost" href="#/payments?status=${status}">Clear</a>` : ''}</form>
      <p class="note" style="margin:12px 0">${svg('shield')} A TrxID or screenshot alone never verifies a payment. Check the money arrived on the business phone or bank (or let the SMS auto-match do it) before approving.</p>
      <div class="card pad-sm">${paymentTable(d.payments)}
        <nav class="pager" aria-label="Pages"><span class="small muted">${num(d.total)} payment${d.total === 1 ? '' : 's'} · ৳${num(d.total_amount)} · page ${d.page} of ${d.pages}</span>
          <span class="row">${d.page > 1 ? `<a class="btn btn-sm btn-glass" href="${link({ page: d.page - 1 })}">${svg('back')} Previous</a>` : ''}${d.has_more ? `<a class="btn btn-sm btn-glass" href="${link({ page: d.page + 1 })}">Next ${svg('chev')}</a>` : ''}</span></nav></div>`;
    $('#flt').addEventListener('submit', (e) => {
      e.preventDefault();
      const f = new FormData(e.target), u = new URLSearchParams({ status });
      for (const [a, b] of f) if (b && a !== 'sortdir') u.set(a, b);
      const [so, di] = String(f.get('sortdir') || ':').split(':'); if (so) { u.set('sort', so); u.set('dir', di); }
      A.go('#/payments?' + u);
    });
    if (q.get('open')) openPayment(+q.get('open'));
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-paydet]'); if (b) { e.preventDefault(); openPayment(+b.dataset.paydet); } });

  async function openPayment(id) {
    let d;
    try { d = await api.get('/api/admin/payments/' + id); } catch (err) { toast(err.message, 'err'); return; }
    const p = d.payment, pend = p.status === 'pending_verification';
    const viewer = p.screenshot === 'stored'
      ? `<div class="pv-viewer" id="pvView" tabindex="0" aria-label="Payment screenshot, use + and − to zoom"><div class="pv-stage"><img id="pvImg" src="/api/admin/payments/${p.id}/screenshot" alt="Payment screenshot for ${h(p.reference)}" width="${p.screenshot_width || ''}" height="${p.screenshot_height || ''}" decoding="async"></div>
          <div class="pv-tools"><button class="icon-btn" type="button" data-z="-1" aria-label="Zoom out">−</button><span class="num small" id="pvZ">100%</span><button class="icon-btn" type="button" data-z="1" aria-label="Zoom in">+</button><button class="icon-btn" type="button" data-z="0" aria-label="Fit">${svg('refresh')}</button><button class="icon-btn" type="button" id="pvFs" aria-label="Full screen">${svg('expand')}</button></div></div>
          <p class="small muted">${p.screenshot_mime ? h(p.screenshot_mime) : ''} · ${num(Math.round((p.screenshot_bytes || 0) / 1024))} KB stored (was ${num(Math.round((p.original_bytes || 0) / 1024))} KB) · deleted automatically ${A.dt(p.screenshot_expires_at)}</p>`
      : p.screenshot === 'expired' ? `<div class="pv-expired" role="status">${svg('clock')}<b>Screenshot Expired – Automatically Deleted</b><span class="small muted">Deleted ${A.dt(p.screenshot_deleted_at)}, 30 days after submission. The payment record and TrxID are kept.</span></div>`
        : d.legacy_screenshots.length ? `<div class="shots">${d.legacy_screenshots.map((x) => `<img src="/api/admin/payments/${p.id}/screenshots/${x.id}" alt="Payment screenshot ${x.id}" width="${x.width}" height="${x.height}" loading="lazy">`).join('')}</div>`
          : `<div class="pv-expired">${svg('image')}<b>No screenshot</b><span class="small muted">${p.source === 'staff' ? 'Recorded by staff.' : 'Submitted before screenshots were required.'}</span></div>`;
    const warn = [];
    if (d.attempts.length > 1) warn.push(`<li>${svg('warn')} This TrxID was used ${d.attempts.length} times: ${d.attempts.filter((x) => x.id !== p.id).map((x) => `<button class="linkish num" type="button" data-paydet="${x.id}">#${x.id}</button> ${A.badge(x.status)}`).join(', ')}</li>`);
    if (d.same_screenshot.length) warn.push(`<li>${svg('warn')} The same screenshot was submitted with ${d.same_screenshot.map((x) => `<button class="linkish num" type="button" data-paydet="${x.id}">#${x.id}</button> (${h(x.reference)}, ${A.badge(x.status)})`).join(', ')}. Review carefully — this is a flag, not an automatic rejection.</li>`);
    if (p.review_reason) warn.push(`<li>${svg('info')} ${h(p.review_reason)}</li>`);
    const body = `<div class="pv-detail"><div class="pv-left">${viewer}</div><div class="pv-right stack">
      <div class="row">${A.badge(p.status)}${agentTag(p) ? ' ' + agentTag(p) : ''}${p.previous_payment_id ? ` <button class="badge pending" type="button" data-paydet="${p.previous_payment_id}">Resubmission of #${p.previous_payment_id}</button>` : ''}${p.trx_other_uses ? ' ' + A.badge('failed', 'Duplicate TrxID') : ''}${p.duplicate_screenshot_of ? ' ' + A.badge('failed', 'Duplicate screenshot') : ''}</div>
      ${warn.length ? `<ul class="pv-warn" role="alert">${warn.join('')}</ul>` : ''}
      <dl class="kv"><dt>Amount</dt><dd><b class="num">${money(p.amount)}</b> via ${h(p.method)}</dd><dt>TrxID</dt><dd class="num">${h(p.raw_trx_id || p.trx_id || '—')}${p.normalized_trx_id && p.raw_trx_id !== p.normalized_trx_id ? `<div class="small muted">normalised ${h(p.normalized_trx_id)}</div>` : ''}${p.agent_verified ? `<div class="small muted">Agent read ${h(p.agent_extracted_trx_id || '')} · ${A.dt(p.agent_verified_at)}</div>` : ''}</dd>
        <dt>Contact</dt><dd class="num">${h(p.contact_number || p.sender_number || '—')}</dd><dt>For</dt><dd>${p.booking_id ? `<a href="#/bookings/${p.booking_id}">${h(p.reference)}</a>` : p.recurring_id ? `<a href="#/recurring/${p.recurring_id}">${h(p.reference)}</a>` : h(p.reference)} · ${h(p.customer_name || '')}<div class="small muted">${money(p.paid_amount)} paid of ${money(p.total_amount)} · ${h(A.label(p.booking_status))}</div></dd>
        <dt>Submitted</dt><dd>${A.dt(p.submitted_at)} · ${h(p.source)}</dd>${p.decided_at ? `<dt>Decided</dt><dd>${A.dt(p.decided_at)} by ${h(p.decided_by_name || '—')}${p.decision_reason ? `<div class="small">${h(p.decision_reason)}</div>` : ''}</dd>` : ''}${p.receipt_no ? `<dt>Receipt</dt><dd class="num">${h(p.receipt_no)}</dd>` : ''}${p.hash ? `<dt>Image hash</dt><dd class="num small">${h(p.hash)}…</dd>` : ''}</dl>
      ${d.attempts.length > 1 ? `<div><h3 class="small">Attempts with this TrxID</h3><ol class="pv-chain">${d.attempts.map((x) => `<li class="${x.id === p.id ? 'on' : ''}"><button class="linkish" type="button" data-paydet="${x.id}">#${x.id}</button> ${A.badge(x.status)} <span class="small muted">${A.dt(x.submitted_at)}${x.decision_reason ? ' · ' + h(x.decision_reason) : ''}</span></li>`).join('')}</ol></div>` : ''}
      <details><summary>Payment history (${d.history.length})</summary><ol class="pv-hist">${d.history.map((x) => `<li><b>${h(A.label(x.action.replace('payment.', '')))}</b> <span class="small muted">${A.dt(x.created_at)} · ${h(x.staff_name || x.actor_type)}</span>${x.reason ? `<div class="small">${h(x.reason)}</div>` : ''}</li>`).join('')}</ol></details>
      ${d.payable_payments.length ? `<details><summary>Other payments for ${h(p.reference)} (${d.payable_payments.length})</summary>${d.payable_payments.map((x) => `<div class="sum-row"><span><button class="linkish" type="button" data-paydet="${x.id}">#${x.id}</button> ${h(x.method)} ${A.badge(x.status)}</span><b class="num">${money(x.amount)}</b></div>`).join('')}</details>` : ''}
      ${pend ? `<p class="note small">${svg('shield')} Approve only after you checked the money arrived. Payment approval and booking approval are separate steps.</p>` : ''}</div></div>`;
    const acts = [{ label: 'Close', value: null }];
    if (pend && d.can.reject) acts.push({ label: 'Reject', cls: 'btn-danger', handler: async () => decidePayment(p.id, 'rejected') });
    if (pend && d.can.approve) acts.push({ label: 'Approve', cls: 'btn-ok', handler: async () => decidePayment(p.id, 'verified') });
    NX7.modal({ title: `Payment #${p.id}`, wide: true, body, actions: acts, onOpen: (m) => wireViewer(m) });
  }
  A.openPayment = openPayment;
  function wireViewer(m) {
    const box = $('#pvView', m), img = $('#pvImg', m); if (!box || !img) return;
    let z = 1;
    const set = (nz) => { z = Math.max(1, Math.min(5, nz)); img.style.transform = `scale(${z})`; box.classList.toggle('zoomed', z > 1); $('#pvZ', m).textContent = Math.round(z * 100) + '%'; };
    $$('[data-z]', m).forEach((b) => b.addEventListener('click', () => set(+b.dataset.z === 0 ? 1 : z + (+b.dataset.z) * 0.5)));
    img.addEventListener('click', () => set(z > 1 ? 1 : 2));
    box.addEventListener('keydown', (e) => { if (e.key === '+' || e.key === '=') set(z + 0.5); else if (e.key === '-') set(z - 0.5); else if (e.key === '0') set(1); });
    img.addEventListener('error', () => { box.outerHTML = `<div class="pv-expired">${svg('clock')}<b>Screenshot Expired – Automatically Deleted</b><span class="small muted">The file is no longer available.</span></div>`; }, { once: true });
    $('#pvFs', m)?.addEventListener('click', () => { if (document.fullscreenElement) document.exitFullscreen(); else box.requestFullscreen?.().catch(() => {}); });
  }
  A.page('payments', { title: 'Payments', perm: 'payments.view', render: (v, p, q) => paymentsPage(v, q.get('status') || 'all', q, 'Payments', 'Verification dashboard for bookings, recurring series and tournament fees.') });
  A.page('payments/verify', { title: 'Payment verification', perm: 'payments.view', render: (v, p, q) => paymentsPage(v, q.get('status') || 'pending', q, 'Payment verification', 'Payments waiting for a staff decision come first.') });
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
      <div class="card pad-sm">${A.table([['For', (r) => (r.booking_id ? `<a href="#/bookings/${r.booking_id}" class="num">${h(r.reference)}</a>` : `Team ${h(r.team_name)}`)], ['Customer', (r) => h(r.customer_name || '')], ['Amount', (r) => `<b>${money(r.amount)}</b>`], ['Method', (r) => h(r.method)], ['Origin', (r) => `${A.label(r.origin)}${r.hours_before != null ? ` (${r.hours_before} h before)` : ''}`], ['Reason', (r) => h(r.reason)], ['Status', (r) => `${A.badge(r.status)}<div class="small muted">${h(r.approved_by_name || r.requested_by_name || '')}</div><div class="small muted">${r.decided_at ? `${r.status === 'rejected' ? 'Rejected' : 'Approved'} ${A.dt(r.decided_at)}` : `Asked ${A.dt(r.created_at)}`}${r.paid_at ? ` · Paid ${A.dt(r.paid_at)}` : ''}</div>`],
        ['', (r) => d.can_approve ? (r.status === 'requested' ? `<button class="btn btn-sm btn-ok" type="button" data-r="${r.id}" data-a="approve">Approve</button> <button class="btn btn-sm btn-danger" type="button" data-r="${r.id}" data-a="reject">Reject</button>` : r.status === 'approved' ? `<button class="btn btn-sm btn-primary" type="button" data-r="${r.id}" data-a="paid">Mark paid</button>` : '') : '', { cls: 'actions' }]], d.refunds, { empty: A.empty('refresh', 'No refunds') })}</div>`;
    $$('[data-r]', v).forEach((b) => b.addEventListener('click', async () => { const a = b.dataset.a; const note = await A.reason(`${A.label(a)} refund`, { optional: a !== 'reject', cls: a === 'reject' ? 'btn-danger' : 'btn-primary' }); if (note == null) return; A.act$(() => api.post(`/api/admin/refunds/${b.dataset.r}/${a}`, { note }), 'Refund updated'); }));
  } });
  A.page('payment-methods', { title: 'Payment settings', perm: 'payments.view', async render(v) {
    const d = await api.get('/api/admin/payment-methods');
    const SAMPLE_NOS = ['01700777007', '01800777007', '01900777007', '1041070098211', '01700000000', '01700000001'];
    const TYPES = { personal: 'Personal', merchant: 'Merchant', agent: 'Agent' };
    const bk = d.bkash_api;
    const bkState = bk.ready ? ['active', 'Ready — customers see “Pay with bKash”'] : !bk.configured ? ['disabled', 'Not connected (no merchant keys)'] : !bk.tested_ok ? ['pending', 'Keys found — run Test connection'] : ['pending', 'Tested — switched off'];
    const isSample = (m) => m.receiving_number && SAMPLE_NOS.includes(m.receiving_number);
    v.innerHTML = A.head('Payment settings', 'A wallet only appears on the website when it is enabled AND has a receiving number. Cash can be offered online only if "Pay at venue" is on (General settings).') +
      `<div class="card stack-sm pm-admin" style="margin-bottom:16px"><div class="row between"><h3 style="margin:0">${svg('wallet')} Payment Methods</h3><span class="small muted">Shown side by side at checkout</span></div>
        <ul class="list">${['cash', 'bkash', 'rocket', 'nagad', 'card'].map((c) => d.methods.find((m) => m.code === c)).filter(Boolean).map((m) => {
          const wallet = ['bkash', 'rocket', 'nagad'].includes(m.code);
          const warn = m.enabled && wallet && !m.receiving_number ? '<div class="small">On, but no receiving number yet: customers still see it locked. Add the number with Edit below.</div>' : '';
          return `<li class="row between nowrap"><div><b>${h(m.name_en)}</b> <span class="small muted">${h(m.name_bn)}</span><div class="small muted">${wallet ? `${h(m.receiving_number || 'No number')} · ${h(TYPES[m.account_type] || m.account_type)} · TrxID + screenshot` : 'Paid at the counter, no TrxID or screenshot'}</div>${warn}</div>
            ${A.can('payment_methods.edit') ? NX7.jelly({ id: 'pmT_' + m.code, checked: !!m.enabled, label: (m.enabled ? 'Turn off ' : 'Turn on ') + m.name_en, hideLabel: true }) : A.badge(m.enabled ? 'active' : 'disabled', m.enabled ? 'On' : 'Off')}</li>`;
        }).join('')}</ul></div>` +
      `<div class="grid g2">${d.methods.map((m) => `<div class="card stack-sm"><div class="row between"><h3 style="margin:0">${h(m.name_en)}</h3><span>${isSample(m) ? A.badge('pending', 'SAMPLE number') + ' ' : ''}${A.badge(m.enabled ? 'active' : 'disabled', m.enabled ? 'Enabled' : 'Off')}</span></div>
      <dl class="kv"><dt>Receiving</dt><dd class="num">${h(m.receiving_number || '—')}</dd><dt>Account name</dt><dd>${h(m.account_name || '—')}</dd>${m.code !== 'cash' && m.code !== 'bank' ? `<dt>Account type</dt><dd>${h(TYPES[m.account_type] || m.account_type)}</dd><dt>Send Money</dt><dd>${m.accept_send_money ? 'Accepted' : '<b>Not accepted</b> — “Payment” only'}</dd>` : ''}<dt>Min / max</dt><dd>${money(m.min_amount)} / ${m.max_amount ? money(m.max_amount) : '—'}</dd></dl>
      ${isSample(m) ? `<p class="small" style="margin:0">This is a SAMPLE number. Put in your real number or switch this method off before going live.</p>` : ''}
      ${A.can('payment_methods.edit') ? `<button class="btn btn-sm btn-glass" type="button" data-m="${m.code}">Edit</button>` : ''}</div>`).join('')}</div>
      <div class="card stack-sm" style="margin-top:16px" id="bkApi"><div class="row between"><h3 style="margin:0">bKash checkout (merchant API)</h3>${A.badge(bkState[0], bkState[1])}</div>
        <p class="small muted" style="margin:0">Optional upgrade: customers tap “Pay with bKash”, approve on bKash’s own page and come back with the payment already confirmed by bKash’s server. Until it is ready, customers pay with the bKash app (“Payment” to your merchant number) and enter the TrxID — that always works.</p>
        <dl class="kv"><dt>Mode</dt><dd>${h(bk.mode)}</dd><dt>Merchant keys</dt><dd>${bk.configured ? 'Found in the server .env file' : 'Not set'}</dd><dt>Last test</dt><dd>${bk.last_test ? `${bk.last_test.ok ? 'Passed' : 'Failed'} · ${h(A.dt(bk.last_test.at))}${bk.last_test.same_keys ? '' : ' (different keys)'}<div class="small muted">${h(bk.last_test.message || '')}</div>` : 'Never'}</dd><dt>Callback URL</dt><dd class="num small">${h(bk.callback_url)}</dd></dl>
        ${bk.configured ? '' : `<p class="small" style="margin:0">To connect: get the Tokenized Checkout keys from bKash (app key, app secret, username, password), put them in the server's <code>.env</code> file as <code>BKASH_APP_KEY</code>, <code>BKASH_APP_SECRET</code>, <code>BKASH_USERNAME</code>, <code>BKASH_PASSWORD</code> and <code>BKASH_MODE=live</code> (or <code>sandbox</code> to try first), restart, then press Test connection. Keys never go into the website, GitHub or chat.</p>`}
        ${A.can('payment_methods.edit') ? `<div class="row"><button class="btn btn-sm btn-glass" type="button" id="bkTest" ${bk.configured ? '' : 'disabled'}>Test connection</button>${bk.enabled ? `<button class="btn btn-sm btn-danger" type="button" id="bkOff">Switch off</button>` : `<button class="btn btn-sm btn-primary" type="button" id="bkOn" ${bk.tested_ok ? '' : 'disabled'}>Switch on</button>`}<a class="btn btn-sm btn-glass" href="#/payments/bkash">Checkout log</a></div>` : ''}</div>`;
    $$('[data-m]', v).forEach((b) => b.addEventListener('click', () => {
      const m = d.methods.find((x) => x.code === b.dataset.m);
      const wallet = ['bkash', 'rocket', 'nagad'].includes(m.code);
      A.form({ title: 'Edit ' + m.name_en, fields: [{ name: 'enabled', label: 'Enabled', type: 'checkbox', value: !!m.enabled },
        { name: 'receiving_number', label: m.code === 'bank' ? 'Account number' : (m.account_type === 'merchant' ? 'Merchant number' : 'Receiving number'), value: m.receiving_number || '' },
        { name: 'account_name', label: 'Account name', value: m.account_name || '' },
        ...(wallet ? [{ name: 'account_type', label: 'Account type', type: 'select', options: Object.entries(TYPES), value: m.account_type || 'personal' },
          { name: 'accept_send_money', label: 'Accept Send Money (off = customers must use “Payment”)', type: 'checkbox', value: !!m.accept_send_money, full: true }] : []),
        { name: 'min_amount', label: 'Minimum (৳)', type: 'money', value: m.min_amount }, { name: 'max_amount', label: 'Maximum (৳)', type: 'money', value: m.max_amount || '' },
        { name: 'recommended', label: 'Recommended', type: 'checkbox', value: !!m.recommended },
        { name: 'instructions_en', label: 'Instructions for customers (English)', type: 'textarea', max: 600, value: m.instructions_en || '' },
        { name: 'instructions_bn', label: 'Instructions for customers (বাংলা)', type: 'textarea', max: 600, value: m.instructions_bn || '' }],
      submit: async (f) => { await api.patch('/api/admin/payment-methods/' + m.code, f); toast('Saved'); A.reload(); } });
    }));
    // v8.4 Payment Methods jelly switches (RBAC: payment_methods.edit; the server audit-logs every change)
    $$('[id^="pmT_"]', v).forEach((sw) => sw.addEventListener('change', async () => {
      const code = sw.id.slice(4);
      try { await api.patch('/api/admin/payment-methods/' + code, { enabled: sw.checked }); toast(`${d.methods.find((m) => m.code === code).name_en} ${sw.checked ? 'is on at checkout' : 'switched off'}`); setTimeout(() => A.reload(), 450); }
      catch (err) { sw.checked = !sw.checked; toast(err.message, 'err'); }
    }));
    $('#bkTest', v)?.addEventListener('click', async (e) => { e.currentTarget.disabled = true; try { const r = await api.post('/api/admin/bkash/test', {}); toast(r.status.tested_ok ? 'bKash accepted the keys' : 'bKash test failed', r.status.tested_ok ? undefined : 'err'); } catch (err) { toast(err.message, 'err'); } A.reload(); });
    $('#bkOn', v)?.addEventListener('click', () => A.act$(() => api.post('/api/admin/bkash/enabled', { enabled: true }), 'bKash checkout switched on'));
    $('#bkOff', v)?.addEventListener('click', () => A.act$(() => api.post('/api/admin/bkash/enabled', { enabled: false }), 'bKash checkout switched off'));
  } });
  A.page('payments/bkash', { title: 'bKash checkout log', perm: 'payments.view', async render(v) {
    const d = await api.get('/api/admin/bkash');
    v.innerHTML = A.head('bKash checkout log', 'Every “Pay with bKash” attempt, newest first. Only bKash’s own “Completed” answer for the exact amount creates a verified payment. Use Re-check when a customer closed the page before coming back.', `<a class="btn btn-glass" href="#/payment-methods">Payment settings</a>`) +
      `<div class="card pad-sm">${A.table([['When', (r) => h(A.dt(r.created_at))], ['Booking', (r) => `<span class="num">${h(r.reference)}</span>`], ['Invoice', (r) => `<span class="num small">${h(r.invoice)}</span>`], ['Amount', (r) => `<b>${money(r.amount)}</b>`],
        ['Status', (r) => `${A.badge(r.status === 'completed' ? 'verified' : r.status === 'created' ? 'pending' : 'rejected', A.label(r.status))}<div class="small muted">${h(r.status_detail || '')}</div>`], ['TrxID', (r) => `<span class="num">${h(r.trx_id || '—')}</span>`], ['Mode', (r) => h(r.mode)],
        ['', (r) => (r.status === 'created' && A.can('payments.verify') ? `<button class="btn btn-sm btn-glass" type="button" data-rc="${r.id}">Re-check</button>` : ''), { cls: 'actions' }]], d.checkouts, { empty: A.empty('wallet', 'No bKash checkouts yet') })}</div>`;
    $$('[data-rc]', v).forEach((b) => b.addEventListener('click', () => A.act$(() => api.post(`/api/admin/bkash/checkouts/${b.dataset.rc}/recheck`, {}), 'Checked with bKash')));
  } });

  // =============================================================== F. Recurring
  A.page('recurring', { title: 'Recurring bookings', perm: 'recurring.view', async render(v, p, q) {
    const st = q.get('status') || '';
    const d = await api.get('/api/admin/recurring' + (st ? '?status=' + st : ''));
    v.innerHTML = A.head('Recurring bookings', 'Each session is its own booking with its own reservation; advance is at least the price of 3 slots.', `${A.csv('recurring')}${A.can('recurring.manage') ? `<a class="btn btn-primary" href="#/recurring/new">${svg('plus')} New</a>` : ''}`) +
      `<div class="tabs">${[['', 'All'], ['pending', 'Pending'], ['approved', 'Approved'], ['completed', 'Completed'], ['cancelled', 'Cancelled']].map(([k, l]) => `<a href="#/recurring${k ? '?status=' + k : ''}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${l}</a>`).join('')}</div>
      <div class="card pad-sm">${A.table([['Series', (s) => `<a href="#/recurring/${s.id}" class="num"><b>${h(s.code)}</b></a> ${A.sample(s.is_sample)}${s.change_request ? ' ' + A.badge('needs_review', 'Change request') : ''}`], ['Customer', (s) => `${h(s.customer_name)}<div class="small muted">${h(s.customer_mobile)}</div>`], ['Facility', (s) => `${actIcon(s.activity)} ${h(A.act(s.activity).name_en)}`], ['Pattern', (s) => `${A.label(s.pattern)} · ${h(s.time_label)}`], ['Dates', (s) => `${A.d(s.start_date)} → ${A.d(s.end_date)}<div class="small muted">${s.occurrences} sessions</div>`], ['Advance / paid', (s) => `${money(s.advance)} / <b>${money(s.paid)}</b>`], ['Status', (s) => `${A.badge(s.status)} ${A.badge(s.payment_status)}`], ['', (s) => `${A.can('recurring.manage') && s.status === 'pending' && s.paid >= s.advance ? `<button class="btn btn-sm btn-primary" type="button" data-all="${s.id}">${svg('check')} Confirm all (${s.pending_count})</button>` : ''}<a class="btn btn-sm btn-glass" href="#/recurring/${s.id}">Open</a>`, { cls: 'actions' }]], d.series, { empty: A.empty('repeat', 'No recurring bookings') })}</div>`;
    // v8.2 one tap approves every date of the series (the advance is already verified — the button only shows then)
    $$('[data-all]', v).forEach((b) => b.addEventListener('click', async () => { b.disabled = true; const out = await A.act$(() => api.post(`/api/admin/recurring/${b.dataset.all}/approve`, {}), 'All dates confirmed'); if (out && out.failed && out.failed.length) toast(`${out.failed.length} date(s) conflict and stay pending`, 'err'); }));
  } });
  A.page('recurring/new', { title: 'New recurring', perm: 'recurring.manage', async render(v) {
    const acts = A.meta.activities.filter((a) => a.active);
    const days = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    const fields = [{ name: 'customer_id', label: 'Customer ID (number from the customer page URL)', type: 'number', required: true }, { name: 'activity', label: 'Facility', type: 'select', options: acts.map((a) => [a.code, a.name_en]) },
      { name: 'pattern', label: 'Repeat', type: 'select', options: [['plan', 'Month plan (1–12 months, 1–2 days a week)'], ['weekly', 'Weekly'], ['daily', 'Daily'], ['every_15_days', 'Every 15 days'], ['monthly', 'Monthly'], ['custom', 'Custom dates']] }, { name: 'months', label: 'Months (month plan)', type: 'select', options: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12].map((m) => [m, m === 1 ? '1 month' : `${m} months`]), value: 3 }, { name: 'start_date', label: 'Start date', type: 'date', value: A.today() }, { name: 'end_date', label: 'End date (not for month plan)', type: 'date', value: A.addDays(A.today(), 28) },
      { name: 'start_minute', label: 'Start time', type: 'minute', from: 360, to: 1560, step: 60, value: 1140 }, { name: 'duration_minutes', label: 'Duration', type: 'select', options: [[60, '1 h'], [120, '2 h'], [180, '3 h']] },
      ...days.map((d, i) => ({ name: 'w' + i, label: d, type: 'checkbox' })), { name: 'custom_dates', label: 'Custom dates (comma separated, for "Custom")', full: true }, { name: 'unit_code', label: 'Resource code (optional, e.g. turf_half_a)' }, { name: 'note', label: 'Note', full: true }];
    v.innerHTML = A.head('New recurring booking', 'Preview first; dates that are taken are skipped and listed.') + `<form class="card stack" id="rf" novalidate>${A.fields(fields)}<div class="row"><button class="btn btn-glass" type="button" id="pv">${svg('eye')} Preview</button><button class="btn btn-primary" type="submit">${svg('check')} Create (pending approval)</button></div><div id="out"></div><p class="form-err" hidden></p></form>`;
    const body = () => { const f0 = A.read($('#rf'), fields); const plan = f0.pattern === 'plan'; const f = { ...f0, pattern: plan ? 'weekly' : f0.pattern, months: plan ? +f0.months : undefined, end_date: plan ? undefined : f0.end_date }; return { ...f, start_minute: +f.start_minute, duration_minutes: +f.duration_minutes, weekdays_mask: days.reduce((m, _, i) => m | (f['w' + i] ? 1 << i : 0), 0), custom_dates: f.custom_dates ? f.custom_dates.split(/[,\s]+/).filter(Boolean) : undefined, unit_code: f.unit_code || null }; };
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
        <div class="row">${can && s.status === 'pending' ? `<button class="btn btn-primary btn-lg" type="button" data-a="approve" ${s.paid >= s.advance ? '' : 'disabled title="Advance not verified"'}>${svg('check')} Confirm all (${s.pending_count} dates)</button>${s.paid >= s.advance ? '' : '<span class="small muted">Record and verify the advance first.</span>'}<button class="btn btn-danger" type="button" data-a="reject">Reject</button>` : ''}
          ${can && s.status === 'approved' ? `<button class="btn btn-danger" type="button" data-a="cancel">Cancel future sessions</button>` : ''}${can && ['pending', 'approved'].includes(s.status) ? `<button class="btn btn-glass" type="button" id="adv">${svg('wallet')} Set advance</button>` : ''}
          ${A.can('payments.record') && s.paid < s.total && ['pending', 'approved'].includes(s.status) ? `<button class="btn btn-glass" type="button" id="rec">${svg('cash')} Record payment</button>` : ''}</div></div>
      ${d.payments ? `<div class="card" style="margin-top:16px"><h3>Series payments</h3>${paymentTable(d.payments.map((p) => ({ ...p, reference: s.code, payable: 'recurring', recurring_id: s.id })))}</div>` : ''}
      <div class="card" style="margin-top:16px"><h3>Sessions</h3>${A.table([['Ref', (b) => `<a href="#/bookings/${b.id}" class="num">${h(b.reference)}</a>`], ['Date', (b) => `${h(b.date_label)} · ${h(b.time_label)}`], ['Resource', (b) => h(b.unit_labels)], ['Status', (b) => `${A.badge(b.display_status)}${b.cancellation ? ' ' + cxBadge(b.cancellation.status) : ''}`], ['Price', (b) => money(b.total)], ['Covered', (b) => money(b.paid)]], s.sessions)}
      ${s.skipped.length ? `<p class="small muted">Skipped: ${s.skipped.map((x) => `${A.d(x.date)} (${h(x.reason)})`).join(', ')}</p>` : ''}</div>`;
    $$('[data-a]', v).forEach((b) => b.addEventListener('click', async () => { const a = b.dataset.a; let reason = null; if (a !== 'approve') { reason = await A.reason(A.label(a) + ' series', { cls: 'btn-danger' }); if (!reason) return; } else b.disabled = true; /* v8.2 one tap: every date is re-checked on the server */ const out = await A.act$(() => api.post(`/api/admin/recurring/${id}/${a}`, { reason }), a === 'approve' ? 'All dates confirmed' : 'Series updated'); if (out && out.failed && out.failed.length) toast(`${out.failed.length} session(s) could not be approved`, 'err'); }));
    $('#adv')?.addEventListener('click', () => A.form({ title: 'Set advance', intro: '<p class="muted">At least the price of the first 3 sessions (setting), at most the total.</p>', fields: [{ name: 'amount', label: 'Advance (৳)', type: 'money', value: s.advance, required: true }], submit: async (f) => { await api.post(`/api/admin/recurring/${id}/advance`, f); toast('Advance updated'); A.reload(); } }));
    $('#rec')?.addEventListener('click', () => recordPayment(`/api/admin/recurring/${id}/payments`, s.advance > s.paid ? s.advance - s.paid : s.total - s.paid));
    $('#crDone')?.addEventListener('click', async () => { const r = await A.reason('Change request handled', { optional: true, text: 'Reschedule individual sessions from their booking pages first.' }); if (r != null) A.act$(() => api.post(`/api/admin/recurring/${id}/clear-request`, { note: r }), 'Marked handled'); });
  } });

  // =============================================================== G. Vouchers & QR check-in
  // v6.3: every voucher with exactly its own booking and customer, newest game first, filters by when / status.
  A.page('vouchers', { title: 'Vouchers', perm: 'vouchers.view', async render(v, p, q) {
    const when = q.get('when') || '';
    const d = await api.get(`/api/admin/vouchers?q=${encodeURIComponent(q.get('q') || '')}&status=${q.get('status') || ''}&when=${when}`);
    v.innerHTML = A.head('All vouchers', 'Issued only after approval. Each voucher belongs to exactly one booking and its customer; the QR carries a random code only.', A.can('vouchers.checkin') ? `<a class="btn btn-primary" href="#/checkin">${svg('qr')} Open gate scanner</a>` : '') +
      `<div class="tabs">${[['', 'All'], ['today', 'Today'], ['upcoming', 'Upcoming'], ['past', 'Past']].map(([k, l]) => `<a href="#/vouchers?when=${k}" ${k === when ? 'aria-selected="true" class="on"' : ''}>${h(l)}</a>`).join('')}</div>
      <form class="toolbar" id="flt"><input type="hidden" name="when" value="${h(when)}"><input class="input" name="q" value="${h(q.get('q') || '')}" placeholder="Voucher, booking, customer name, mobile or code" aria-label="Search">
        <select class="input" name="status" aria-label="Status"><option value="">Any status</option>${['approved', 'used', 'expired', 'cancelled'].map((x) => `<option value="${x}" ${q.get('status') === x ? 'selected' : ''}>${A.label(x)}</option>`).join('')}</select><button class="btn btn-glass" type="submit">${svg('search')} Search</button></form>
      <div class="card pad-sm">${A.table([
        ['Voucher', (x) => `<b class="num">${h(x.voucher_no)}</b> ${A.sample(x.is_sample)}<div class="small muted">issued ${A.dt(x.issued_at)}${x.issued_by_name ? ' by ' + h(x.issued_by_name) : ''}</div>`],
        ['Customer', (x) => `<b>${h(x.customer_name)}</b>${x.customer_code ? ` <span class="small num muted">${h(x.customer_code)}</span>` : ' <span class="chip">Guest</span>'}<div class="small muted">${h(x.customer_mobile || '')}</div>`],
        ['Booking', (x) => `<a href="#/bookings/${x.booking_id}" class="num">${h(x.reference)}</a><div class="small">${h(A.act(x.activity).name_en)} · ${h(x.unit_labels || '')}</div><div class="small muted">${h(x.when)}</div>`],
        ['Status', (x) => `${A.badge(x.status)}${x.used_at ? `<div class="small muted">in ${A.dt(x.used_at)}${x.used_by_name ? ' · ' + h(x.used_by_name) : ''}</div>` : ''}`],
        ['Payment', (x) => `${A.badge(x.payment_status)}<div class="small">${money(x.paid_amount)} / ${money(x.total_amount)}${x.due_amount > 0 ? ` · <b>due ${money(x.due_amount)}</b>` : ''}</div>`],
        ['', (x) => `<a class="btn btn-sm btn-glass" href="/api/admin/vouchers/${x.booking_id}/pdf" target="_blank" rel="noopener">${svg('print')} PDF</a>${A.can('vouchers.manage') && x.status === 'approved' ? ` <button class="btn btn-sm btn-danger" type="button" data-c="${x.booking_id}">Cancel</button>` : ''}`, { cls: 'actions' }]],
      d.vouchers, { empty: A.empty('ticket', 'No vouchers', 'Vouchers appear here once bookings are approved.') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/vouchers?' + new URLSearchParams(new FormData(e.target))); });
    v.querySelectorAll('[data-c]').forEach((b) => b.addEventListener('click', async () => { const r = await A.reason('Cancel voucher', { cls: 'btn-danger', text: 'The booking stays as it is; only the voucher stops being valid.' }); if (r) A.act$(() => api.post(`/api/admin/vouchers/${b.dataset.c}/cancel`, { reason: r }), 'Voucher cancelled'); }));
  } });

  // v7.3 Gate check-in — phone camera scanner (rear camera, torch where supported), booking-reference fallback, full
  // booking details, server-side entry decision, confirm check-in, live session board. Nothing here decides entry: the
  // page only shows what /api/admin/gate/* answered.
  // v8.2 opts.embedded: the scanner inside the Gate Checker Dashboard (no page header; the dashboard has its own).
  A.page('checkin', { title: 'Gate check-in', perm: 'vouchers.checkin', async render(v, _p, _q, opts = {}) {
    const GATE_KEY = 'nx7_gate_facility';
    let gateFac = ''; try { gateFac = localStorage.getItem(GATE_KEY) || ''; } catch { /* private mode */ }
    const acts = (A.meta && A.meta.activities) || [];
    v.innerHTML = (opts.embedded ? '' : A.head('Gate check-in', 'Scan the player’s voucher QR, or type the voucher number, booking ID or mobile. Entry is decided by the server.')) +
      `<div class="gate">
        <section class="gate-scan card">
          <div class="gate-top"><label class="gate-fac"><span>Gate</span><select class="input" id="gFac" aria-label="This gate is for">
            <option value="">Any facility</option>${acts.map((a) => `<option value="${h(a.code)}" ${a.code === gateFac ? 'selected' : ''}>${h(a.name_en)}</option>`).join('')}</select></label></div>
          <div class="scan-box" id="scanBox"><video id="cam" playsinline muted></video><div class="scan-frame" aria-hidden="true"><i class="br tl"></i><i class="br tr"></i><i class="br bl"></i><i class="br bot"></i><i class="scan-line"></i></div>
            <div class="scan-msg" id="camMsg"><b>Camera is off</b><span>Tap Start scanner. The phone asks once for camera permission.</span></div></div>
          <div class="gate-cam-btns"><button class="btn btn-primary btn-lg" type="button" id="camOn">${svg('qr')} Start scanner</button>
            <button class="btn btn-glass btn-lg" type="button" id="torch" hidden aria-pressed="false">${svg('bolt')} Light</button>
            <button class="btn btn-glass btn-lg" type="button" id="camOff" hidden>${svg('x')} Stop</button></div>
          <form class="gate-ref" id="refF" novalidate><label for="refIn">Manual lookup — voucher, booking ID or mobile</label><div class="row nowrap"><input class="input" id="refIn" name="ref" autocomplete="off" autocapitalize="characters" inputmode="text" placeholder="N7-BKG-… · N7-VCH-… · 01XXXXXXXXX" style="text-transform:uppercase">
            <button class="btn btn-glass" type="submit">${svg('search')} Check</button></div></form>
        </section>
        <section class="gate-res" id="res" aria-live="assertive"><div class="card gate-idle">${svg('qr')}<p><b>Ready to scan</b><br><span class="muted">The booking appears here with everything needed to let the player in.</span></p></div></section>
      </div>
      <section class="card gate-live"><div class="row between"><h2 style="font-size:1.05rem;margin:0">Live sessions</h2><button class="btn btn-sm btn-glass" type="button" id="liveRef">${svg('refresh')} Refresh</button></div><div id="live"></div></section>`;

    const video = $('#cam'), msgBox = $('#camMsg');
    const say = (title, text = '') => { msgBox.innerHTML = `<b>${h(title)}</b>${text ? `<span>${h(text)}</span>` : ''}`; msgBox.hidden = false; };
    let stream = null, timer = null, busy = false, lastRaw = '', lastAt = 0, detector = null, canvas = null, torchOn = false, offset = 0, countdown = null;
    const beep = (ok) => { try { const c = new (window.AudioContext || window.webkitAudioContext)(); const o = c.createOscillator(); o.frequency.value = ok ? 880 : 220; o.connect(c.destination); o.start(); setTimeout(() => { o.stop(); c.close(); }, ok ? 120 : 320); } catch { /* no audio */ } };
    const buzz = (ok) => { try { navigator.vibrate && navigator.vibrate(ok ? 60 : [80, 60, 80]); } catch { /* none */ } };
    const fmtLeft = (s) => { s = Math.max(0, Math.round(s)); const hh = Math.floor(s / 3600), mm = Math.floor((s % 3600) / 60), ss = s % 60; return `${hh ? hh + ':' : ''}${String(mm).padStart(hh ? 2 : 1, '0')}:${String(ss).padStart(2, '0')}`; };
    const nowSrv = () => Date.now() / 1000 + offset;
    $('#gFac').addEventListener('change', (e) => { gateFac = e.target.value; try { localStorage.setItem(GATE_KEY, gateFac); } catch { /* ignore */ } });

    // ------------------------------------------------ result screen
    const kv = (k, val, cls = '') => `<div class="gk ${cls}"><dt>${h(k)}</dt><dd>${val}</dd></div>`;
    const pill = (txt, tone) => `<span class="gp ${tone}">${h(txt)}</span>`;
    function show(r, { input, done = false } = {}) {
      clearInterval(countdown);
      if (!r.found) {
        $('#res').innerHTML = `<div class="card gate-card bad"><div class="gate-banner bad">${svg('x')}<div><b>${h(r.message)}</b><small>Ask the player to open the voucher from their account, or type the booking reference.</small></div></div>
          <button class="btn btn-glass btn-lg btn-block" type="button" data-next>${svg('qr')} Scan next booking</button></div>`;
        bindNext(); return;
      }
      offset = r.server_now - Date.now() / 1000;
      const ok = r.entry_permission === 'PERMITTED';
      const payTone = r.payment_status === 'FULLY PAID' ? 'ok' : r.payment_status.includes('REFUND') ? 'bad' : 'warn';
      const sess = r.session;
      // v8.2 one huge GREEN / RED verdict a gate checker reads from a metre away
      const verdict = done ? ['ok', 'CHECKED IN', 'Welcome — enjoy the game'] : ok ? ['ok', 'VALID', 'Entry permitted — confirm check-in'] : r.failed === 'payment' ? ['bad', 'DUE BALANCE', `Collect ${money(r.due)} before entry`]
        : r.failed === 'first_checkin' ? ['bad', 'ALREADY USED', r.checked_in_at ? `Checked in ${A.dt(r.checked_in_at)}${r.checked_in_by ? ' by ' + r.checked_in_by : ''}` : 'Do not let in again'] : ['bad', 'INVALID', r.message];
      $('#res').innerHTML = `<div class="gate-verdict ${verdict[0]}" role="status"><span class="gv-ico">${svg(verdict[0] === 'ok' ? 'check' : 'x')}</span><b>${h(verdict[1])}</b><small>${h(verdict[2])}</small></div>
        ${r.due > 0 && !done ? `<div class="gate-due" role="alert">${svg('warn')}<div><b>Due balance ${money(r.due)}</b><small>Paid ${money(r.paid)} of ${money(r.total)}. Take the balance and record it on the booking before letting them in.</small></div></div>` : ''}
        <div class="card gate-card ${done ? 'ok' : ok ? 'ok' : 'bad'}">
        <div class="gate-banner ${done || ok ? 'ok' : 'bad'}">${svg(done || ok ? 'check' : 'ban')}<div><b>${h(done ? 'CHECKED IN — WELCOME' : r.message)}</b><small>${h(r.reference)}${r.voucher_no ? ' · ' + h(r.voucher_no) : ''}${r.via === 'master_qr' || r.via === 'master_voucher' ? ' · master voucher' : r.via === 'mobile' ? ' · found by mobile' : ''} ${r.is_sample ? '· SAMPLE' : ''}</small></div></div>
        ${done && sess.status === 'RUNNING' ? `<div class="gate-timer"><small>Session ends ${h(NX7.fmtTime(sess.ends_at))}</small><b class="num" id="gLeft">${fmtLeft(sess.ends_at - nowSrv())}</b><small>time left</small></div>` : ''}
        <div class="gate-who"><span class="gate-av">${h((r.customer.name || '?')[0])}</span><div><b>${h(r.customer.name || '')}</b>${r.customer.guest ? ' <span class="chip">Guest</span>' : r.customer.code ? ` <span class="small muted num">${h(r.customer.code)}</span>` : ''}
          <div class="small">${r.customer.phone ? `<a class="num" href="tel:${h(r.customer.phone)}">${h(r.customer.phone)}</a>` : ''}${r.customer.email ? ` · ${h(r.customer.email)}` : ''}</div></div></div>
        <dl class="gate-kv">
          ${kv('Facility', `${h(r.facility)}<small>${h(r.area || '')}${r.players ? ` · ${r.players} players` : ''}${r.quantity > 1 ? ` · ${r.quantity} swimmers` : ''}</small>`)}
          ${kv('Date', h(r.date))}${kv('Time', `<span class="num">${h(r.start)} – ${h(r.end)}</span><small>${h(r.duration_label)}</small>`)}
          ${kv('Total', `<span class="num">${money(r.total)}</span>`)}${kv('Paid', `<span class="num">${money(r.paid)}</span>`)}${kv('Balance', `<span class="num">${money(r.due)}</span>`, r.due > 0 ? 'due' : '')}
          ${kv('Payment', pill(r.payment_status, payTone))}${kv('Booking', pill(r.booking_status, ['APPROVED', 'COMPLETED'].includes(r.booking_status) ? 'ok' : 'bad'))}
          ${kv('Entry', done ? pill('ADMITTED', 'ok') : pill(r.entry_permission, ok ? 'ok' : 'bad'))}${kv('Check-in', `${pill(done ? 'CHECKED IN' : r.checkin_status, (done || r.checkin_status === 'CHECKED IN') ? 'info' : 'mute')}${r.checked_in_at ? `<small>${h(A.dt(r.checked_in_at))}${r.checked_in_by ? ' · ' + h(r.checked_in_by) : ''}</small>` : ''}`)}
          ${kv('Session', pill(sess.status, sess.status === 'RUNNING' ? 'ok' : 'mute'))}
        </dl>
        ${done ? '' : `<details class="gate-checks" ${ok ? '' : 'open'}><summary>Checks (${r.checks.filter((c) => c.ok).length}/${r.checks.length} passed)</summary>
          <ul>${r.checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${svg(c.ok ? 'check' : 'x')}<b>${h(c.label)}</b><span>${h(c.detail || '')}</span></li>`).join('')}</ul></details>`}
        ${!done && ok ? `<button class="btn btn-primary btn-lg btn-block gate-go" type="button" id="ci">${svg('check')} CONFIRM CHECK-IN</button>` : ''}
        <button class="btn btn-glass btn-lg btn-block" type="button" data-next>${svg('qr')} Scan next booking</button>
        <a class="btn btn-ghost btn-block" href="#/bookings/${r.booking_id}">Open booking</a></div>`;
      if (done && sess.status === 'RUNNING') countdown = A.every(() => { const el = $('#gLeft'); if (!el) return clearInterval(countdown); el.textContent = fmtLeft(sess.ends_at - nowSrv()); }, 1000);
      $('#ci')?.addEventListener('click', async (e) => {
        const bt = e.currentTarget; // keep it: currentTarget is gone after the await below
        if (!(await A.confirm(`Check in ${r.customer.name || r.reference}?`, `${r.facility} · ${r.start}–${r.end}. This can be done only once.`, 'Check in'))) return;
        bt.disabled = true; bt.classList.add('is-loading');
        try {
          const out = await api.post('/api/admin/gate/checkin', { ...input, facility: gateFac });
          beep(true); buzz(true); show(out.scan, { input, done: true }); loadLive(); dispatchEvent(new CustomEvent('nx7:checkin', { detail: out.scan }));
        } catch (err) {
          beep(false); buzz(false); toast(err.message, 'err');
          if (err.data && err.data.scan) show(err.data.scan, { input }); else { bt.disabled = false; bt.classList.remove('is-loading'); }
        }
      });
      bindNext();
      $('#res').scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' });
    }
    function bindNext() {
      $$('[data-next]', $('#res')).forEach((b) => b.addEventListener('click', () => {
        clearInterval(countdown); lastRaw = ''; $('#refIn').value = '';
        $('#res').innerHTML = `<div class="card gate-idle">${svg('qr')}<p><b>Ready to scan</b></p></div>`;
        if (!stream) $('#camOn').click(); else $('#scanBox').scrollIntoView({ behavior: 'smooth', block: 'center' });
      }));
    }
    const check = async (input) => {
      if (busy) return; busy = true;
      $('#res').innerHTML = `<div class="card gate-idle">${NX7.skeleton ? NX7.skeleton(2) : 'Checking…'}</div>`;
      try {
        const qs = new URLSearchParams({ ...input, facility: gateFac });
        const r = await api.get('/api/admin/gate/scan?' + qs);
        beep(r.ok); buzz(r.ok); show(r, { input });
      } catch (err) { toast(err.message, 'err'); $('#res').innerHTML = `<div class="card gate-card bad"><div class="gate-banner bad">${svg('x')}<div><b>${h(err.message)}</b></div></div></div>`; }
      finally { busy = false; }
    };

    // ------------------------------------------------ camera
    const loadJsQR = () => (window.jsQR ? Promise.resolve() : new Promise((ok, bad) => { const sc = document.createElement('script'); sc.src = '/vendor/jsqr/jsQR.js'; sc.onload = ok; sc.onerror = bad; document.head.appendChild(sc); }));
    const onCode = (raw) => {
      const tok = String(raw || '').trim();
      if (!tok || (tok === lastRaw && Date.now() - lastAt < 6000)) return; // the same QR held in front of the camera
      lastRaw = tok; lastAt = Date.now();
      check({ token: tok });
    };
    const tick = async () => {
      if (!stream || busy || video.readyState < 2) return;
      try {
        if (detector) { const codes = await detector.detect(video); if (codes[0]) onCode(codes[0].rawValue); return; }
        canvas = canvas || document.createElement('canvas');
        const w = Math.min(640, video.videoWidth), hh = Math.round(video.videoHeight * (w / video.videoWidth));
        canvas.width = w; canvas.height = hh;
        const ctx = canvas.getContext('2d', { willReadFrequently: true }); ctx.drawImage(video, 0, 0, w, hh);
        const code = window.jsQR(ctx.getImageData(0, 0, w, hh).data, w, hh, { inversionAttempts: 'dontInvert' });
        if (code && code.data) onCode(code.data);
      } catch { /* next frame */ }
    };
    const stop = () => {
      clearInterval(timer); timer = null; if (stream) stream.getTracks().forEach((tr) => tr.stop()); stream = null; video.srcObject = null; torchOn = false;
      if (!$('#camOn')) return; // the page was left: nothing to repaint
      $('#camOn').hidden = false; $('#camOff').hidden = true; $('#torch').hidden = true; $('#scanBox').classList.remove('live'); say('Camera is off', 'Tap Start scanner.');
    };
    $('#camOn').addEventListener('click', async () => {
      if (!window.isSecureContext || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) { say('Camera not available here', 'Open the admin panel on its secure (https) address, or type the booking reference below.'); return; }
      say('Starting camera…', 'Allow the camera when the phone asks.');
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false });
        video.srcObject = stream; await video.play();
        if ('BarcodeDetector' in window) { try { const f = await window.BarcodeDetector.getSupportedFormats?.(); detector = !f || f.includes('qr_code') ? new window.BarcodeDetector({ formats: ['qr_code'] }) : null; } catch { detector = null; } }
        if (!detector) await loadJsQR();
        const track = stream.getVideoTracks()[0];
        const caps = track && track.getCapabilities ? track.getCapabilities() : {};
        $('#torch').hidden = !caps.torch; // the light button only where the phone and browser support it
        msgBox.hidden = true; $('#scanBox').classList.add('live'); $('#camOn').hidden = true; $('#camOff').hidden = false;
        timer = setInterval(tick, 220);
      } catch (err) {
        stop();
        if (err && (err.name === 'NotAllowedError' || err.name === 'SecurityError')) say('Camera permission denied', 'Allow the camera for this site in the browser settings (lock icon → Permissions), then tap Start scanner. You can also type the booking reference.');
        else if (err && err.name === 'NotFoundError') say('No camera found', 'Type the booking reference below.');
        else say('Could not start the camera', 'Close other apps using the camera and try again, or type the booking reference.');
      }
    });
    $('#torch').addEventListener('click', async () => {
      const track = stream && stream.getVideoTracks()[0]; if (!track) return;
      try { torchOn = !torchOn; await track.applyConstraints({ advanced: [{ torch: torchOn }] }); $('#torch').setAttribute('aria-pressed', String(torchOn)); $('#torch').classList.toggle('on', torchOn); }
      catch { torchOn = false; toast('This phone does not allow the light from the browser.', 'err'); $('#torch').hidden = true; }
    });
    $('#camOff').addEventListener('click', stop);
    A.onLeave(() => { stop(); clearInterval(countdown); clearInterval(liveTimer); });
    $('#refF').addEventListener('submit', (e) => { e.preventDefault(); const ref = $('#refIn').value.trim(); if (!ref) { $('#refIn').focus(); return; } lastRaw = ''; check(ref.includes('/v/') ? { token: ref } : { ref }); });
    v.gateLookup = (ref) => { $('#refIn').value = ref; lastRaw = ''; check({ ref }); }; // the dashboard's arrivals list opens a booking here

    // ------------------------------------------------ live sessions (server time; refresh-safe)
    let liveTimer = null, live = null;
    async function loadLive() {
      try { live = await api.get('/api/admin/gate/sessions'); } catch { return; }
      offset = live.server_now - Date.now() / 1000;
      const run = live.sessions.filter((s) => s.status === 'RUNNING'), past = live.sessions.filter((s) => s.status !== 'RUNNING');
      $('#live').innerHTML = (run.length ? `<ul class="gate-sess">${run.map((s) => `<li><div><b>${h(s.facility)}</b> <span class="small muted">${h(s.area || '')}</span>${A.sample(s.is_sample)}<div class="small">${h(s.customer || '')} · <a href="#/bookings/${s.booking_id}" class="num">${h(s.reference)}</a></div></div>
          <div class="gate-sess-t"><b class="num" data-ends="${s.ends_at}">${fmtLeft(s.ends_at - nowSrv())}</b><small>ends ${h(NX7.fmtTime(s.ends_at))}</small></div>
          ${live.can_manage ? `<div class="row nowrap"><button class="btn btn-sm btn-glass" type="button" data-ext="${s.booking_id}">+ Time</button><button class="btn btn-sm btn-danger" type="button" data-end="${s.booking_id}">End</button></div>` : ''}</li>`).join('')}</ul>`
        : `<p class="muted small" style="margin:8px 0 0">No session is running right now.</p>`)
        + (past.length ? `<details class="gate-past"><summary>Ended in the last 6 hours (${past.length})</summary><ul class="gate-sess">${past.map((s) => `<li><div><b>${h(s.facility)}</b><div class="small">${h(s.customer || '')} · <span class="num">${h(s.reference)}</span></div></div><div class="gate-sess-t">${pill(s.status, s.status === 'COMPLETED' ? 'mute' : 'bad')}<small>${s.ended_at ? h(NX7.fmtTime(s.ended_at)) : ''}</small></div></li>`).join('')}</ul></details>` : '');
      $$('[data-ext]', $('#live')).forEach((b) => b.addEventListener('click', () => A.form({ title: 'Extend session', intro: `<p class="note">${svg('info')} Only if the court/table/pool is free afterwards. Extra time is not charged automatically — record any payment on the booking.</p>`,
        fields: [{ name: 'minutes', label: 'Extra minutes', type: 'select', options: [['15', '15 minutes'], ['30', '30 minutes'], ['45', '45 minutes'], ['60', '1 hour']] }, { name: 'reason', label: 'Reason', full: true }],
        submit: async (f) => { await api.post(`/api/admin/gate/sessions/${b.dataset.ext}/extend`, f); toast('Session extended'); loadLive(); } })));
      $$('[data-end]', $('#live')).forEach((b) => b.addEventListener('click', async () => { const reason = await A.reason('End session now', { cls: 'btn-danger', text: 'The timer stops for everyone. This is saved in the session history.' }); if (reason) A.act$(() => api.post(`/api/admin/gate/sessions/${b.dataset.end}/end`, { reason }), 'Session ended'); }));
    }
    clearInterval(liveTimer); liveTimer = A.every(() => {
      if (!$('#live')) { clearInterval(liveTimer); return; }
      $$('[data-ends]', $('#live')).forEach((el) => { const left = +el.dataset.ends - nowSrv(); el.textContent = fmtLeft(left); if (left <= 0 && !el.dataset.done) { el.dataset.done = '1'; setTimeout(loadLive, 1500); } });
    }, 1000);
    $('#liveRef').addEventListener('click', loadLive);
    loadLive();
  } });

  // =============================================================== v8.2 Gate Checker Dashboard
  // Scanner + manual lookup (same server decisions as Gate check-in), today's arrivals (dd/mm/yy), checked-in vs
  // remaining, quick search, seconds clock and the live check-in feed. Gate Checkers land here; other staff need the
  // gate_checker_access switch (Super Admin → Staff → Access). The server checks the same permission.
  A.page('gate', { title: 'Gate Checker', perm: 'gate_checker_access', async render(v) {
    v.innerHTML = `<div class="gd">
      <header class="gd-top"><div><h1 class="gd-h">Gate Checker</h1><p class="muted" style="margin:2px 0 0">Today <b class="num" id="gdDate">—</b> · arrivals, scanner and check-in feed</p></div>${NX7.clockHtml({ cls: 'gd-clock', size: 'widget' })}</header>
      <div class="gd-kpis" id="gdK" aria-live="polite"></div>
      <div class="gd-grid"><section class="gd-scan" id="gdScan" aria-label="Scanner"></section>
        <aside class="gd-side"><section class="card gd-arr"><div class="row between"><h2>Today's arrivals</h2><button class="btn btn-sm btn-glass" type="button" id="gdRef" aria-label="Refresh">${svg('refresh')}</button></div>
          <label class="gd-search"><span class="sr-only">Quick search</span>${svg('search')}<input class="input" id="gdQ" type="search" placeholder="Name, booking ID, voucher or mobile" autocomplete="off"></label>
          <div class="gd-filter" role="group" aria-label="Show"><button type="button" class="chip on" data-f="">All</button><button type="button" class="chip" data-f="due_now">Due now</button><button type="button" class="chip" data-f="later">Later</button><button type="button" class="chip" data-f="in">Checked in</button></div>
          <ul class="gd-list" id="gdArr"></ul></section>
          <section class="card gd-feed"><h2>Live check-in feed</h2><ul class="gd-list" id="gdFeed"></ul></section></aside></div></div>`;
    NX7.clockStart();
    const scan = $('#gdScan');
    await A.pages.checkin.render(scan, [], new URLSearchParams(), { embedded: true });
    let data = null, filter = '', timer = null;
    const paint = () => {
      if (!data) return;
      const k = data.kpi;
      $('#gdDate').textContent = data.business_date;
      $('#gdK').innerHTML = [['users', k.total, 'Arrivals today', ''], ['check', k.checked_in, 'Checked in', 'ok'], ['clock', k.remaining, 'Remaining', 'warn'], ['bolt', k.due_now, 'Due now', 'info'], ['wallet', k.with_due, 'With balance due', k.with_due ? 'bad' : '']]
        .map(([ic, n, l, tone]) => `<div class="gd-kpi ${tone}">${svg(ic)}<b class="num">${n}</b><span>${l}</span></div>`).join('')
        + `<div class="gd-progress" role="progressbar" aria-label="Checked in" aria-valuemin="0" aria-valuemax="${k.total}" aria-valuenow="${k.checked_in}"><i style="width:${k.total ? Math.round((k.checked_in / k.total) * 100) : 0}%"></i></div>`;
      const q = $('#gdQ').value.trim().toLowerCase();
      const rows = data.arrivals.filter((a) => (!filter || a.state === filter) && (!q || [a.customer, a.reference, a.voucher_no, a.mobile].some((x) => String(x || '').toLowerCase().includes(q))));
      $('#gdArr').innerHTML = rows.length ? rows.map((a) => `<li class="gd-a ${a.state}"><button type="button" data-ref="${h(a.reference)}"><span class="gd-t num">${h(a.start)}<small>${h(a.date)}</small></span>
          <span class="gd-who"><b>${h(a.customer || 'Guest')}</b><small>${h(a.facility)}${a.area ? ' · ' + h(a.area) : ''} · <span class="num">${h(a.reference)}</span></small></span>
          <span class="gd-st">${a.checked_in ? `<span class="gp ok">IN ${h(NX7.fmtTime(a.checked_in_at))}</span>` : a.due > 0 ? `<span class="gp bad">DUE ${money(a.due)}</span>` : a.state === 'missed' ? '<span class="gp mute">MISSED</span>' : a.state === 'due_now' ? '<span class="gp warn">DUE NOW</span>' : '<span class="gp mute">LATER</span>'}${A.sample(a.is_sample)}</span></button></li>`).join('')
        : `<li class="gd-empty muted">${data.arrivals.length ? 'No arrival matches.' : 'No approved bookings today.'}</li>`;
      $('#gdFeed').innerHTML = data.feed.length ? data.feed.map((e) => `<li class="gd-f"><span class="gd-dot" aria-hidden="true"></span><span class="gd-who"><b>${h(e.customer || 'Guest')}</b><small>${h(e.facility)} · <span class="num">${h(e.reference)}</span>${e.staff ? ' · by ' + h(e.staff) : ''}</small></span><span class="num gd-at">${h(e.at)}<small>${h(e.date)}</small></span></li>`).join('')
        : '<li class="gd-empty muted">No check-ins yet today.</li>';
    };
    const load = async () => { try { data = await api.get('/api/admin/gate/dashboard'); paint(); } catch { /* offline: keep the last view */ } };
    $('#gdQ').addEventListener('input', paint);
    $('#gdRef').addEventListener('click', load);
    $('.gd-filter').addEventListener('click', (e) => { const b = e.target.closest('[data-f]'); if (!b) return; filter = b.dataset.f; $$('.gd-filter .chip').forEach((x) => x.classList.toggle('on', x === b)); paint(); });
    $('#gdArr').addEventListener('click', (e) => { const b = e.target.closest('[data-ref]'); if (b && scan.gateLookup) { scan.gateLookup(b.dataset.ref); scan.scrollIntoView({ behavior: NX7.reducedMotion() ? 'auto' : 'smooth', block: 'start' }); } });
    const onIn = () => load();
    addEventListener('nx7:checkin', onIn);
    timer = A.every(load, 15000);
    A.onLeave(() => removeEventListener('nx7:checkin', onIn));
    load();
  } });

  // =============================================================== v7.0 Agent requests & booking agents
  // More than the threshold of slots on one day (all games) = a request a booking agent handles: slots stay held,
  // the agent records the advance (Advance Payment Confirmed), an authorised admin approves or rejects. Every step is
  // in the history (append-only audit log).
  const GRP = { open: 'Booked together', pending_agent: 'Pending Agent Approval', advance_confirmed: 'Advance Payment Confirmed', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled', expired: 'Expired' };
  const grpBadge = (s) => A.badge({ open: 'pending', pending_agent: 'pending', advance_confirmed: 'pending_approval', approved: 'approved', rejected: 'rejected', cancelled: 'cancelled', expired: 'expired' }[s] || s, GRP[s] || s);
  A.page('agent-requests', { title: 'Agent requests', perm: 'bookings.view', async render(v, p, q) {
    const st = q.get('status') || 'open_requests';
    const d = await api.get(`/api/admin/booking-groups?status=${encodeURIComponent(st)}&q=${encodeURIComponent(q.get('q') || '')}`);
    v.innerHTML = A.head('Agent requests', `Customers who book more than ${A.meta?.settings?.agent_slot_threshold || 3} slots on one day (any games) call a booking agent. Their slots stay held; record the advance, then approve.`, `<a class="btn btn-glass" href="#/agents">${svg('phone')} Booking agents</a>`) +
      `<div class="tabs">${[['open_requests', 'Waiting'], ['pending_agent', GRP.pending_agent], ['advance_confirmed', GRP.advance_confirmed], ['approved', 'Approved'], ['rejected', 'Rejected'], ['expired', 'Expired'], ['open', 'Booked together (≤ limit)'], ['', 'All']].map(([k, l]) => `<a href="#/agent-requests?status=${k}" ${k === st ? 'aria-selected="true" class="on"' : ''}>${h(l)}</a>`).join('')}</div>
      <form class="toolbar" id="flt"><input type="hidden" name="status" value="${h(st)}"><input class="input" name="q" value="${h(q.get('q') || '')}" placeholder="Request code, customer name or mobile" aria-label="Search"><button class="btn btn-glass" type="submit">${svg('search')} Search</button></form>
      <div class="card pad-sm">${A.table([
        ['Request', (g) => `<a href="#/agent-requests/${g.id}" class="num"><b>${h(g.code)}</b></a> ${A.sample(g.is_sample)}<div class="small muted">${A.dt(g.created_at)}</div>`],
        ['Customer', (g) => `<b>${h(g.customer.name || '')}</b>${g.customer.guest ? ' <span class="chip">Guest</span>' : ''}<div class="small muted num">${h(g.customer.mobile || '')}</div>`],
        ['Slots', (g) => `<b>${g.slots}</b> slot(s)<div class="small muted">${h(g.agent_reason || g.dates.join(', '))}</div>`],
        ['Payment', (g) => `<div class="small">Total <b class="num">${money(g.total)}</b></div><div class="small">Advance ${money(g.advance)} · paid <b class="num">${money(g.paid)}</b></div>`],
        ['Status', (g) => `${grpBadge(g.status)}${g.hold_until && ['pending_agent', 'advance_confirmed'].includes(g.status) ? `<div class="small muted">held until ${A.dt(g.hold_until)}</div>` : ''}${g.agent ? `<div class="small muted">agent shown: ${h(g.agent)}</div>` : ''}`],
        ['', (g) => `<a class="btn btn-sm btn-primary" href="#/agent-requests/${g.id}">Open</a>`]],
      d.groups, { empty: A.empty('list', 'No requests here', 'Requests appear when a customer books more slots in a day than the limit.') })}</div>`;
    $('#flt').addEventListener('submit', (e) => { e.preventDefault(); A.go('#/agent-requests?' + new URLSearchParams(new FormData(e.target))); });
  } });

  A.page('agent-requests/:id', { title: 'Agent request', perm: 'bookings.view', async render(v, [id]) {
    const g = await api.get('/api/admin/booking-groups/' + id);
    const open = ['open', 'pending_agent', 'advance_confirmed'].includes(g.status);
    const short = Math.max(0, g.advance - g.paid);
    v.innerHTML = A.head(`Request ${g.code}`, `${GRP[g.status]} ${A.sample(g.is_sample)}`, `<a class="btn btn-glass" href="#/agent-requests">${svg('back')} Back</a>`) +
      `<div class="split"><div class="stack">
        <div class="card stack"><div class="row between"><div class="row">${grpBadge(g.status)} ${g.needs_agent ? '<span class="chip">Needs agent</span>' : ''}</div>
          <div class="row">${open && g.can.advance && g.due > 0 ? `<button class="btn btn-glass btn-sm" type="button" id="adv">${svg('cash')} Record advance / payment</button>` : ''}
            ${open && g.can.extend ? `<button class="btn btn-glass btn-sm" type="button" id="ext">${svg('clock')} Hold longer</button>` : ''}
            ${open && g.can.decide ? `<button class="btn btn-danger btn-sm" type="button" id="rej">${svg('ban')} Reject</button>` : ''}
            ${g.needs_agent && g.status === 'advance_confirmed' && g.can.decide ? `<button class="btn btn-primary btn-sm" type="button" id="apr">${svg('check')} Approve all slots</button>` : ''}</div></div>
          ${g.needs_agent && g.status === 'pending_agent' ? `<p class="note warn">${svg('info')} Approval unlocks once the advance is recorded: ${money(g.paid)} of ${money(g.advance)} received${short ? ` — ${money(short)} still needed` : ''}.</p>` : ''}
          ${g.decision_reason ? `<p class="note ${g.status === 'rejected' ? 'bad' : ''}">${svg('info')} ${h(g.decision_reason)}</p>` : ''}
          <dl class="kv"><dt>Customer</dt><dd>${g.customer.id ? `<a href="#/customers/${g.customer.id}">${h(g.customer.name)}</a>` : `${h(g.customer.name)} <span class="chip">Guest</span>`} · <a class="num" href="tel:${h(g.customer.mobile || '')}">${h(g.customer.mobile || '')}</a></dd>
            <dt>Why</dt><dd>${h(g.agent_reason || 'Booked together (within the daily limit)')}</dd><dt>Dates</dt><dd>${h(g.dates.join(', '))}</dd>
            ${g.hold_until && open ? `<dt>Slots held until</dt><dd>${A.dt(g.hold_until)}</dd>` : ''}${g.agent ? `<dt>Agent shown</dt><dd>${h(g.agent)}</dd>` : ''}
            ${g.decided_by ? `<dt>Decided by</dt><dd>${h(g.decided_by)} · ${A.dt(g.decided_at)}</dd>` : ''}${g.customer_note ? `<dt>Customer note</dt><dd>${h(g.customer_note)}</dd>` : ''}</dl>
          <div class="divider"></div><div class="sum-row total"><span>Total (${g.bookings.length} slots)</span><b class="num">${money(g.total)}</b></div><div class="sum-row"><span>Advance required</span><span class="num">${money(g.advance)}</span></div><div class="sum-row"><span>Paid (verified)</span><b class="num">${money(g.paid)}</b></div><div class="sum-row"><span>Due</span><span class="num">${money(g.due)}</span></div></div>
        <div class="card"><h2 style="font-size:var(--fs-h3)">All slots (${g.bookings.length})</h2>${A.table([
          ['Booking', (b) => `<a href="#/bookings/${b.id}" class="num">${h(b.reference)}</a><div class="small">${h(A.act(b.activity).name_en)} · ${h(b.units || '')}</div>`],
          ['When', (b) => `${h(b.date_label)}<div class="small num">${h(b.time_label)}</div>`],
          ['Amount', (b) => `<b class="num">${money(b.total)}</b><div class="small muted">adv ${money(b.advance)} · paid ${money(b.paid)}</div>`],
          ['Status', (b) => `${A.badge(b.booking_status)} ${A.badge(b.payment_status)}`]], g.bookings)}</div>
        ${g.payments ? `<div class="card"><h2 style="font-size:var(--fs-h3)">Payments</h2>${A.table([['Booking', (x) => `<span class="num">${h(x.reference)}</span>`], ['Method', (x) => h(x.method)], ['Amount', (x) => `<b class="num">${money(x.amount)}</b>`], ['TrxID', (x) => `<span class="num">${h(x.trx_id || '—')}</span>`], ['Status', (x) => A.badge(x.status)], ['Receipt', (x) => `<span class="num small">${h(x.receipt_no || '')}</span>`], ['When', (x) => A.dt(x.submitted_at)]], g.payments, { empty: A.empty('wallet', 'No payments yet') })}</div>` : ''}
      </div><div class="stack">
        <div class="card"><h3>Approval & payment history</h3><ul class="list">${g.history.map((x) => `<li><span class="ico-circle">${svg('log')}</span><div><b>${h(A.label(x.action.replace(/^(group|booking|payment)\./, '')))}</b> <span class="small muted">${h(x.entity === 'booking_group' ? 'request' : x.entity)}</span><div class="small muted">${h(x.actor_name || x.actor_type)} · ${A.dt(x.created_at)}${x.reason ? ' · ' + h(x.reason) : ''}</div></div></li>`).join('')}</ul></div>
      </div></div>`;
    $('#adv')?.addEventListener('click', () => A.form({ title: 'Record advance / payment', intro: `<p class="note">${svg('info')} Money you received and checked yourself (cash or a wallet payment seen on the business phone). It is split over the slots — advance first — and saved as verified with receipts. A TrxID alone never verifies a payment.</p>`,
      fields: [{ name: 'method', label: 'Method', type: 'select', options: A.meta.payment_methods.map((m) => [m.code, m.name_en]) }, { name: 'amount', label: 'Amount (৳)', type: 'money', value: short || g.due, required: true },
        { name: 'trx_id', label: 'Transaction ID (not for cash)' }, { name: 'sender_number', label: 'Sender number (optional)', type: 'tel' }, { name: 'note', label: 'Note', full: true }],
      submit: async (f) => { await api.post(`/api/admin/booking-groups/${id}/advance`, f); toast('Payment recorded'); A.reload(); } }));
    $('#ext')?.addEventListener('click', () => A.form({ title: 'Hold the slots longer', fields: [{ name: 'minutes', label: 'Extra minutes', type: 'number', value: 60, required: true }],
      submit: async (f) => { await api.post(`/api/admin/booking-groups/${id}/extend`, f); toast('Hold extended'); A.reload(); } }));
    $('#rej')?.addEventListener('click', async () => { const r = await A.reason('Reject request', { cls: 'btn-danger', text: 'Every slot of this request is released. Payments already received are refunded separately (Payments → Refunds).' }); if (r) A.act$(() => api.post(`/api/admin/booking-groups/${id}/reject`, { reason: r }), 'Request rejected'); });
    $('#apr')?.addEventListener('click', async () => { if (await A.confirm('Approve all slots?', 'Every slot is re-checked and a voucher is issued for each.', 'Approve')) A.act$(() => api.post(`/api/admin/booking-groups/${id}/approve`, {}), 'Request approved'); });
  } });

  A.page('agents', { title: 'Booking agents', perm: 'bookings.view', async render(v) {
    const d = await api.get('/api/admin/agents');
    const me = d.me;
    v.innerHTML = A.head('Booking agents', 'Customers who need an agent see the number of an agent who is online (signed in and switched on). With nobody online they see the venue phone / WhatsApp.') +
      `${me.is_agent ? `<div class="card stack"><h2 style="font-size:var(--fs-h3)">You · ${me.online ? '<span class="badge ok">Online</span>' : '<span class="badge">Offline</span>'}</h2>
        <form class="row" id="meF" novalidate><label class="switch"><input type="checkbox" name="available" ${me.available ? "checked" : ""}><span class="track"></span>Available for booking calls</label>
          <input class="input" name="phone" value="${h(me.phone || '')}" inputmode="tel" placeholder="Number customers call" aria-label="Your agent number" style="max-width:220px"><button class="btn btn-primary" type="submit">Save</button></form></div>` : ''}
      <div class="card pad-sm">${A.table([
        ['Agent', (a) => `<b>${h(a.name)}</b><div class="small muted">${h(A.label(a.role))}</div>`],
        ['Number', (a) => `<span class="num">${h(a.phone || '—')}</span>`],
        ['Status', (a) => `${a.online ? '<span class="badge ok">Online</span>' : a.available ? '<span class="badge warn">Switched on · not signed in</span>' : '<span class="badge">Offline</span>'}${a.seen_at ? `<div class="small muted">last seen ${A.dt(a.seen_at)}</div>` : ''}`],
        ['', (a) => d.can_manage ? `<button class="btn btn-sm btn-glass" type="button" data-ed="${a.id}">Edit</button>` : '']],
      d.agents, { empty: A.empty('phone', 'No booking agents yet', d.can_manage ? 'Add staff as agents below.' : 'Ask an admin to add booking agents.') })}</div>
      ${d.can_manage ? `<div class="card stack"><h3>Add or change an agent</h3><p class="small muted" style="margin:0">Any staff member can be an agent. Approving requests still needs the "approve bookings" permission; recording the advance needs "record payments".</p><button class="btn btn-primary" type="button" id="addAg">${svg('plus')} Add agent</button></div>` : ''}`;
    $('#meF')?.addEventListener('submit', (e) => { e.preventDefault(); const f = new FormData(e.target); A.act$(() => api.patch('/api/admin/agents/me', { available: f.get('available') === 'on', phone: f.get('phone') }), 'Saved'); });
    const edit = async (aid) => {
      const st = (await api.get('/api/admin/agents/staff')).staff;
      const cur = st.find((x) => x.id === aid);
      A.form({ title: cur ? `Agent: ${cur.name}` : 'Add booking agent', fields: [
        ...(cur ? [] : [{ name: 'id', label: 'Staff member', type: 'select', options: st.filter((x) => !x.is_agent).map((x) => [x.id, `${x.name} (${A.label(x.role)})`]) }]),
        { name: 'phone', label: 'Number customers call', type: 'tel', value: cur?.phone || '', required: true },
        { name: 'is_agent', label: 'Is a booking agent', type: 'select', options: [['1', 'Yes'], ['0', 'No (remove)']], value: '1' }],
        submit: async (f) => { await api.patch('/api/admin/agents/' + (cur ? aid : f.id), { phone: f.phone, is_agent: f.is_agent === '1' }); toast('Saved'); A.reload(); } });
    };
    $('#addAg')?.addEventListener('click', () => edit(null));
    $$('[data-ed]', v).forEach((b) => b.addEventListener('click', () => edit(+b.dataset.ed)));
  } });
})();

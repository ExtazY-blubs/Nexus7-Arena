'use strict';
// Dashboard, financial management (§22) and reports (§18.7, §20 O) with CSV export.
// Money rules: booking revenue = verified payments minus approved/paid refunds, dated by verification time;
// advance and balance are separate payments so nothing is counted twice; sales revenue comes only from POS sales;
// outstanding due is reported separately and is never revenue.
// Business day (§32.2): 06:00–02:59. Because Dhaka is UTC+6, date(epoch,'unixepoch') in SQLite IS the business date.
const db = require('./db');
const time = require('./time');
const { int } = require('./util');

const BD = (col) => `date(${col}, 'unixepoch')`;
const range = (from, to) => {
  const today = time.businessDate();
  const f = time.isValidDate(from) ? from : time.addDays(today, -29);
  const t = time.isValidDate(to) ? to : today;
  return f <= t ? [f, t] : [t, f];
};
const days = (f, t) => { const out = []; for (let d = f; d <= t && out.length < 400; d = time.addDays(d, 1)) out.push(d); return out; };

// ------------------------------------------------------------ revenue primitives
function bookingRevenue(f, t) {
  // Verified payments on bookings, recurring series and (separately) tournament teams.
  const pay = db.get().prepare(`SELECT ${BD('p.decided_at')} d, COALESCE(b.activity, r.activity) activity, SUM(p.amount) amt
    FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN recurring_bookings r ON r.id = p.recurring_id
    WHERE p.status = 'verified' AND p.team_id IS NULL AND ${BD('p.decided_at')} BETWEEN ? AND ? GROUP BY 1, 2`).all(f, t);
  const ref = db.get().prepare(`SELECT ${BD('rf.decided_at')} d, b.activity activity, SUM(rf.amount) amt FROM refunds rf JOIN bookings b ON b.id = rf.booking_id
    WHERE rf.status IN ('approved','paid') AND ${BD('rf.decided_at')} BETWEEN ? AND ? GROUP BY 1, 2`).all(f, t);
  return { pay, ref };
}
function tournamentRevenue(f, t) {
  const v = db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM payments WHERE status = 'verified' AND team_id IS NOT NULL AND ${BD('decided_at')} BETWEEN ? AND ?`).get(f, t).s;
  const r = db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE status IN ('approved','paid') AND team_id IS NOT NULL AND ${BD('decided_at')} BETWEEN ? AND ?`).get(f, t).s;
  return v - r;
}
const salesSum = (f, t) => db.get().prepare(`SELECT COALESCE(SUM(total),0) rev, COALESCE(SUM(cost_total),0) cost, COALESCE(SUM(discount),0) disc, COUNT(*) n FROM sales WHERE status = 'completed' AND business_date BETWEEN ? AND ?`).get(f, t);
const otherRevenue = (f, t) => db.get().prepare(`SELECT category, COALESCE(SUM(amount),0) s FROM other_revenue WHERE status = 'active' AND business_date BETWEEN ? AND ? GROUP BY category`).all(f, t);
const expensesBy = (f, t) => db.get().prepare(`SELECT category, COALESCE(SUM(amount),0) s FROM expenses WHERE status = 'active' AND business_date BETWEEN ? AND ? GROUP BY category`).all(f, t);

function outstandingDue() {
  const d = db.get();
  const b = d.prepare(`SELECT COALESCE(SUM(due_amount),0) s FROM bookings WHERE booking_status IN ('pending','on_hold','approved') AND recurring_id IS NULL`).get().s;
  const r = d.prepare(`SELECT COALESCE(SUM(MAX(total_amount - paid_amount, 0)),0) s FROM recurring_bookings WHERE status IN ('pending','approved')`).get().s;
  const tm = d.prepare(`SELECT COALESCE(SUM(MAX(fee_amount - paid_amount, 0)),0) s FROM tournament_teams WHERE status IN ('pending','approved')`).get().s;
  const pur = d.prepare(`SELECT COALESCE(SUM(total_cost - paid_amount),0) s FROM purchases`).get().s;
  return { bookings: b, recurring: r, tournaments: tm, total: b + r + tm, supplier_payable: pur };
}

function financial(from, to) {
  const [f, t] = range(from, to);
  const br = bookingRevenue(f, t);
  const byAct = {};
  for (const x of br.pay) byAct[x.activity] = (byAct[x.activity] || 0) + x.amt;
  for (const x of br.ref) byAct[x.activity] = (byAct[x.activity] || 0) - x.amt;
  const booking = Object.values(byAct).reduce((a, b) => a + b, 0);
  const s = salesSum(f, t);
  const tour = tournamentRevenue(f, t);
  const other = otherRevenue(f, t);
  const otherTotal = other.reduce((a, x) => a + x.s, 0);
  const exp = expensesBy(f, t);
  const expTotal = exp.reduce((a, x) => a + x.s, 0);
  const refunds = db.get().prepare(`SELECT COALESCE(SUM(amount),0) s FROM refunds WHERE status IN ('approved','paid') AND ${BD('decided_at')} BETWEEN ? AND ?`).get(f, t).s;
  const purchased = db.get().prepare(`SELECT COALESCE(SUM(total_cost),0) s FROM purchases WHERE purchase_date BETWEEN ? AND ?`).get(f, t).s;
  const totalRevenue = booking + s.rev + tour + otherTotal;
  const gross = totalRevenue - s.cost;
  // Daily series
  const series = days(f, t).map((d) => ({ date: d, booking: 0, sales: 0, expenses: 0 }));
  const idx = Object.fromEntries(series.map((x, i) => [x.date, i]));
  for (const x of br.pay) if (idx[x.d] != null) series[idx[x.d]].booking += x.amt;
  for (const x of br.ref) if (idx[x.d] != null) series[idx[x.d]].booking -= x.amt;
  for (const x of db.get().prepare(`SELECT business_date d, SUM(total) s FROM sales WHERE status = 'completed' AND business_date BETWEEN ? AND ? GROUP BY d`).all(f, t)) if (idx[x.d] != null) series[idx[x.d]].sales = x.s;
  for (const x of db.get().prepare(`SELECT business_date d, SUM(amount) s FROM expenses WHERE status = 'active' AND business_date BETWEEN ? AND ? GROUP BY d`).all(f, t)) if (idx[x.d] != null) series[idx[x.d]].expenses = x.s;
  const monthly = {};
  for (const x of series) { const m = x.date.slice(0, 7); monthly[m] ||= { month: m, booking: 0, sales: 0, expenses: 0 }; monthly[m].booking += x.booking; monthly[m].sales += x.sales; monthly[m].expenses += x.expenses; }
  return {
    from: f, to: t,
    revenue: { booking, sales: s.rev, tournament: tour, other: otherTotal, membership: other.find((x) => x.category === 'membership')?.s || 0, total: totalRevenue },
    booking_by_facility: byAct,
    cost_of_goods: s.cost, gross_profit: gross,
    expenses: Object.fromEntries(exp.map((x) => [x.category, x.s])), expenses_total: expTotal,
    net_profit: gross - expTotal, refunds, inventory_purchased: purchased,
    outstanding_due: outstandingDue(), daily: series, monthly: Object.values(monthly),
  };
}

// ------------------------------------------------------------ dashboard (§20.2)
function dashboard() {
  const d = db.get();
  const today = time.businessDate();
  const [ts, te] = time.businessRange(today);
  const month = today.slice(0, 7);
  const now = db.now();
  const fin = financial(today, today);
  const monthFin = financial(`${month}-01`, today);
  const actCount = d.prepare('SELECT COUNT(*) n FROM activities WHERE active = 1').get().n;
  const busyNow = d.prepare(`SELECT COUNT(DISTINCT ru.unit_id) n FROM reservation_units ru WHERE ru.active = 1 AND ru.start_at <= ? AND ru.end_at > ?`).get(now, now).n;
  const units = d.prepare('SELECT COUNT(*) n FROM resources WHERE bookable = 1 AND active = 1').get().n;
  const fin14 = financial(time.addDays(today, -13), today);
  const byFacility = d.prepare(`SELECT activity, COUNT(*) n FROM bookings WHERE booking_status IN ('approved','completed','pending') AND booking_date BETWEEN ? AND ? GROUP BY activity`).all(time.addDays(today, -29), today);
  return {
    today, sample_data: !!d.prepare('SELECT 1 FROM bookings WHERE is_sample = 1 UNION SELECT 1 FROM customers WHERE is_sample = 1 UNION SELECT 1 FROM products WHERE is_sample = 1 AND deleted_at IS NULL LIMIT 1').get(),
    kpis: {
      total_bookings: d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_status NOT IN ('expired')`).get().n,
      today_bookings: d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_date = ? AND booking_status IN ('pending','on_hold','approved','completed')`).get(today).n,
      today_revenue: fin.revenue.total,
      monthly_revenue: monthFin.revenue.total,
      pending_approvals: d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_status IN ('pending','on_hold') AND recurring_id IS NULL`).get().n
        + d.prepare(`SELECT COUNT(*) n FROM recurring_bookings WHERE status = 'pending'`).get().n,
      pending_payments: d.prepare(`SELECT COUNT(*) n FROM payments WHERE status = 'pending_verification'`).get().n,
      total_customers: d.prepare('SELECT COUNT(*) n FROM customers').get().n,
      available_facilities: actCount, units_free_now: Math.max(0, units - busyNow), units_total: units,
      active_bookings: d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_status = 'approved' AND start_at <= ? AND end_at > ?`).get(now, now).n,
      upcoming_today: d.prepare(`SELECT COUNT(*) n FROM bookings WHERE booking_status = 'approved' AND start_at > ? AND start_at < ?`).get(now, te).n,
      today_expenses: fin.expenses_total,
      items_sales_today: fin.revenue.sales,
      upcoming_tournaments: d.prepare(`SELECT COUNT(*) n FROM tournaments WHERE status IN ('registration','open','published','upcoming','active','ongoing') AND end_date >= ?`).get(today).n,
      refunds_pending: d.prepare(`SELECT COUNT(*) n FROM refunds WHERE status = 'requested'`).get().n,
      low_stock: d.prepare(`SELECT COUNT(*) n FROM products WHERE deleted_at IS NULL AND track_stock = 1 AND status <> 'hidden' AND stock_qty <= low_stock_level`).get().n,
      outstanding_due: fin.outstanding_due.total,
    },
    chart_revenue: fin14.daily,
    chart_facilities: byFacility,
    day_start: ts,
    // 30-day booking trend (by business date) for the 7 / 14 / 30-day chart.
    trend: (() => {
      const from = time.addDays(today, -59); // v8.1: 60 days, so a 30-day view can compare with the 30 days before
      const nc = {};
      for (const c of d.prepare('SELECT created_at FROM customers WHERE created_at >= ?').all(time.toEpoch(from, 0) - 86400)) { const k = time.businessDate(c.created_at); nc[k] = (nc[k] || 0) + 1; }
      const rows = d.prepare(`SELECT booking_date dt, COUNT(*) total, SUM(CASE WHEN booking_status IN ('approved','completed') THEN 1 ELSE 0 END) approved
        FROM bookings WHERE booking_status NOT IN ('expired') AND booking_date BETWEEN ? AND ? GROUP BY booking_date`).all(from, today);
      const by = Object.fromEntries(rows.map((r) => [r.dt, r]));
      const fin30 = financial(from, today);
      const rev = Object.fromEntries(fin30.daily.map((x) => [x.date, x.booking + x.sales]));
      return days(from, today).map((dt) => ({ date: dt, total: by[dt]?.total || 0, approved: by[dt]?.approved || 0, revenue: rev[dt] || 0, new_customers: nc[dt] || 0 }));
    })(),
    // v8.1 SaaS dashboard: status mix, booking funnel, top facilities / POS items, recent bookings, new customers per day.
    extra: (() => {
      const from = `${month}-01`;
      const status_mix = d.prepare(`SELECT booking_status s, COUNT(*) n FROM bookings WHERE booking_date BETWEEN ? AND ? AND booking_status <> 'expired' GROUP BY booking_status`).all(from, today);
      const f = d.prepare(`SELECT COUNT(*) requested,
          SUM(CASE WHEN EXISTS (SELECT 1 FROM payments p WHERE p.booking_id = b.id) OR b.payment_status = 'covered_by_series' THEN 1 ELSE 0 END) paid_submitted,
          SUM(CASE WHEN b.payment_status IN ('paid','partially_paid','covered_by_series') THEN 1 ELSE 0 END) verified,
          SUM(CASE WHEN b.booking_status IN ('approved','completed') THEN 1 ELSE 0 END) approved,
          SUM(CASE WHEN b.checked_in_at IS NOT NULL OR b.booking_status = 'completed' THEN 1 ELSE 0 END) checked_in
        FROM bookings b WHERE b.booking_date BETWEEN ? AND ?`).get(from, today);
      const funnel = ['requested', 'paid_submitted', 'verified', 'approved', 'checked_in'].map((k) => ({ k, n: f[k] || 0 }));
      const top_facilities = d.prepare(`SELECT b.activity code, a.name_en name, COUNT(*) bookings, COALESCE(SUM((b.end_at - b.start_at) / 60.0), 0) minutes
        FROM bookings b JOIN activities a ON a.code = b.activity WHERE b.booking_date BETWEEN ? AND ? AND b.booking_status IN ('approved','completed','pending','on_hold')
        GROUP BY b.activity ORDER BY bookings DESC`).all(from, today).map((r) => ({ ...r, hours: Math.round(r.minutes / 6) / 10, revenue: Math.max(0, (monthFin.booking_by_facility || {})[r.code] || 0) }));
      const top_items = d.prepare(`SELECT si.name, SUM(si.qty) qty, SUM(si.line_total) revenue FROM sale_items si JOIN sales s ON s.id = si.sale_id
        WHERE s.status = 'completed' AND s.business_date BETWEEN ? AND ? GROUP BY si.name ORDER BY revenue DESC LIMIT 5`).all(from, today);
      const recent = d.prepare(`SELECT id FROM bookings ORDER BY created_at DESC, id DESC LIMIT 6`).all().map((r) => r.id);
      return { from, status_mix, funnel, top_facilities, top_items, recent };
    })(),
    // Month-to-date money picture (Total Facility Revenue, Revenue Streams & Net Position).
    month: {
      from: `${month}-01`, to: today, revenue: monthFin.revenue, by_facility: monthFin.booking_by_facility,
      cogs: monthFin.cost_of_goods, sales_profit: monthFin.revenue.sales - monthFin.cost_of_goods,
      expenses: monthFin.expenses_total, net_profit: monthFin.net_profit, outstanding_due: monthFin.outstanding_due.total, refunds: monthFin.refunds,
    },
  };
}

// ------------------------------------------------------------ reports (rows + optional chart) for CSV export
const R = {};
R.bookings = (f, t) => ({
  title: 'Booking report',
  columns: ['reference', 'date', 'time', 'facility', 'area', 'customer', 'source', 'booking_status', 'payment_status', 'total', 'discount', 'paid', 'due'],
  rows: db.get().prepare(`SELECT b.*, a.name_en facility, COALESCE(c.full_name, b.guest_name) customer FROM bookings b JOIN activities a ON a.code = b.activity LEFT JOIN customers c ON c.id = b.customer_id
    WHERE b.booking_date BETWEEN ? AND ? ORDER BY b.start_at`).all(f, t).map((b) => ({ reference: b.reference, date: b.booking_date, time: `${time.fmtTime(b.start_at)}-${time.fmtTime(b.end_at)}`,
    facility: b.facility, area: b.unit_labels, customer: b.customer, source: b.source, booking_status: b.booking_status, payment_status: b.payment_status, total: b.total_amount,
    discount: b.discount_amount, paid: b.paid_amount, due: b.due_amount })),
});
R.revenue = (f, t) => { const x = financial(f, t); return { title: 'Revenue report', summary: x, columns: ['date', 'booking', 'sales', 'expenses'], rows: x.daily }; };
R.financial = (f, t) => {
  const x = financial(f, t);
  const rows = [
    ['Booking revenue', x.revenue.booking], ['Additional items sales', x.revenue.sales], ['Tournament revenue', x.revenue.tournament], ['Membership revenue', x.revenue.membership],
    ['Other revenue', x.revenue.other - x.revenue.membership], ['TOTAL REVENUE', x.revenue.total], ['Cost of goods sold', -x.cost_of_goods], ['GROSS PROFIT', x.gross_profit],
    ...Object.entries(x.expenses).map(([k, v]) => [`Expense: ${k.replace('_', ' ')}`, -v]), ['NET PROFIT', x.net_profit], ['Refunds (already netted)', x.refunds],
    ['Outstanding due (not revenue)', x.outstanding_due.total], ['Inventory purchased', x.inventory_purchased],
  ].map(([item, amount]) => ({ item, amount }));
  return { title: 'Financial report', summary: x, columns: ['item', 'amount'], rows };
};
R.customers = (f, t) => ({
  title: 'Customer report', columns: ['customer_code', 'name', 'mobile', 'status', 'joined', 'bookings', 'completed', 'spent', 'loyalty_points'],
  rows: db.get().prepare(`SELECT c.*, (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id AND b.booking_date BETWEEN ? AND ?) n,
      (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id AND b.booking_status = 'completed' AND b.booking_date BETWEEN ? AND ?) done,
      (SELECT COALESCE(SUM(paid_amount),0) FROM bookings b WHERE b.customer_id = c.id AND b.booking_date BETWEEN ? AND ?) spent,
      (SELECT COALESCE(SUM(points),0) FROM loyalty_transactions l WHERE l.customer_id = c.id) pts FROM customers c ORDER BY spent DESC`).all(f, t, f, t, f, t)
    .map((c) => ({ customer_code: c.customer_code, name: c.full_name, mobile: c.mobile, status: c.status, joined: time.parts(c.created_at).date, bookings: c.n, completed: c.done, spent: c.spent, loyalty_points: c.pts })),
});
R.facilities = (f, t) => {
  const nDays = days(f, t).length;
  const rows = db.get().prepare(`SELECT a.code, a.name_en, a.open_minute, a.close_minute, (SELECT COUNT(*) FROM resources r WHERE r.kind = a.unit_kind AND r.bookable = 1 AND r.active = 1) units,
      COUNT(b.id) bookings, COALESCE(SUM(CASE WHEN b.booking_status IN ('approved','completed') THEN (b.end_at - b.start_at) / 3600.0 END),0) hours,
      COALESCE(SUM(CASE WHEN b.booking_status IN ('approved','completed') THEN b.paid_amount END),0) collected,
      SUM(b.booking_status = 'cancelled') cancelled, SUM(b.booking_status = 'no_show') no_show
    FROM activities a LEFT JOIN bookings b ON b.activity = a.code AND b.booking_date BETWEEN ? AND ? GROUP BY a.code ORDER BY a.sort`).all(f, t)
    .map((r) => { const open = ((r.close_minute - r.open_minute) / 60) * nDays * (r.units || 1); return { facility: r.name_en, bookings: r.bookings, hours_booked: Math.round(r.hours * 10) / 10, open_hours: open, utilisation_pct: open ? Math.round((r.hours / open) * 1000) / 10 : 0, collected: r.collected, cancelled: r.cancelled || 0, no_show: r.no_show || 0 }; });
  return { title: 'Facility report', columns: ['facility', 'bookings', 'hours_booked', 'open_hours', 'utilisation_pct', 'collected', 'cancelled', 'no_show'], rows };
};
const salesGroup = (label, expr, f, t) => db.get().prepare(`SELECT ${expr} AS k, COUNT(DISTINCT s.id) invoices, SUM(i.qty) qty, SUM(i.line_total) revenue, SUM(i.unit_cost * i.qty) cost
  FROM sales s JOIN sale_items i ON i.sale_id = s.id LEFT JOIN products p ON p.id = i.product_id LEFT JOIN item_categories c ON c.id = p.category_id JOIN staff st ON st.id = s.staff_id
  WHERE s.status = 'completed' AND s.business_date BETWEEN ? AND ? GROUP BY k ORDER BY revenue DESC`).all(f, t).map((r) => ({ [label]: r.k, invoices: r.invoices, qty: r.qty, revenue: r.revenue, cost: r.cost, profit: r.revenue - r.cost }));
R.sales_daily = (f, t) => ({ title: 'Daily sales', columns: ['day', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('day', 's.business_date', f, t).sort((a, b) => a.day.localeCompare(b.day)) });
R.sales_weekly = (f, t) => ({ title: 'Weekly sales', columns: ['week', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('week', "strftime('%Y-W%W', s.business_date)", f, t).sort((a, b) => a.week.localeCompare(b.week)) });
R.sales_monthly = (f, t) => ({ title: 'Monthly sales', columns: ['month', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('month', "substr(s.business_date,1,7)", f, t).sort((a, b) => a.month.localeCompare(b.month)) });
R.sales_yearly = (f, t) => ({ title: 'Yearly sales', columns: ['year', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('year', "substr(s.business_date,1,4)", f, t) });
R.sales_products = (f, t) => ({ title: 'Product-wise sales / best sellers', columns: ['product', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('product', 'i.name', f, t) });
R.sales_categories = (f, t) => ({ title: 'Category-wise sales', columns: ['category', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('category', "COALESCE(c.name_en,'Uncategorised')", f, t) });
R.sales_staff = (f, t) => ({ title: 'Staff-wise sales', columns: ['staff', 'invoices', 'qty', 'revenue', 'cost', 'profit'], rows: salesGroup('staff', 'st.full_name', f, t) });
R.sales_methods = (f, t) => ({ title: 'Sales by payment method', columns: ['method', 'invoices', 'revenue'],
  rows: db.get().prepare(`SELECT method, COUNT(*) invoices, SUM(total) revenue FROM sales WHERE status = 'completed' AND business_date BETWEEN ? AND ? GROUP BY method ORDER BY revenue DESC`).all(f, t) });
R.sales_discounts = (f, t) => ({ title: 'Discount report (sales and bookings)', columns: ['source', 'reference', 'date', 'discount', 'detail'],
  rows: [
    ...db.get().prepare(`SELECT invoice_no ref, business_date d, discount FROM sales WHERE status = 'completed' AND discount > 0 AND business_date BETWEEN ? AND ?`).all(f, t).map((r) => ({ source: 'POS sale', reference: r.ref, date: r.d, discount: r.discount, detail: '' })),
    ...db.get().prepare(`SELECT reference ref, booking_date d, discount_amount discount, coupon_code, loyalty_points_used FROM bookings WHERE discount_amount > 0 AND booking_status NOT IN ('expired','rejected') AND booking_date BETWEEN ? AND ?`).all(f, t)
      .map((r) => ({ source: 'Booking', reference: r.ref, date: r.d, discount: r.discount, detail: [r.coupon_code && `coupon ${r.coupon_code}`, r.loyalty_points_used && `${r.loyalty_points_used} pts`].filter(Boolean).join(', ') })),
  ] });
R.payments = (f, t) => ({ title: 'Payment report', columns: ['receipt_no', 'decided', 'for', 'method', 'amount', 'trx_id', 'status', 'verified_via'],
  rows: db.get().prepare(`SELECT p.*, COALESCE(b.reference, r.code, 'Team #' || p.team_id) ref FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN recurring_bookings r ON r.id = p.recurring_id
    WHERE ${BD('COALESCE(p.decided_at, p.submitted_at)')} BETWEEN ? AND ? ORDER BY p.id`).all(f, t)
    .map((p) => ({ receipt_no: p.receipt_no || '', decided: p.decided_at ? time.parts(p.decided_at).date : '', for: p.ref, method: p.method, amount: p.amount, trx_id: p.trx_id || '', status: p.status, verified_via: p.verified_via || '' })) });
R.refunds = (f, t) => ({ title: 'Refund report', columns: ['id', 'created', 'for', 'amount', 'method', 'status', 'origin', 'reason'],
  rows: db.get().prepare(`SELECT rf.*, COALESCE(b.reference, 'Team #' || rf.team_id) ref FROM refunds rf LEFT JOIN bookings b ON b.id = rf.booking_id WHERE ${BD('rf.created_at')} BETWEEN ? AND ? ORDER BY rf.id`).all(f, t)
    .map((r) => ({ id: r.id, created: time.parts(r.created_at).date, for: r.ref, amount: r.amount, method: r.method, status: r.status, origin: r.origin, reason: r.reason })) });
R.expenses = (f, t) => ({ title: 'Expense report', columns: ['date', 'category', 'description', 'paid_to', 'method', 'amount', 'status'],
  rows: db.get().prepare(`SELECT * FROM expenses WHERE business_date BETWEEN ? AND ? ORDER BY business_date`).all(f, t).map((e) => ({ date: e.business_date, category: e.category, description: e.description, paid_to: e.paid_to || '', method: e.method || '', amount: e.amount, status: e.status })) });
R.recurring = (f, t) => ({ title: 'Recurring booking report', columns: ['code', 'customer', 'facility', 'pattern', 'from', 'to', 'sessions', 'total', 'advance', 'paid', 'status'],
  rows: db.get().prepare(`SELECT r.*, c.full_name cust, a.name_en fac FROM recurring_bookings r JOIN customers c ON c.id = r.customer_id JOIN activities a ON a.code = r.activity
    WHERE r.start_date <= ? AND r.end_date >= ? ORDER BY r.id DESC`).all(t, f).map((r) => ({ code: r.code, customer: r.cust, facility: r.fac, pattern: r.pattern, from: r.start_date, to: r.end_date, sessions: r.occurrences, total: r.total_amount, advance: r.advance_amount, paid: r.paid_amount, status: r.status })) });
R.stock = () => ({ title: 'Current stock', columns: ['product', 'sku', 'stock', 'unit', 'low_level', 'purchase_price', 'selling_price', 'stock_value', 'availability'],
  rows: db.get().prepare(`SELECT * FROM products WHERE deleted_at IS NULL ORDER BY name_en`).all().map((p) => ({ product: p.name_en, sku: p.sku || '', stock: p.stock_qty, unit: p.unit, low_level: p.low_stock_level,
    purchase_price: p.purchase_price, selling_price: p.selling_price, stock_value: p.stock_qty * p.purchase_price, availability: require('./shop').availability(p) })) });
R.loyalty = () => {
  const d = require('./discounts');
  const rows = db.get().prepare(`SELECT c.customer_code, c.full_name, c.mobile, c.email,
      COALESCE(SUM(l.points), 0) balance, COALESCE(SUM(CASE WHEN l.points > 0 AND l.kind IN ('earn','adjust','reward') THEN l.points END), 0) earned,
      COALESCE(-SUM(CASE WHEN l.kind = 'redeem' THEN l.points END), 0) redeemed
    FROM customers c LEFT JOIN loyalty_transactions l ON l.customer_id = c.id GROUP BY c.id ORDER BY balance DESC`).all();
  return { title: 'Customer loyalty points', columns: ['customer_code', 'full_name', 'mobile', 'email', 'tier', 'balance', 'earned', 'redeemed'],
    rows: rows.map((r) => ({ ...r, tier: d.tierOf(r.balance).name_en })) };
};
R.tournaments = (f, t) => ({ title: 'Tournament report', columns: ['code', 'name', 'sport', 'status', 'teams', 'fee', 'collected', 'prize'],
  rows: db.get().prepare(`SELECT t.*, (SELECT COUNT(*) FROM tournament_teams x WHERE x.tournament_id = t.id AND x.status = 'approved') teams,
      (SELECT COALESCE(SUM(paid_amount),0) FROM tournament_teams x WHERE x.tournament_id = t.id) collected FROM tournaments t WHERE t.start_date <= ? AND t.end_date >= ? ORDER BY t.start_date`).all(t, f)
    .map((x) => ({ code: x.code, name: x.name_en, sport: x.sport, status: x.status, teams: x.teams, fee: x.registration_fee, collected: x.collected, prize: x.prize_money })) });

const TYPES = Object.keys(R);
function run(type, from, to) {
  if (!R[type]) return null;
  const [f, t] = range(from, to);
  return { type, from: f, to: t, ...R[type](f, t) };
}

function csv(report) {
  const esc = (v) => { if (typeof v === 'number') return String(v); const s = v == null ? '' : String(v); return /[",\n]/.test(s) || /^[=+\-@]/.test(s) ? `"${(/^[=+\-@]/.test(s) ? "'" : '') + s.replace(/"/g, '""')}"` : s; };
  const lines = [report.columns.join(',')];
  for (const r of report.rows) lines.push(report.columns.map((c) => esc(r[c])).join(','));
  return '﻿' + lines.join('\r\n') + '\r\n';
}

module.exports = { financial, dashboard, outstandingDue, run, csv, TYPES, range, days, int };

'use strict';
// Launch check (v8.26.2): least privilege through direct API calls. Every built-in role is signed in through the normal
// staff sign-in and tries every money and admin action; the server must allow exactly what the role's configured
// permissions allow (src/permissions.js DEFAULT_ROLES) and answer 403 to everything else. Also: sign-out and an expired
// session end access at once, the hidden admin door stays shut, and a customer only reaches their own records.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db } = T;
const { DEFAULT_ROLES, ALL } = require('../src/permissions');

// [label, method, url, body, permissions needed (all of)] — ids that do not exist, so an allowed call changes nothing
const ACTIONS = [
  ['dashboard', 'GET', '/api/admin/overview', undefined, ['overview.view']],
  ['bookings list', 'GET', '/api/admin/bookings', undefined, ['bookings.view']],
  ['approve booking', 'POST', '/api/admin/bookings/999999/status', { to: 'approved' }, ['bookings.approve']],
  ['cancel booking', 'POST', '/api/admin/bookings/999999/status', { to: 'cancelled' }, ['bookings.cancel']],
  ['reschedule', 'POST', '/api/admin/bookings/999999/reschedule', { reason: 'SAMPLE' }, ['bookings.reschedule']],
  ['create booking', 'POST', '/api/admin/bookings', { activity: 'nope' }, ['bookings.create']],
  ['verify payment', 'POST', '/api/admin/payments/999999/decide', { decision: 'verified' }, ['payments.view', 'payments.verify']],
  ['reject payment', 'POST', '/api/admin/payments/999999/decide', { decision: 'rejected', reason: 'SAMPLE reason' }, ['payments.view', 'payments.reject']],
  ['record cash', 'POST', '/api/admin/bookings/999999/payments', { method: 'cash', amount: 1 }, ['payments.record']],
  ['create refund', 'POST', '/api/admin/bookings/999999/refunds', { amount: 1, method: 'cash', reason: 'SAMPLE' }, ['refunds.request']],
  ['approve refund', 'POST', '/api/admin/refunds/999999/approve', {}, ['refunds.approve']],
  ['confirm cancellation', 'POST', '/api/admin/cancellations/999999/confirm', {}, ['bookings.cancel']],
  ['refund completed', 'POST', '/api/admin/cancellations/999999/refunded', {}, ['refunds.approve']],
  ['payments list', 'GET', '/api/admin/payments', undefined, ['payments.view']],
  ['refunds list', 'GET', '/api/admin/refunds', undefined, ['payments.view']],
  ['finance summary', 'GET', '/api/admin/finance/summary', undefined, ['finance.view']],
  ['bookings report', 'GET', '/api/admin/reports/bookings', undefined, ['reports.view']],
  ['payments report', 'GET', '/api/admin/reports/payments', undefined, ['reports.view', 'payments.view']],
  ['financial report', 'GET', '/api/admin/reports/financial', undefined, ['reports.view', 'finance.view']],
  ['CSV export', 'GET', '/api/admin/reports/bookings?format=csv', undefined, ['reports.view', 'reports.export']],
  ['customers', 'GET', '/api/admin/customers', undefined, ['customers.view']],
  ['staff list', 'GET', '/api/admin/staff', undefined, ['staff.view']],
  ['add staff', 'POST', '/api/admin/staff', {}, ['staff.edit']],
  ['roles edit', 'POST', '/api/admin/roles', {}, ['roles.manage']],
  ['settings view', 'GET', '/api/admin/settings', undefined, ['settings.view']],
  ['settings edit', 'PATCH', '/api/admin/settings', {}, ['settings.edit']],
  ['audit log', 'GET', '/api/admin/audit', undefined, ['audit.view']],
  ['expenses add', 'POST', '/api/admin/expenses', {}, ['expenses.edit']],
];
const ROLES = Object.keys(DEFAULT_ROLES);
const can = (role, need) => role === 'super_admin' || need.every((p) => DEFAULT_ROLES[role].perms.includes(p));

const staff = {};
before(async () => {
  await T.start();
  for (const r of ROLES) staff[r] = await T.newStaff(r, `launch_${r}`);
});
after(() => T.stop());

test('every role can do exactly what its permissions allow (direct API calls)', async () => {
  const wrong = [];
  for (const role of ROLES) {
    for (const [label, method, url, body, need] of ACTIONS) {
      const r = await staff[role].req(method, url, body);
      const allowed = r.status !== 403 && r.status !== 401;
      if (allowed !== can(role, need)) wrong.push(`${role} · ${label}: HTTP ${r.status} (${r.data && r.data.error}), expected ${can(role, need) ? 'allowed' : '403'}`);
      if (r.status >= 500) wrong.push(`${role} · ${label}: server error ${r.status}`);
    }
  }
  assert.deepEqual(wrong, [], wrong.join('\n'));
});

test('least privilege spot checks (by role description)', () => {
  const p = (r) => DEFAULT_ROLES[r].perms;
  assert.ok(!p('counter_staff').some((x) => /^(bookings|payments|refunds|customers|finance|reports)\./.test(x)), 'counter staff: orders only');
  assert.ok(!p('gate_checker').some((x) => /^(payments|refunds|customers|finance)\./.test(x)), 'gate checker: no money or customer data');
  assert.ok(p('viewer').every((x) => /\.view$/.test(x)), 'viewer: read only');
  assert.ok(!p('booking_staff').includes('bookings.approve') && !p('booking_staff').includes('payments.verify') && !p('booking_staff').includes('refunds.approve'), 'booking staff cannot approve, verify or refund');
  assert.ok(!p('manager').includes('payments.verify') && !p('manager').includes('refunds.approve'), 'manager cannot verify payments or approve refunds');
  assert.ok(!p('admin').includes('roles.manage') && !p('admin').includes('security.manage'), 'admin cannot change roles or security');
  assert.equal(new Set(ALL).size, ALL.length);
});

test('sign-out and session expiry end staff and customer access at once; the admin door stays hidden', async () => {
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'admin_login:%'`).run(); // the real sign-in limiter (10 / 15 min per IP)
  const s = await T.newStaff('admin', 'launch_expiry');
  assert.equal((await s.get('/api/admin/overview')).status, 200);
  assert.equal((await s.post('/api/admin/auth/logout', {})).status, 200);
  assert.ok([401, 404].includes((await s.get('/api/admin/overview')).status), 'signed out: no access');

  const s2 = await T.newStaff('admin', 'launch_expiry2');
  db.get().prepare(`UPDATE sessions SET expires_at = ? WHERE subject_type = 'staff' AND subject_id = (SELECT id FROM staff WHERE username = 'launch_expiry2')`).run(db.now() - 1);
  assert.ok([401, 404].includes((await s2.get('/api/admin/overview')).status), 'expired staff session: no access');

  const c = await T.newCustomer();
  assert.equal((await c.get('/api/me/bookings')).status, 200);
  db.get().prepare(`UPDATE sessions SET expires_at = ? WHERE subject_type = 'customer' AND subject_id = (SELECT id FROM customers WHERE mobile = ?)`).run(db.now() - 1, c.mobile);
  assert.equal((await c.get('/api/me/bookings')).status, 401, 'expired customer session: sign in again');
  const c2 = await T.newCustomer();
  assert.equal((await c2.post('/api/auth/logout', {})).status, 200);
  assert.equal((await c2.get('/api/me/bookings')).status, 401);

  // a browser that never opened the staff sign-in does not even see the admin
  const stranger = new T.Client();
  assert.equal((await stranger.get('/api/admin/overview')).status, 404);
  assert.equal((await stranger.get('/admin/')).status, 404);
});

test('customers only reach their own bookings, payments and refunds', async () => {
  const [a, b] = [await T.newCustomer(), await T.newCustomer()];
  const r = await a.post('/api/bookings', { activity: 'badminton', date: T.day(5), start_minute: T.H(7), duration_minutes: 60, unit_code: 'badminton_court_1' });
  assert.equal(r.status, 201);
  const ref = r.data.booking.reference;
  for (const [m, u] of [['GET', `/api/bookings/${ref}`], ['POST', `/api/bookings/${ref}/cancel`], ['POST', `/api/bookings/${ref}/refund-request`]]) {
    assert.equal((await b.req(m, u, m === 'POST' ? {} : undefined)).status, 404, `${m} ${u} by another customer`);
  }
  const mine = (await b.get('/api/me/bookings')).data;
  assert.ok(!JSON.stringify(mine).includes(ref));
  const pay = (await b.get('/api/me/payments')).data;
  assert.ok(!JSON.stringify(pay).includes(ref));
});

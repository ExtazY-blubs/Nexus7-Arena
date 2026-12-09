'use strict';
// v8.1 regression tests: voucher PDF with 20-character IDs and very long names (one page, rows never overlap), profile
// updates with partial / missing / invalid fields for customers AND staff (own record only), dashboard extras + money
// hiding, singular / plural labels, and the Rules page's Bangla text + auto-scroll controls.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const { PassThrough } = require('stream');
const T = require('./helpers/setup');
const { db, day } = T;

before(async () => { await T.start(); });
after(() => T.stop());

const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let owner;
const getOwner = async () => (owner = owner || await T.newStaff('super_admin'));

async function renderPdf(b, v) {
  const out = new PassThrough(); out.setHeader = () => {};
  const chunks = []; out.on('data', (c) => chunks.push(c));
  const done = new Promise((r) => out.on('end', r));
  const trace = [];
  await require('../src/voucherView').pdf(out, b, v, { trace });
  await done;
  return { buf: Buffer.concat(chunks), trace };
}

test('voucher PDF: 20-character voucher / booking IDs and very long names stay on ONE page, no overlapping rows', async () => {
  const o = await getOwner();
  const long = 'Muhammad Abdur Rahman Chowdhury Talukder Siddiqui Bhuiyan Mozumder (SAMPLE long-name test)';
  const r = await o.post('/api/admin/bookings', { activity: 'football', date: day(4), start_minute: 10 * 60, duration_minutes: 120, customer_name: long, customer_mobile: '01812345670', approve: true, payment: { method: 'cash', amount: 2000 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const id = r.data.booking.id;
  db.get().prepare('UPDATE vouchers SET voucher_no = ? WHERE booking_id = ?').run('N7-VCH-20261203-0001', id);
  db.get().prepare('UPDATE bookings SET reference = ?, unit_labels = ?, guest_name = COALESCE(guest_name, ?) WHERE id = ?')
    .run('N7-BKG-20261203-0001', 'Full turf — Football Field A + Football Field B + Mini Bar Zone North + Mini Bar Zone South (SAMPLE)', long, id);
  const b = db.get().prepare('SELECT * FROM bookings WHERE id = ?').get(id);
  if (b.customer_id) db.get().prepare('UPDATE customers SET full_name = ? WHERE id = ?').run(long, b.customer_id);
  const v = db.get().prepare('SELECT * FROM vouchers WHERE booking_id = ?').get(id);
  assert.equal(v.voucher_no.length, 20); assert.equal(b.reference.length, 20);
  const { buf, trace } = await renderPdf(b, v);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.equal((buf.toString('latin1').match(/\/Type \/Page\b/g) || []).length, 1, 'voucher must be exactly one page');
  assert.ok(trace.length >= 18, 'every row, the QR, terms and footer are traced');
  for (let i = 1; i < trace.length; i++) assert.ok(trace[i].top >= trace[i - 1].bottom - 0.01, `"${trace[i].label}" (y ${trace[i].top}) overlaps "${trace[i - 1].label}" (ends ${trace[i - 1].bottom})`);
  const name = trace.find((x) => x.label === 'Customer');
  assert.ok(name.bottom - name.top > 30, 'a long customer name wraps onto more lines and its row grows with it');
  assert.ok(trace[trace.length - 1].bottom <= 842, 'everything fits on A4');
});

test('customer profile: partial updates keep the other fields; missing / invalid fields are rejected with a field message', async () => {
  const c = await T.newCustomer();
  let r = await c.patch('/api/me/profile', { address: 'House 7, Road 3, Joydebpur, Gazipur', bio: 'Football on Fridays (SAMPLE)' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const name = r.data.customer.full_name;
  r = await c.patch('/api/me/profile', { date_of_birth: '1998-04-12' });
  assert.equal(r.data.customer.address, 'House 7, Road 3, Joydebpur, Gazipur', 'address kept when only the date of birth is sent');
  assert.equal(r.data.customer.full_name, name); assert.equal(r.data.customer.date_of_birth, '1998-04-12');
  for (const [body, field] of [[{ email: 'not-an-email' }, 'email'], [{ date_of_birth: '2099-01-01' }, 'date_of_birth'], [{ date_of_birth: '1998-02-30' }, 'date_of_birth'], [{ full_name: 'A' }, 'full_name']]) {
    const x = await c.patch('/api/me/profile', body);
    assert.equal(x.status, 400, JSON.stringify(body)); assert.ok(x.data.fields && x.data.fields[field], `field message for ${field}`);
  }
  r = await c.patch('/api/me/profile', { address: '' });
  assert.equal(r.data.customer.address, null, 'an empty optional field is removed');
  r = await c.patch('/api/me/profile', { address: 'x'.repeat(260) });
  assert.equal(r.data.customer.address.length, 200, 'address is capped at 200 characters');
  const ov = await c.get('/api/me/overview');
  assert.equal(typeof ov.data.active_vouchers, 'number', 'profile passes strip gets an active voucher count');
});

test('staff profile: own record only, partial updates, validation, no role escalation, e-mail change needs re-confirming', async () => {
  const me = await T.newStaff('booking_staff');
  const other = await T.newStaff('booking_staff');
  let r = await me.patch('/api/admin/me/profile', { department: 'Front desk', branch: 'Joydebpur' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.staff.department, 'Front desk'); assert.match(r.data.staff.staff_code, /^N7-STF-\d{4}$/);
  r = await me.patch('/api/admin/me/profile', { mobile: '01712345678' });
  assert.equal(r.data.staff.department, 'Front desk', 'department kept when only the phone is sent');
  for (const [body, field] of [[{ mobile: '12345' }, 'mobile'], [{ email: 'nope' }, 'email'], [{ department: 'x'.repeat(80) }, 'department'], [{ role: 'super_admin' }, 'role']]) {
    const x = await me.patch('/api/admin/me/profile', body);
    assert.equal(x.status, 400, JSON.stringify(body)); assert.ok(x.data.fields && x.data.fields[field], `field message for ${field}`);
  }
  const meId = (await me.get('/api/admin/auth/me')).data.staff.id;
  assert.equal(db.get().prepare('SELECT role FROM staff WHERE id = ?').get(meId).role, 'booking_staff', 'role never changes from the profile');
  db.get().prepare('UPDATE staff SET email = ?, email_verified_at = ? WHERE id = ?').run('desk.one@gmail.com', db.now(), meId);
  r = await me.patch('/api/admin/me/profile', { email: 'desk.new@gmail.com' });
  assert.equal(r.status, 200); assert.equal(r.data.staff.email_verified, false, 'a new e-mail must be confirmed again');
  const otherId = (await other.get('/api/admin/auth/me')).data.staff.id;
  db.get().prepare('UPDATE staff SET email = ? WHERE id = ?').run('desk.two@gmail.com', otherId);
  assert.equal((await me.patch('/api/admin/me/profile', { email: 'desk.two@gmail.com' })).status, 409, 'another staff member\'s e-mail is refused');
  r = await me.patch('/api/admin/me/profile', { branch: '' });
  assert.equal(r.data.staff.branch, null);
  const rec = (await me.get('/api/admin/me/records')).data;
  assert.ok(Array.isArray(rec.shifts) && Array.isArray(rec.checkins) && rec.activity.length > 0);
  const actors = db.get().prepare(`SELECT DISTINCT actor_id FROM audit_logs WHERE actor_type = 'staff' AND action = 'staff.profile_update'`).all().map((x) => x.actor_id);
  assert.ok(actors.includes(meId)); assert.ok(rec.activity.every((a) => a.action), 'own actions listed');
  const otherRec = (await other.get('/api/admin/me/records')).data;
  assert.ok(!otherRec.activity.some((a) => a.action === 'staff.profile_update' && a.entity_id === String(meId)), 'nobody sees another staff member\'s history');
});

test('dashboard extras: 60-day trend with new customers, funnel never grows, money hidden from roles without money access', async () => {
  const o = await getOwner();
  const d = (await o.get('/api/admin/overview')).data;
  assert.equal(d.trend.length, 60); assert.ok(d.trend.every((r) => typeof r.new_customers === 'number'));
  assert.deepEqual(d.extra.funnel.map((s) => s.k), ['requested', 'paid_submitted', 'verified', 'approved', 'checked_in']);
  assert.ok(d.extra.funnel.every((s) => s.n <= d.extra.funnel[0].n), 'no stage is bigger than the requests');
  assert.ok(Array.isArray(d.recent) && d.recent.length <= 6);
  // A staff member who may see the dashboard but not payments or finance (own switches override the role).
  const desk = await T.newStaff('booking_staff');
  const deskId = (await desk.get('/api/admin/auth/me')).data.staff.id;
  const ins = db.get().prepare('INSERT OR REPLACE INTO staff_permissions(staff_id, perm, allow, set_at) VALUES (?, ?, ?, ?)');
  for (const [perm, allow] of [['overview.view', 1], ['payments.view', 0], ['finance.view', 0]]) ins.run(deskId, perm, allow, db.now());
  require('../src/permissions').invalidate();
  const dd = await desk.get('/api/admin/overview');
  assert.equal(dd.status, 200, JSON.stringify(dd.data));
  assert.equal(dd.data.kpis.today_revenue, undefined);
  assert.deepEqual(dd.data.extra.top_items, []);
  assert.ok(dd.data.extra.top_facilities.every((f) => f.revenue === undefined), 'no revenue per facility without money access');
});

test('dashboard labels: singular / plural ("1 booking", "2 bookings")', () => {
  const src = read('public/assets/js/app.js');
  const fn = src.match(/ {2}function plural\([\s\S]*?\n {2}\}\n/);
  assert.ok(fn, 'NX7.plural exists');
  const plural = new Function('num', fn[0] + 'return plural;')(String);
  assert.equal(plural(1, 'booking'), '1 booking'); assert.equal(plural(2, 'booking'), '2 bookings'); assert.equal(plural(0, 'booking'), '0 bookings');
  assert.equal(plural(1, 'day'), '1 day'); assert.equal(plural(14, 'day'), '14 days');
  assert.equal(plural(3, 'facility'), '3 facilities'); assert.equal(plural(2, 'class'), '2 classes'); assert.equal(plural(2, 'person', 'people'), '2 people');
  assert.equal(plural(5, 'booking', null, { num: false }), 'bookings');
  const dash = read('public/admin/admin-ops.js');
  const start = dash.indexOf("A.page('', { title: 'Dashboard'"), end = dash.indexOf('// =============================================================== B. Booking Management');
  const body = dash.slice(start, end);
  assert.ok(!/\$\{[^}]+\} bookings\b/.test(body), 'no hard-coded "N bookings" left in the dashboard');
  assert.ok(!/booking\$\{[^}]*=== 1 \? '' : 's'\}/.test(body), 'old ad-hoc plural removed');
});

test('Rules page: every rules line has Bangla, and the auto-scroll has an accessible Pause / Play control', () => {
  const sandbox = { window: {} }; vm.runInNewContext(read('public/assets/js/i18n.js'), sandbox);
  const { en, bn } = sandbox.window.NX7_I18N;
  const keys = ['rules_title', 'rules_booking', 'rules_hold', 'rules_advance', 'rules_approval', 'rules_trx', 'rules_voucher', 'rules_cancel', 'rules_multi', 'rules_hand_cash', 'rules_conduct', 'rules_conduct1', 'rules_conduct2', 'rules_conduct3', 'rules_autoscroll', 'pause', 'play'];
  for (const k of keys) { assert.ok(en[k], `English for ${k}`); assert.match(bn[k] || '', /[ঀ-৿]/, `Bangla for ${k}`); }
  const js = read('public/assets/js/rules.js');
  assert.match(js, /id="rulesPlay"[^>]*aria-pressed/); assert.match(js, /aria-controls="rulesBox"/);
  assert.match(js, /reducedMotion\(\)/, 'auto-scroll respects Reduce animations');
  assert.ok(!/\son[a-z]+=/.test(js), 'no inline event handlers');
});

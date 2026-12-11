'use strict';
// Admin: customers, recurring bookings, tournaments, player community, discounts, coupons, loyalty, vouchers.
const express = require('express');
const db = require('../db');
const time = require('../time');
const auth = require('../auth');
const bookings = require('../bookings');
const payments = require('../payments');
const recurring = require('../recurring');
const tournaments = require('../tournaments');
const community = require('../community');
const discounts = require('../discounts');
const vouchers = require('../vouchers');
const audit = require('../audit');
const notify = require('../notify');
const { fail, str, int, normMobile, normEmail, randomToken, sha256 } = require('../util');

const router = express.Router();
const P = auth.requirePerm;
const actor = (req) => ({ type: 'staff', id: req.staff.id });

// ---------------------------------------------------------------- customers (§20 D)
router.get('/customers/all', P('customers.view'), (req, res) => {
  const q = str(req.query.q, 60), st = String(req.query.status || '');
  const s = `%${q}%`;
  const rows = db.get().prepare(`SELECT c.id, c.customer_code, c.full_name, c.mobile, c.email, c.status, c.block_reason, c.created_at, c.last_login_at, c.mobile_verified_at, c.email_verified_at, c.is_sample,
      c.password_hash IS NOT NULL AS has_login,
      (SELECT COUNT(*) FROM bookings b WHERE b.customer_id = c.id) AS bookings,
      (SELECT COALESCE(SUM(paid_amount),0) FROM bookings b WHERE b.customer_id = c.id) AS spent,
      (SELECT COALESCE(SUM(due_amount),0) FROM bookings b WHERE b.customer_id = c.id AND b.booking_status IN ('pending','on_hold','approved')) AS due,
      (SELECT COALESCE(SUM(points),0) FROM loyalty_transactions l WHERE l.customer_id = c.id) AS points
    FROM customers c WHERE (c.full_name LIKE ? OR c.mobile LIKE ? OR c.customer_code LIKE ? OR COALESCE(c.email,'') LIKE ?) ${st ? 'AND c.status = ?' : ''}
    ORDER BY c.id DESC LIMIT 300`).all(s, s, s, s, ...(st ? [st] : []));
  const discounts = require('../discounts');
  for (const r of rows) { const t = discounts.tierOf(r.points); r.tier = t.code; r.tier_name = t.name_en; }
  const tierCounts = Object.fromEntries(discounts.tiers().map((t) => [t.code, rows.filter((r) => r.tier === t.code).length]));
  const tier = String(req.query.tier || '');
  res.json({ customers: tier ? rows.filter((r) => r.tier === tier) : rows, tiers: discounts.tiers(), tier_counts: tierCounts });
});

router.get('/customers/guests', P('customers.view'), (req, res) => {
  const rows = db.get().prepare(`SELECT guest_mobile AS mobile, MAX(guest_name) AS name, COUNT(*) AS bookings, MAX(guest_verified) AS verified, COALESCE(SUM(paid_amount),0) AS spent, MAX(created_at) AS last_at,
      (SELECT id FROM customers c WHERE c.mobile = b.guest_mobile) AS customer_id
    FROM bookings b WHERE customer_id IS NULL GROUP BY guest_mobile ORDER BY last_at DESC LIMIT 300`).all();
  res.json({ guests: rows });
});

router.get('/customers/:id', P('customers.view'), (req, res) => {
  const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(req.params.id));
  if (!c) fail(404, 'not_found', 'Customer not found.');
  delete c.password_hash;
  const bks = db.get().prepare('SELECT * FROM bookings WHERE customer_id = ? ORDER BY start_at DESC LIMIT 100').all(c.id).map((b) => ({ ...bookings.publicView(b), id: b.id }));
  res.json({
    customer: c, bookings: bks,
    recurring: db.get().prepare('SELECT id, code, activity, status, total_amount, paid_amount, occurrences, start_date, end_date FROM recurring_bookings WHERE customer_id = ? ORDER BY id DESC').all(c.id),
    payments: auth.can(req, 'payments.view') ? db.get().prepare(`SELECT p.*, COALESCE(b.reference, r.code) ref FROM payments p LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN recurring_bookings r ON r.id = p.recurring_id
      WHERE b.customer_id = ? OR r.customer_id = ? ORDER BY p.id DESC LIMIT 100`).all(c.id, c.id) : null,
    loyalty: { balance: discounts.balance(c.id), history: discounts.loyaltyHistory(c.id, 50) },
    profile: community.profile(c.id),
    guest_bookings: db.get().prepare('SELECT reference, booking_date, booking_status FROM bookings WHERE customer_id IS NULL AND guest_mobile = ?').all(c.mobile),
    summary: db.get().prepare(`SELECT COUNT(*) total, SUM(booking_status='completed') completed, SUM(booking_status='cancelled') cancelled, SUM(booking_status='no_show') no_show,
      COALESCE(SUM(paid_amount),0) spent FROM bookings WHERE customer_id = ?`).get(c.id),
  });
});

router.patch('/customers/:id', P('customers.edit'), (req, res) => {
  const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(req.params.id));
  if (!c) fail(404, 'not_found', 'Customer not found.');
  const b = req.body || {};
  const n = { full_name: b.full_name !== undefined ? str(b.full_name, 80) : c.full_name, email: b.email !== undefined ? normEmail(b.email) : c.email,
    mobile: b.mobile !== undefined ? normMobile(b.mobile) : c.mobile, staff_note: b.staff_note !== undefined ? (str(b.staff_note, 500) || null) : c.staff_note };
  if (n.full_name.length < 2) fail(400, 'validation', 'Enter the name.', { fields: { full_name: 'Required.' } });
  if (n.email === undefined) fail(400, 'validation', 'Invalid email.', { fields: { email: 'Invalid.' } });
  if (!n.mobile) fail(400, 'validation', 'Invalid mobile.', { fields: { mobile: 'Invalid.' } });
  if (n.mobile !== c.mobile && db.get().prepare('SELECT 1 FROM customers WHERE mobile = ? AND id <> ?').get(n.mobile, c.id)) fail(409, 'validation', 'Mobile used by another customer.', { fields: { mobile: 'Already used.' } });
  if (n.email && db.get().prepare('SELECT 1 FROM customers WHERE email = ? AND id <> ?').get(n.email, c.id)) fail(409, 'validation', 'Email used by another customer.', { fields: { email: 'Already used.' } });
  db.get().prepare('UPDATE customers SET full_name = ?, email = ?, mobile = ?, staff_note = ?, mobile_verified_at = CASE WHEN ? <> mobile THEN NULL ELSE mobile_verified_at END WHERE id = ?')
    .run(n.full_name, n.email, n.mobile, n.staff_note, n.mobile, c.id);
  audit.log(actor(req), 'customer.update', 'customer', c.id, { full_name: c.full_name, email: c.email, mobile: c.mobile }, n, null, req.ip);
  res.json({ ok: true });
});

router.post('/customers/:id/status', P('customers.block'), (req, res) => {
  const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(req.params.id));
  if (!c) fail(404, 'not_found', 'Customer not found.');
  const to = req.body?.status === 'blocked' ? 'blocked' : 'active';
  const reason = str(req.body?.reason, 300);
  if (to === 'blocked' && !reason) fail(400, 'reason_required', 'Please give a reason.');
  db.get().prepare('UPDATE customers SET status = ?, block_reason = ? WHERE id = ?').run(to, to === 'blocked' ? reason : null, c.id);
  if (to === 'blocked') db.get().prepare(`DELETE FROM sessions WHERE subject_type = 'customer' AND subject_id = ?`).run(c.id);
  audit.log(actor(req), `customer.${to === 'blocked' ? 'block' : 'unblock'}`, 'customer', c.id, { status: c.status }, { status: to }, reason, req.ip);
  res.json({ ok: true });
});

router.post('/customers/:id/verify', P('customers.edit'), (req, res) => {
  const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(req.params.id));
  if (!c) fail(404, 'not_found', 'Customer not found.');
  const what = req.body?.what === 'email' ? 'email_verified_at' : 'mobile_verified_at';
  if (what === 'email_verified_at' && !c.email) fail(409, 'no_email', 'This customer has no email.');
  db.get().prepare(`UPDATE customers SET ${what} = ? WHERE id = ?`).run(req.body?.verified === false ? null : db.now(), c.id);
  audit.log(actor(req), 'customer.verify', 'customer', c.id, null, { [what]: req.body?.verified !== false }, 'Verified in person by staff', req.ip);
  res.json({ ok: true });
});

/** Password reset link made by staff (works without any SMS/email provider: staff hand it to the customer). */
router.post('/customers/:id/reset-link', P('customers.edit'), (req, res) => {
  const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(req.params.id));
  if (!c) fail(404, 'not_found', 'Customer not found.');
  const token = randomToken(24);
  db.get().prepare('INSERT INTO password_resets(token_hash, subject_type, subject_id, created_by, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(sha256(token), 'customer', c.id, `staff:${req.staff.id}`, db.now(), db.now() + 86400);
  audit.log(actor(req), 'customer.reset_link', 'customer', c.id, null, null, null, req.ip);
  res.json({ link: `/login.html#reset=${token}`, expires_in_hours: 24 });
});

router.post('/customers/:id/points', P('loyalty.manage'), (req, res) => {
  const c = db.get().prepare('SELECT id FROM customers WHERE id = ?').get(int(req.params.id));
  if (!c) fail(404, 'not_found', 'Customer not found.');
  const pts = int(req.body?.points), note = str(req.body?.note, 200);
  if (!pts) fail(400, 'validation', 'Enter points (negative to deduct).');
  if (!note) fail(400, 'reason_required', 'Please give a reason.');
  if (discounts.balance(c.id) + pts < 0) fail(409, 'validation', 'Balance cannot go below zero.');
  discounts.addPoints(c.id, pts, 'adjust', { note, staffId: req.staff.id });
  audit.log(actor(req), 'loyalty.adjust', 'customer', c.id, null, { points: pts }, note, req.ip);
  notify.toCustomer(c.id, 'loyalty_update', 'Loyalty points updated', 'লয়্যালটি পয়েন্ট আপডেট', `${pts > 0 ? '+' : ''}${pts} points: ${note}`, null, '/account/#/loyalty');
  res.json({ balance: discounts.balance(c.id) });
});

// ---------------------------------------------------------------- recurring (§20 F)
router.get('/recurring', P('recurring.view'), (req, res) => {
  const st = String(req.query.status || '');
  const rows = db.get().prepare(`SELECT r.*, c.full_name AS customer_name, c.mobile AS customer_mobile FROM recurring_bookings r JOIN customers c ON c.id = r.customer_id
    ${st ? 'WHERE r.status = ?' : ''} ORDER BY r.id DESC LIMIT 300`).all(...(st ? [st] : []));
  res.json({ series: rows.map((r) => ({ ...recurring.view(r, { staff: true }), customer_name: r.customer_name, customer_mobile: r.customer_mobile, sessions: undefined })) });
});
router.get('/recurring/:id', P('recurring.view'), (req, res) => {
  const r = recurring.byId(int(req.params.id));
  if (!r) fail(404, 'not_found', 'Series not found.');
  const c = db.get().prepare('SELECT id, full_name, mobile, customer_code FROM customers WHERE id = ?').get(r.customer_id);
  res.json({ series: recurring.view(r, { staff: true }), customer: c, payments: auth.can(req, 'payments.view') ? payments.forPayable('recurring', r.id) : null });
});
router.post('/recurring/preview', P('recurring.manage'), (req, res) => res.json(recurring.preview(req.body || {}, { isStaff: true })));
router.post('/recurring', P('recurring.manage'), (req, res) => {
  const c = db.get().prepare('SELECT * FROM customers WHERE id = ?').get(int(req.body?.customer_id));
  if (!c) fail(400, 'validation', 'Choose a customer.');
  const s = recurring.create(req.body || {}, { customerId: c.id, actor: actor(req), ip: req.ip, staffId: req.staff.id });
  res.status(201).json({ series: recurring.view(s, { staff: true }) });
});
router.post('/recurring/:id/:action', P('recurring.manage'), (req, res, next) => {
  if (!['approve', 'reject', 'cancel'].includes(req.params.action)) return next();
  res.json(recurring.decide(int(req.params.id), req.params.action, { staff: req.staff, reason: str(req.body?.reason, 300) || null, ip: req.ip }));
});
router.post('/recurring/:id/advance', P('recurring.manage'), (req, res) => res.json({ series: recurring.setAdvance(int(req.params.id), req.body?.amount, { staff: req.staff, ip: req.ip }) }));
router.post('/recurring/:id/clear-request', P('recurring.manage'), (req, res) => {
  db.get().prepare('UPDATE recurring_bookings SET change_request = NULL, updated_at = ? WHERE id = ?').run(db.now(), int(req.params.id));
  audit.log(actor(req), 'recurring.change_request_done', 'recurring', int(req.params.id), null, null, str(req.body?.note, 300) || null, req.ip);
  res.json({ ok: true });
});
router.post('/recurring/:id/payments', P('payments.record'), (req, res) => {
  const p = payments.recordFor('recurring', int(req.params.id), req.body || {}, { staff: req.staff, ip: req.ip });
  res.status(201).json({ payment: p, series: recurring.view(recurring.byId(int(req.params.id)), { staff: true }) });
});

// ---------------------------------------------------------------- tournaments (§20 I)
router.get('/tournaments', P('tournaments.view'), (req, res) => res.json({ tournaments: tournaments.list({ includeDraft: true }) }));
router.get('/tournaments/:id', P('tournaments.view'), (req, res) => {
  const t = tournaments.byId(int(req.params.id));
  if (!t) fail(404, 'not_found', 'Tournament not found.');
  const v = tournaments.publicView(t, { staff: true });
  v.event_state = tournaments.eventState(t); // v8.25 what players see (dates), apart from the stored status
  Object.assign(v, tournaments.regState(t));
  if (auth.can(req, 'payments.view')) for (const tm of v.teams) tm.payments = payments.forPayable('team', tm.id);
  res.json({ tournament: v });
});
router.post('/tournaments', P('tournaments.manage'), (req, res) => res.status(201).json({ tournament: tournaments.create(req.body || {}, { staff: req.staff, ip: req.ip }) }));
router.patch('/tournaments/:id', P('tournaments.manage'), (req, res) => res.json({ tournament: tournaments.update(int(req.params.id), req.body || {}, { staff: req.staff, ip: req.ip }) }));
router.post('/tournaments/:id/status', P('tournaments.manage'), (req, res) => res.json({ tournament: tournaments.setStatus(int(req.params.id), String(req.body?.status || ''), { staff: req.staff, reason: str(req.body?.reason, 300), ip: req.ip }) }));
router.post('/tournaments/:id/teams', P('tournaments.manage'), (req, res) => res.status(201).json({ team: tournaments.registerTeam(int(req.params.id), req.body || {}, { staff: req.staff, ip: req.ip }) }));
router.post('/tournaments/teams/:teamId/status', P('tournaments.manage'), (req, res) => res.json({ team: tournaments.decideTeam(int(req.params.teamId), String(req.body?.status || ''), { staff: req.staff, reason: str(req.body?.reason, 300), ip: req.ip }) }));
router.post('/tournaments/teams/:teamId/payments', P('payments.record'), (req, res) => res.status(201).json({ payment: payments.recordFor('team', int(req.params.teamId), req.body || {}, { staff: req.staff, ip: req.ip }) }));
router.post('/tournaments/teams/:teamId/refund', P('refunds.request'), (req, res) => res.status(201).json({ refund_id: payments.teamRefund(int(req.params.teamId), req.body || {}, { staff: req.staff, canApprove: auth.can(req, 'refunds.approve'), ip: req.ip }) }));
router.post('/tournaments/players/:pid/goals', P('tournaments.manage'), (req, res) => { tournaments.setPlayerGoals(int(req.params.pid), req.body?.goals, { staff: req.staff, ip: req.ip }); res.json({ ok: true }); });
router.post('/tournaments/:id/fixtures', P('tournaments.manage'), (req, res) => res.json({ matches: tournaments.generateFixtures(int(req.params.id), { staff: req.staff, ip: req.ip, shuffle: req.body?.shuffle !== false }) }));
router.post('/tournaments/matches/:mid/schedule', P('tournaments.manage'), (req, res) => res.json({ match: tournaments.scheduleMatch(int(req.params.mid), req.body || {}, { staff: req.staff, ip: req.ip }) }));
router.post('/tournaments/matches/:mid/result', P('tournaments.manage'), (req, res) => res.json({ match: tournaments.recordResult(int(req.params.mid), req.body || {}, { staff: req.staff, ip: req.ip }) }));
router.post('/tournaments/:id/winner', P('tournaments.manage'), (req, res) => res.json({ tournament: tournaments.announceWinner(int(req.params.id), req.body?.team_id, req.body?.note, { staff: req.staff, ip: req.ip }) }));

// ---------------------------------------------------------------- player community (§20 J)
router.get('/community/requests', P('community.view'), (req, res) => res.json({ requests: community.listRequests({ staff: true, includeClosed: true }) }));
router.post('/community/requests/:id/:action', P('community.moderate'), (req, res, next) => {
  if (!['hide', 'approve', 'close', 'reopen'].includes(req.params.action)) return next(); community.moderate(int(req.params.id), req.params.action, str(req.body?.reason, 300), req.staff, req.ip); res.json({ ok: true }); });
router.get('/community/posts', P('community.view'), (req, res) => res.json({ posts: require('../social').staffPosts({ status: str(req.query.status, 20) }) }));
router.patch('/community/posts/:id', P('community.moderate'), (req, res) => res.json(require('../social').staffEditPost(req.staff, req.params.id, req.body || {}, req.ip)));
router.get('/community/comments', P('community.view'), (req, res) => res.json({ comments: require('../social').staffComments({ postId: req.query.post, status: str(req.query.status, 20) }) }));
router.post('/community/comments/:id/moderate', P('community.moderate'), (req, res) => res.json(require('../social').moderateComment(req.staff, req.params.id, str(req.body?.action, 10), req.body?.reason, req.ip)));
router.get('/community/reports', P('community.view'), (req, res) => res.json({ reports: require('../social').staffReports({ status: str(req.query.status, 20) }) }));
router.post('/community/reports/:id', P('community.moderate'), (req, res) => res.json(require('../social').handleReport(req.staff, req.params.id, str(req.body?.action, 10), req.body?.note, req.ip)));
router.post('/community/posts/:id/moderate', P('community.moderate'), (req, res) => res.json(require('../social').moderatePost(req.staff, req.params.id, str(req.body?.action, 10), req.body?.reason, req.ip)));
router.get('/community/profiles', P('community.view'), (req, res) => res.json({ profiles: community.staffProfiles() }));
router.post('/community/profiles/:cid/visibility', P('community.moderate'), (req, res) => { community.moderateProfile(int(req.params.cid), !!req.body?.hide, req.staff, req.ip); res.json({ ok: true }); });
router.get('/community/ratings', P('community.view'), (req, res) => res.json({ enabled: !!require('../settings').get('player_ratings_enabled'), ratings: community.ratings() }));
router.post('/community/ratings/:id/status', P('community.moderate'), (req, res) => { community.setRatingStatus(int(req.params.id), String(req.body?.status), req.staff, req.ip); res.json({ ok: true }); });

// ---------------------------------------------------------------- discounts, coupons, loyalty (§20 K)
function discountInput(b) {
  const v = {
    name: str(b.name, 80), kind: str(b.kind, 20), value_type: b.value_type === 'fixed' ? 'fixed' : 'percent', value: int(b.value),
    activity: str(b.activity, 40) || null, customer_id: int(b.customer_id) || null, tournament_id: int(b.tournament_id) || null,
    min_amount: int(b.min_amount) || 0, max_discount: int(b.max_discount) || null, valid_from: str(b.valid_from, 10) || null, valid_to: str(b.valid_to, 10) || null,
    active: b.active === false ? 0 : 1,
  };
  const e = {};
  if (v.name.length < 2) e.name = 'Enter a name.';
  if (!['percentage', 'fixed', 'occasion', 'customer', 'tournament', 'loyalty_reward'].includes(v.kind)) e.kind = 'Choose a type.';
  if (v.value == null || v.value < 0 || (v.value_type === 'percent' && v.value > 100)) e.value = 'Enter a valid value.';
  if (v.kind === 'customer' && !v.customer_id) e.customer_id = 'Choose a customer.';
  for (const k of ['valid_from', 'valid_to']) if (v[k] && !time.isValidDate(v[k])) e[k] = 'Invalid date.';
  if (Object.keys(e).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: e });
  return v;
}
router.get('/discounts', P('discounts.view'), (req, res) => res.json({
  discounts: db.get().prepare('SELECT d.*, c.full_name AS customer_name FROM discounts d LEFT JOIN customers c ON c.id = d.customer_id ORDER BY d.active DESC, d.id DESC').all(),
  coupons: db.get().prepare(`SELECT c.*, (SELECT COUNT(*) FROM coupon_redemptions r WHERE r.coupon_id = c.id AND r.status = 'active') AS used, (SELECT COALESCE(SUM(amount),0) FROM coupon_redemptions r WHERE r.coupon_id = c.id AND r.status = 'active') AS given FROM coupons c ORDER BY c.active DESC, c.id DESC`).all(),
  rewards: db.get().prepare('SELECT * FROM loyalty_rewards ORDER BY active DESC, points_cost').all(),
  loyalty: { totals: db.get().prepare(`SELECT COALESCE(SUM(CASE WHEN points > 0 THEN points END),0) earned, COALESCE(-SUM(CASE WHEN points < 0 THEN points END),0) used, COALESCE(SUM(points),0) outstanding FROM loyalty_transactions`).get(),
    recent: db.get().prepare('SELECT l.*, c.full_name FROM loyalty_transactions l JOIN customers c ON c.id = l.customer_id ORDER BY l.id DESC LIMIT 100').all() },
}));
router.post('/discounts', P('discounts.manage'), (req, res) => {
  const v = discountInput(req.body || {}); const t = db.now();
  const id = db.get().prepare(`INSERT INTO discounts(name, kind, value_type, value, activity, customer_id, tournament_id, min_amount, max_discount, valid_from, valid_to, active, created_at, updated_at)
    VALUES (@name, @kind, @value_type, @value, @activity, @customer_id, @tournament_id, @min_amount, @max_discount, @valid_from, @valid_to, @active, @t, @t)`).run({ ...v, t }).lastInsertRowid;
  audit.log(actor(req), 'discount.create', 'discount', id, null, v, null, req.ip);
  res.status(201).json({ id });
});
router.patch('/discounts/:id', P('discounts.manage'), (req, res) => {
  const old = db.get().prepare('SELECT * FROM discounts WHERE id = ?').get(int(req.params.id));
  if (!old) fail(404, 'not_found', 'Discount not found.');
  const v = discountInput({ ...old, ...req.body });
  db.get().prepare(`UPDATE discounts SET name=@name, kind=@kind, value_type=@value_type, value=@value, activity=@activity, customer_id=@customer_id, tournament_id=@tournament_id, min_amount=@min_amount,
    max_discount=@max_discount, valid_from=@valid_from, valid_to=@valid_to, active=@active, is_sample=0, updated_at=@t WHERE id=@id`).run({ ...v, t: db.now(), id: old.id }); // v8.28.2 show_public is a coupon column, not a discount one
  audit.log(actor(req), 'discount.update', 'discount', old.id, old, v, null, req.ip);
  res.json({ ok: true });
});
function couponInput(b) {
  const v = { code: str(b.code, 30).toUpperCase().replace(/\s+/g, ''), description: str(b.description, 200) || null, value_type: b.value_type === 'fixed' ? 'fixed' : 'percent', value: int(b.value),
    activity: str(b.activity, 40) || null, min_amount: int(b.min_amount) || 0, max_discount: int(b.max_discount) || null, max_uses: int(b.max_uses) || null,
    per_customer_limit: int(b.per_customer_limit) ?? 1, valid_from: str(b.valid_from, 10) || null, valid_to: str(b.valid_to, 10) || null, active: b.active === false ? 0 : 1, show_public: b.show_public === true || b.show_public === 1 || b.show_public === 'on' ? 1 : 0 };
  const e = {};
  if (!/^[A-Z0-9_-]{3,30}$/.test(v.code)) e.code = '3–30 letters or numbers.';
  if (!v.value || v.value < 1 || (v.value_type === 'percent' && v.value > 100)) e.value = 'Enter a valid value.';
  if (Object.keys(e).length) fail(400, 'validation', 'Please fix the highlighted fields.', { fields: e });
  return v;
}
router.post('/coupons', P('discounts.manage'), (req, res) => {
  const v = couponInput(req.body || {}); const t = db.now();
  try {
    const id = db.get().prepare(`INSERT INTO coupons(code, description, value_type, value, activity, min_amount, max_discount, max_uses, per_customer_limit, valid_from, valid_to, active, show_public, created_at, updated_at)
      VALUES (@code, @description, @value_type, @value, @activity, @min_amount, @max_discount, @max_uses, @per_customer_limit, @valid_from, @valid_to, @active, @show_public, @t, @t)`).run({ ...v, t }).lastInsertRowid;
    audit.log(actor(req), 'coupon.create', 'coupon', id, null, v, null, req.ip);
    res.status(201).json({ id });
  } catch (e) { if (String(e.message).includes('UNIQUE')) fail(409, 'validation', 'That code exists.', { fields: { code: 'Already exists.' } }); throw e; }
});
router.patch('/coupons/:id', P('discounts.manage'), (req, res) => {
  const old = db.get().prepare('SELECT * FROM coupons WHERE id = ?').get(int(req.params.id));
  if (!old) fail(404, 'not_found', 'Coupon not found.');
  const v = couponInput({ ...old, ...req.body });
  db.get().prepare(`UPDATE coupons SET code=@code, description=@description, value_type=@value_type, value=@value, activity=@activity, min_amount=@min_amount, max_discount=@max_discount, max_uses=@max_uses,
    per_customer_limit=@per_customer_limit, valid_from=@valid_from, valid_to=@valid_to, active=@active, show_public=@show_public, is_sample=0, updated_at=@t WHERE id=@id`).run({ ...v, t: db.now(), id: old.id }); // v8.28.2 the Offers switch is saved
  audit.log(actor(req), 'coupon.update', 'coupon', old.id, old, v, null, req.ip);
  res.json({ ok: true });
});
router.post('/rewards', P('loyalty.manage'), (req, res) => {
  const b = req.body || {};
  const v = { name_en: str(b.name_en, 80), name_bn: str(b.name_bn, 80) || null, points_cost: int(b.points_cost), reward_type: ['booking_credit', 'product', 'other'].includes(b.reward_type) ? b.reward_type : 'other', value: int(b.value) || 0, active: b.active === false ? 0 : 1 };
  if (v.name_en.length < 2 || !v.points_cost || v.points_cost < 1) fail(400, 'validation', 'Enter a name and points cost.');
  const id = b.id ? (db.get().prepare('UPDATE loyalty_rewards SET name_en=@name_en, name_bn=@name_bn, points_cost=@points_cost, reward_type=@reward_type, value=@value, active=@active WHERE id=@id').run({ ...v, id: int(b.id) }), int(b.id))
    : db.get().prepare('INSERT INTO loyalty_rewards(name_en, name_bn, points_cost, reward_type, value, active, created_at) VALUES (@name_en, @name_bn, @points_cost, @reward_type, @value, @active, @t)').run({ ...v, t: db.now() }).lastInsertRowid;
  audit.log(actor(req), 'reward.save', 'loyalty_reward', id, null, v, null, req.ip);
  res.json({ id });
});
/** Staff give a reward at the counter: deducts points (append-only ledger). */
router.post('/rewards/:id/redeem', P('loyalty.manage'), (req, res) => {
  const r = db.get().prepare('SELECT * FROM loyalty_rewards WHERE id = ? AND active = 1').get(int(req.params.id));
  const cid = int(req.body?.customer_id);
  if (!r) fail(404, 'not_found', 'Reward not found.');
  if (discounts.balance(cid) < r.points_cost) fail(409, 'not_enough_points', 'The customer does not have enough points.');
  discounts.addPoints(cid, -r.points_cost, 'reward', { note: `Reward: ${r.name_en}`, staffId: req.staff.id });
  audit.log(actor(req), 'loyalty.reward', 'customer', cid, null, { reward: r.name_en, points: r.points_cost }, null, req.ip);
  res.json({ balance: discounts.balance(cid) });
});

// ---------------------------------------------------------------- vouchers manage (§20 G)
// Only cancel / reissue belong here; anything else (e.g. /vouchers/checkin/:token) goes on to its own route and permission.
router.post('/vouchers/:bookingId/:action', (req, res, next) => (['cancel', 'reissue'].includes(req.params.action) ? next() : next('route')), P('vouchers.manage'), (req, res, next) => {
  if (!['cancel', 'reissue'].includes(req.params.action)) return next();
  const b = bookings.byId(int(req.params.bookingId));
  if (!b) fail(404, 'not_found', 'Booking not found.');
  const reason = str(req.body?.reason, 300);
  if (!reason) fail(400, 'reason_required', 'Please give a reason.');
  db.immediate(() => {
    if (req.params.action === 'cancel') vouchers.cancelForBooking(b.id, actor(req));
    else {
      if (b.booking_status !== 'approved') fail(409, 'not_approved', 'Only approved bookings have a valid voucher.');
      const v = vouchers.byBooking(b.id);
      if (v) db.get().prepare(`UPDATE vouchers SET qr_token = ?, status = 'approved', updated_at = ? WHERE id = ?`).run(randomToken(18), db.now(), v.id);
      else vouchers.issueForBooking(b, actor(req));
    }
    audit.log(actor(req), `voucher.${req.params.action}`, 'booking', b.id, null, null, reason, req.ip);
  });
  res.json({ ok: true });
});

// ---------------------------------------------------------------- broadcast notifications (§20 N)
router.post('/notifications/broadcast', P('notifications.manage'), (req, res) => {
  const title = str(req.body?.title_en, 100), body = str(req.body?.body_en, 500);
  if (title.length < 3 || body.length < 3) fail(400, 'validation', 'Enter a title and message.');
  const target = String(req.body?.target || 'all');
  let ids = [];
  if (target === 'all') ids = db.get().prepare(`SELECT id FROM customers WHERE status = 'active'`).all().map((r) => r.id);
  else if (target === 'upcoming') ids = db.get().prepare(`SELECT DISTINCT customer_id id FROM bookings WHERE customer_id IS NOT NULL AND booking_status = 'approved' AND start_at > ?`).all(db.now()).map((r) => r.id);
  else if (target === 'due') ids = db.get().prepare(`SELECT DISTINCT customer_id id FROM bookings WHERE customer_id IS NOT NULL AND due_amount > 0 AND booking_status IN ('pending','approved')`).all().map((r) => r.id);
  for (const id of ids) notify.toCustomer(id, 'broadcast', title, str(req.body?.title_bn, 100) || title, body, str(req.body?.body_bn, 500) || body, str(req.body?.link, 200) || '/account/');
  audit.log(actor(req), 'notification.broadcast', 'notification', null, null, { target, recipients: ids.length, title }, null, req.ip);
  res.json({ recipients: ids.length });
});

module.exports = router;

'use strict';
// Customer panel API (/api/me, Blueprint §6). Every query is scoped to req.customer.id.
// No admin revenue, expenses, staff or business reports are ever exposed here.
const express = require('express');
const db = require('../db');
const auth = require('../auth');
const bookings = require('../bookings');
const payments = require('../payments');
const vouchers = require('../vouchers');
const recurring = require('../recurring');
const tournaments = require('../tournaments');
const community = require('../community');
const discounts = require('../discounts');
const media = require('../media');
const settings = require('../settings');
const audit = require('../audit');
const { fail, str, normEmail, int, asyncH } = require('../util');
const { customerPublic } = require('./authRoutes');
const social = require('../social');

const router = express.Router();
router.use(auth.requireCustomer);
const raw = express.raw({ type: () => true, limit: '12mb' });

const v = (b) => bookings.publicView(b);

router.get('/overview', (req, res) => {
  bookings.expireStale();
  const id = req.customer.id;
  const t = db.now();
  const d = db.get();
  res.json({
    customer: customerPublic(req.customer), sessions: require('../gate').mine(id), server_now: t,
    active_vouchers: d.prepare(`SELECT COUNT(*) n FROM vouchers v JOIN bookings b ON b.id = v.booking_id WHERE b.customer_id = ? AND v.status = 'approved' AND b.end_at > ?`).get(id, t).n,
    upcoming: d.prepare(`SELECT * FROM bookings WHERE customer_id = ? AND booking_status = 'approved' AND start_at > ? ORDER BY start_at LIMIT 5`).all(id, t).map(v),
    active: d.prepare(`SELECT * FROM bookings WHERE customer_id = ? AND booking_status = 'approved' AND start_at <= ? AND end_at > ? ORDER BY start_at`).all(id, t, t).map(v),
    pending: d.prepare(`SELECT * FROM bookings WHERE customer_id = ? AND booking_status IN ('pending','on_hold') ORDER BY start_at LIMIT 5`).all(id).map(v),
    pending_payment: d.prepare(`SELECT * FROM bookings WHERE customer_id = ? AND booking_status IN ('pending','on_hold','approved') AND due_amount > 0 AND recurring_id IS NULL ORDER BY start_at LIMIT 5`).all(id).map(v),
    history: d.prepare(`SELECT * FROM bookings WHERE customer_id = ? AND (booking_status IN ('completed','cancelled','rejected','expired','no_show') OR end_at <= ?) ORDER BY start_at DESC LIMIT 5`).all(id, t).map(v),
    vouchers: d.prepare(`SELECT v.voucher_no, b.* FROM vouchers v JOIN bookings b ON b.id = v.booking_id WHERE b.customer_id = ? ORDER BY v.id DESC LIMIT 3`).all(id)
      .map((b) => ({ voucher_no: b.voucher_no, status: vouchers.effectiveStatus(vouchers.byBooking(b.id), b), booking: v(b) })),
    due_total: d.prepare(`SELECT COALESCE(SUM(due_amount),0) s FROM bookings WHERE customer_id = ? AND booking_status IN ('pending','on_hold','approved') AND recurring_id IS NULL`).get(id).s,
    loyalty: { enabled: !!settings.get('loyalty_enabled'), balance: discounts.balance(id), tier: discounts.tierOf(discounts.balance(id)) },
    tournaments: d.prepare(`SELECT tt.id, tt.name AS team, tt.status, tt.payment_status, t.name_en, t.code, t.start_date, t.status AS tournament_status FROM tournament_teams tt JOIN tournaments t ON t.id = tt.tournament_id
      WHERE tt.captain_customer_id = ? ORDER BY t.start_date DESC LIMIT 3`).all(id),
    unread: d.prepare(`SELECT COUNT(*) c FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? AND read_at IS NULL`).get(id).c,
    notifications: d.prepare(`SELECT id, title_en, title_bn, body_en, body_bn, link, read_at, created_at FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? ORDER BY id DESC LIMIT 4`).all(id),
    stats: d.prepare(`SELECT COUNT(*) total, SUM(booking_status = 'completed') completed, COALESCE(SUM(paid_amount),0) spent FROM bookings WHERE customer_id = ?`).get(id),
    recurring: d.prepare(`SELECT COUNT(*) n FROM recurring_bookings WHERE customer_id = ? AND status IN ('pending','approved')`).get(id).n,
    unread_chat: social.unreadChat(id), pending_friends: social.pendingFriends(id),
    team_bookings: d.prepare(`SELECT b.* FROM booking_team_members m JOIN bookings b ON b.id = m.booking_id WHERE m.customer_id = ? AND b.booking_status IN ('pending','on_hold','approved') AND b.end_at > ? ORDER BY b.start_at LIMIT 5`).all(id, t)
      .map((b) => ({ reference: b.reference, activity: b.activity, start_at: b.start_at, end_at: b.end_at, status: b.booking_status, owner: social.card(social.playerRow(b.customer_id))?.name || '' })),
  });
});

router.get('/bookings', (req, res) => {
  bookings.expireStale();
  const tab = String(req.query.tab || 'upcoming');
  const t = db.now();
  const where = {
    upcoming: `booking_status = 'approved' AND end_at > ${t}`,
    pending: `booking_status IN ('pending','on_hold')`,
    history: `(booking_status IN ('completed','cancelled','rejected','expired','no_show') OR (booking_status = 'approved' AND end_at <= ${t}))`,
    all: '1=1',
  }[tab];
  if (!where) fail(400, 'bad_tab', 'Unknown list.');
  const page = Math.max(1, int(req.query.page) || 1);
  const rows = db.get().prepare(`SELECT * FROM bookings WHERE customer_id = ? AND ${where} ORDER BY start_at ${tab === 'history' || tab === 'all' ? 'DESC' : 'ASC'} LIMIT 21 OFFSET ?`).all(req.customer.id, (page - 1) * 20);
  const rv = require('../reviews');
  res.json({ bookings: rows.slice(0, 20).map((b) => {
    const out = v(b);
    const r = rv.byBooking(b.id);
    out.review = r ? { rating: r.rating, comment: r.comment, status: r.status } : null;
    out.can_review = !r && b.booking_status === 'completed';
    out.team_members = social.bookingTeam(b.id);
    return out;
  }), has_more: rows.length > 20, page });
});

router.get('/payments', (req, res) => {
  const rows = db.get().prepare(`SELECT p.*, COALESCE(b.reference, r.code, 'Team ' || tt.name) AS reference FROM payments p
    LEFT JOIN bookings b ON b.id = p.booking_id LEFT JOIN recurring_bookings r ON r.id = p.recurring_id LEFT JOIN tournament_teams tt ON tt.id = p.team_id
    WHERE b.customer_id = ? OR r.customer_id = ? OR tt.captain_customer_id = ? ORDER BY p.id DESC LIMIT 200`).all(req.customer.id, req.customer.id, req.customer.id);
  const refunds = db.get().prepare(`SELECT rf.amount, rf.status, rf.reason, rf.created_at, b.reference FROM refunds rf JOIN bookings b ON b.id = rf.booking_id WHERE b.customer_id = ? ORDER BY rf.id DESC`).all(req.customer.id);
  const due = db.get().prepare(`SELECT * FROM bookings WHERE customer_id = ? AND booking_status IN ('pending','on_hold','approved') AND due_amount > 0 AND recurring_id IS NULL ORDER BY start_at`).all(req.customer.id).map(v);
  res.json({ payments: rows.map((p) => ({ reference: p.reference, ...payments.customerView(p) })), refunds, due });
});

router.get('/vouchers', (req, res) => {
  const rows = db.get().prepare(`SELECT v.*, b.id AS bid FROM vouchers v JOIN bookings b ON b.id = v.booking_id WHERE b.customer_id = ? ORDER BY b.start_at DESC LIMIT 200`).all(req.customer.id);
  res.json({ vouchers: rows.map((x) => { const b = bookings.byId(x.bid); return { voucher_no: x.voucher_no, status: vouchers.effectiveStatus(x, b), issued_at: x.issued_at, used_at: x.used_at, valid_until: b.end_at, booking: v(b) }; }) });
});

router.get('/notifications', (req, res) => {
  const rows = db.get().prepare(`SELECT id, event, title_en, title_bn, body_en, body_bn, link, channel, delivery_status, read_at, created_at
    FROM notifications WHERE recipient_type = 'customer' AND recipient_id = ? ORDER BY id DESC LIMIT 200`).all(req.customer.id);
  res.json({ notifications: rows });
});
router.post('/notifications/read', (req, res) => {
  const id = int(req.body?.id);
  if (id) db.get().prepare(`UPDATE notifications SET read_at = ? WHERE id = ? AND recipient_type = 'customer' AND recipient_id = ? AND read_at IS NULL`).run(db.now(), id, req.customer.id);
  else db.get().prepare(`UPDATE notifications SET read_at = ? WHERE recipient_type = 'customer' AND recipient_id = ? AND read_at IS NULL`).run(db.now(), req.customer.id);
  res.json({ ok: true });
});

router.post('/reviews', (req, res) => {
  const r = require('../reviews').create(req.customer, req.body || {}, req.ip);
  res.status(201).json({ review: { rating: r.rating, comment: r.comment, status: r.status } });
});

router.patch('/profile', (req, res) => {
  const b = req.body || {};
  const c = req.customer;
  const next = { full_name: c.full_name, email: c.email, language: c.language, date_of_birth: c.date_of_birth || null, address: c.address || null, bio: c.bio || null };
  if (b.full_name !== undefined) { const n = str(b.full_name, 80); if (n.length < 2) fail(400, 'validation', 'Enter your full name.', { fields: { full_name: 'Required.' } }); next.full_name = n; }
  if (b.email !== undefined) { const e = normEmail(b.email); if (e === undefined) fail(400, 'validation', 'Invalid email.', { fields: { email: 'Invalid email.' } }); next.email = e; }
  if (b.language !== undefined) next.language = b.language === 'bn' ? 'bn' : 'en';
  // v7.8 optional details: date of birth (a real past date, age 5–110), address (200), bio (300). Empty = removed.
  if (b.date_of_birth !== undefined) {
    const v = String(b.date_of_birth || '').trim();
    if (!v) next.date_of_birth = null;
    else {
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v); const dt = m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
      const age = dt ? (Date.now() - dt.getTime()) / 31557600000 : -1;
      if (!dt || dt.toISOString().slice(0, 10) !== v || age < 5 || age > 110) fail(400, 'validation', 'Enter a real date of birth.', { fields: { date_of_birth: 'Invalid date.' } });
      next.date_of_birth = v;
    }
  }
  if (b.address !== undefined) next.address = str(b.address, 200) || null;
  if (b.bio !== undefined) next.bio = str(b.bio, 300) || null;
  if (next.email && next.email !== c.email && db.get().prepare('SELECT 1 FROM customers WHERE email = ? AND id <> ?').get(next.email, c.id)) fail(409, 'validation', 'That email is used by another account.', { fields: { email: 'Already used.' } });
  db.get().prepare('UPDATE customers SET full_name = ?, email = ?, language = ?, date_of_birth = ?, address = ?, bio = ?, email_verified_at = CASE WHEN ? IS NOT email THEN NULL ELSE email_verified_at END WHERE id = ?')
    .run(next.full_name, next.email, next.language, next.date_of_birth, next.address, next.bio, next.email, c.id);
  audit.log({ type: 'customer', id: c.id }, 'customer.profile_update', 'customer', c.id, { full_name: c.full_name, email: c.email, language: c.language, date_of_birth: c.date_of_birth || null, address: c.address || null, bio: c.bio || null }, next, null, req.ip);
  res.json({ customer: customerPublic(db.get().prepare('SELECT * FROM customers WHERE id = ?').get(c.id)) });
});

/** Profile photo (optional, §7). Square-cropped WebP. */
router.post('/profile/photo', raw, asyncH(async (req, res) => {
  let crop = null; try { crop = req.headers['x-crop'] ? JSON.parse(req.headers['x-crop']) : null; } catch { crop = null; }
  const out = await media.processImage(req.body, { crop, aspect: '1:1', maxWidth: 480, prefix: 'avatar' });
  const src = `${out.base}-${out.sizes[out.sizes.length - 1]}.webp`;
  db.get().prepare('UPDATE customers SET photo = ? WHERE id = ?').run(src, req.customer.id);
  db.get().prepare('UPDATE player_profiles SET photo = ? WHERE customer_id = ?').run(src, req.customer.id);
  res.json({ photo: src });
}));
router.delete('/profile/photo', (req, res) => {
  db.get().prepare('UPDATE customers SET photo = NULL WHERE id = ?').run(req.customer.id);
  res.json({ ok: true });
});

router.get('/summary', (req, res) => {
  const r = db.get().prepare(`SELECT COUNT(*) total,
      SUM(booking_status = 'completed') completed, SUM(booking_status = 'cancelled') cancelled,
      COALESCE(SUM(paid_amount),0) spent, COALESCE(SUM(CASE WHEN booking_status IN ('pending','on_hold','approved') THEN due_amount END),0) due
    FROM bookings WHERE customer_id = ?`).get(req.customer.id);
  res.json(r);
});

// ---------------------------------------------------------------- recurring (§10)
router.get('/recurring', (req, res) => {
  res.json({ series: db.get().prepare('SELECT * FROM recurring_bookings WHERE customer_id = ? ORDER BY id DESC').all(req.customer.id).map((s) => recurring.view(s)),
    min_advance_slots: settings.get('recurring_min_advance_slots'), enabled: !!settings.get('recurring_enabled') });
});
router.get('/recurring/:code', (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  res.json({ series: recurring.view(s), payments: payments.forPayable('recurring', s.id).map(payments.customerView), payment_methods: payments.publicMethods() });
});
router.post('/recurring', rlRecurring(), (req, res) => {
  const s = recurring.create(req.body || {}, { customerId: req.customer.id, actor: { type: 'customer', id: req.customer.id }, ip: req.ip });
  res.status(201).json({ series: recurring.view(s) });
});
router.post('/recurring/:code/payments', (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  const p = payments.submitFor('recurring', s.id, req.body || {}, { actor: { type: 'customer', id: req.customer.id }, source: 'customer', ip: req.ip });
  res.status(201).json({ payment: payments.customerView(p), series: recurring.view(recurring.byId(s.id)) });
});
router.post('/recurring/:code/payments/:pid/screenshot', raw, asyncH(async (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  res.status(201).json(await require('../paymentProofs').attach(int(req.params.pid), { col: 'recurring_id', id: s.id }, req.body, { actor: { type: 'customer', id: req.customer.id }, ip: req.ip }));
}));
router.post('/recurring/:code/cancel', (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  res.json({ results: recurring.cancelByCustomer(s.id, req.customer.id, str(req.body?.reason, 200), req.ip), series: recurring.view(recurring.byId(s.id)) });
});
// v8.2 cancel chosen dates (72-hour rule per date) and the master voucher (web + PDF)
router.post('/recurring/:code/cancel-dates', (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  const results = recurring.cancelDates(s.id, req.customer.id, req.body?.refs, { reason: str(req.body?.reason, 200), ip: req.ip });
  res.json({ results, series: recurring.view(recurring.byId(s.id)) });
});
router.get('/recurring/:code/voucher', require('../util').asyncH(async (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  res.json(await require('../voucherView').seriesDataWithQr(s));
}));
router.get('/recurring/:code/voucher.pdf', async (req, res, next) => {
  try {
    const s = recurring.byCode(req.params.code);
    if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
    await require('../voucherView').seriesPdf(res, s);
  } catch (e) { next(e); }
});
router.post('/recurring/:code/change', (req, res) => {
  const s = recurring.byCode(req.params.code);
  if (!s || s.customer_id !== req.customer.id) fail(404, 'not_found', 'Not found.');
  res.json({ series: recurring.view(recurring.requestChange(s.id, req.customer.id, req.body?.request)) });
});
function rlRecurring() { return require('../ratelimit').perIp('recurring_create', 10, 3600); }

// ---------------------------------------------------------------- player profile & community (§15)
// ---------------------------------------------------------------- v6.0 social: players, friends, chat, posts
const rlSocial = (name, n, win) => require('../ratelimit').perIp(name, n, win);
router.get('/players/search', rlSocial('player_search', 120, 600), (req, res) => res.json({ players: social.searchPlayers(req.customer.id, { q: req.query.q, sport: req.query.sport }) }));
router.get('/friends', (req, res) => res.json(social.listFriends(req.customer)));
router.post('/friends/request', (req, res) => res.json(social.requestFriend(req.customer, req.body?.player_id)));
router.post('/friends/:id/respond', (req, res) => res.json(social.respond(req.customer, req.params.id, req.body?.accept === true)));
router.delete('/friends/:id', (req, res) => res.json(social.removeFriend(req.customer, req.params.id)));
router.get('/chat/:friendId', (req, res) => res.json(social.listMessages(req.customer, req.params.friendId, { before: req.query.before })));
router.post('/chat/:friendId', (req, res) => res.status(201).json({ message: social.sendMessage(req.customer, req.params.friendId, req.body || {}) }));
router.post('/chat/:friendId/read', (req, res) => res.json(social.markRead(req.customer, req.params.friendId)));
// Device notifications (game reminder 30 minutes before, chat, booking updates) — v6.1
const push = require('../push');
router.get('/push', (req, res) => res.json({ devices: push.count(req.customer.id) }));
router.post('/push/subscribe', rlSocial('push_sub', 30, 3600), (req, res) => res.json(push.subscribe(req.customer.id, req.body?.subscription, req.headers['user-agent'])));
router.post('/push/unsubscribe', (req, res) => res.json(push.unsubscribe(req.customer.id, req.body?.endpoint)));
router.post('/push/test', rlSocial('push_test', 10, 3600), (req, res) => res.json({ devices: push.toCustomer(req.customer.id, { title: 'Nexus7 Arena', body: req.customer.language === 'bn' ? 'নোটিফিকেশন চালু আছে। খেলার ৩০ মিনিট আগে মনে করিয়ে দেব।' : 'Notifications are on. We will remind you 30 minutes before your game.', url: '/account/', tag: 'test' }) }));
router.get('/chat-prefs', (req, res) => res.json({ prefs: social.getPrefs(req.customer.id) }));
router.put('/chat-prefs', (req, res) => res.json({ prefs: social.savePrefs(req.customer, req.body || {}) }));
// End-to-end encrypted chat (v6.2): device public keys, encrypted photos, encrypted reactions.
router.get('/e2ee/devices', (req, res) => res.json({ devices: social.myDevices(req.customer.id) }));
router.post('/e2ee/devices', rlSocial('e2ee_device', 30, 3600), (req, res) => res.json(social.registerDevice(req.customer, req.body || {})));
router.delete('/e2ee/devices/:deviceId', (req, res) => res.json(social.revokeDevice(req.customer, req.params.deviceId)));
router.get('/e2ee/keys/:friendId', (req, res) => res.json(social.keyDirectory(req.customer, req.params.friendId)));
router.post('/chat-blob', rlSocial('chat_blob', 60, 3600), raw, (req, res) => res.status(201).json(social.saveBlob(req.customer, req.body)));
router.get('/chat-blob/:id', (req, res) => { res.setHeader('Cache-Control', 'private, max-age=86400'); res.type('application/octet-stream'); res.sendFile(social.blobPath(req.customer, req.params.id)); });
router.post('/chat/messages/:id/react', (req, res) => res.json(social.react(req.customer, req.params.id, req.body?.enc || null)));
router.delete('/chat/messages/:id', (req, res) => res.json(social.deleteMessage(req.customer, req.params.id)));
router.put('/chat/:friendId/disappearing', (req, res) => res.json(social.setDisappear(req.customer, req.params.friendId, req.body?.seconds)));
router.put('/chat/:friendId/mute', (req, res) => res.json(social.setMute(req.customer, req.params.friendId, req.body?.hours)));
router.get('/posts', (req, res) => res.json({ posts: social.listPosts({ viewer: req.customer.id, author: req.query.mine === '1' ? req.customer.id : 0, before: req.query.before }) }));
router.post('/posts', rlSocial('post_create', 30, 3600), (req, res) => res.status(201).json({ post: social.createPost(req.customer, req.body || {}) }));
router.post('/posts/image', rlSocial('post_image', 20, 3600), raw, asyncH(async (req, res) => {
  const out = await media.processImage(req.body, { maxWidth: 1280, prefix: 'post' });
  res.status(201).json({ image: `${out.base}-${out.sizes[out.sizes.length - 1]}.webp`, width: out.width, height: out.height });
}));
router.post('/report', rlSocial('report', 30, 3600), (req, res) => res.json(require('../social').report(req.customer, req.body || {})));
router.delete('/posts/:id', (req, res) => res.json(social.deletePost(req.customer, req.params.id)));
router.post('/posts/:id/like', (req, res) => res.json(social.toggleLike(req.customer, req.params.id)));
router.post('/posts/:id/comments', (req, res) => res.status(201).json({ comments: social.addComment(req.customer, req.params.id, req.body?.body) }));
router.delete('/bookings/:ref/team/:memberId', (req, res) => {
  const b = bookings.byRef(req.params.ref);
  if (!b) fail(404, 'not_found', 'Booking not found.');
  res.json({ team_members: social.removeFromTeam(req.customer, b.id, req.params.memberId) });
});
router.post('/bookings/:ref/team', (req, res) => {
  const b = bookings.byRef(req.params.ref);
  if (!b || b.customer_id !== req.customer.id) fail(404, 'not_found', 'Booking not found.');
  res.json({ team_members: social.addBookingTeam(req.customer, b.id, req.body?.team_member_ids) });
});

router.get('/player', (req, res) => res.json({ profile: community.profile(req.customer.id), levels: community.EXPERIENCE }));
router.put('/player', (req, res) => res.json({ profile: community.saveProfile(req.customer, req.body || {}) }));
router.get('/community', (req, res) => res.json({
  mine: db.get().prepare('SELECT * FROM player_requests WHERE customer_id = ? ORDER BY id DESC').all(req.customer.id).map((r) => community.requestView(r, req.customer.id)),
  joined: db.get().prepare(`SELECT r.* FROM player_requests r JOIN player_request_members m ON m.request_id = r.id WHERE m.customer_id = ? AND m.status = 'joined' ORDER BY r.play_date`).all(req.customer.id).map((r) => community.requestView(r, req.customer.id)),
  ratings_enabled: !!settings.get('player_ratings_enabled'),
}));
router.post('/community', (req, res) => res.status(201).json({ request: community.createRequest(req.customer, req.body || {}) }));
router.post('/community/:id/join', (req, res) => res.json({ request: community.join(req.customer, int(req.params.id), req.body?.message) }));
router.post('/community/:id/leave', (req, res) => res.json({ request: community.leave(req.customer, int(req.params.id)) }));
router.post('/community/:id/close', (req, res) => { community.closeOwn(req.customer, int(req.params.id)); res.json({ ok: true }); });
router.post('/community/rate', (req, res) => res.json({ rating: community.rate(req.customer, req.body || {}) }));

// ---------------------------------------------------------------- tournaments (§16)
router.get('/tournaments', (req, res) => res.json({
  teams: db.get().prepare(`SELECT tt.*, t.name_en, t.code, t.start_date, t.end_date, t.status AS tournament_status, t.sport, (SELECT COUNT(*) FROM tournament_players p WHERE p.team_id = tt.id) AS players
    FROM tournament_teams tt JOIN tournaments t ON t.id = tt.tournament_id WHERE tt.captain_customer_id = ? ORDER BY t.start_date DESC`).all(req.customer.id),
  open: tournaments.list().filter((t) => t.status === 'registration'),
  payment_methods: payments.publicMethods(),
}));
router.post('/tournaments/:code/register', require('../ratelimit').perIp('team_register', 10, 3600), (req, res) => {
  const t = tournaments.byCode(req.params.code);
  if (!t) fail(404, 'not_found', 'Tournament not found.');
  res.status(201).json({ team: tournaments.registerTeam(t.id, req.body || {}, { customer: req.customer, ip: req.ip }) });
});
router.post('/tournaments/teams/:id/payments', (req, res) => {
  const tm = tournaments.teamById(int(req.params.id));
  if (!tm || tm.captain_customer_id !== req.customer.id) fail(404, 'not_found', 'Team not found.');
  const p = payments.submitFor('team', tm.id, req.body || {}, { actor: { type: 'customer', id: req.customer.id }, source: 'customer', ip: req.ip });
  res.status(201).json({ payment: payments.customerView(p), team: tournaments.teamById(tm.id) });
});
router.post('/tournaments/teams/:id/payments/:pid/screenshot', raw, asyncH(async (req, res) => {
  const tm = tournaments.teamById(int(req.params.id));
  if (!tm || tm.captain_customer_id !== req.customer.id) fail(404, 'not_found', 'Team not found.');
  res.status(201).json(await require('../paymentProofs').attach(int(req.params.pid), { col: 'team_id', id: tm.id }, req.body, { actor: { type: 'customer', id: req.customer.id }, ip: req.ip }));
}));

// ---------------------------------------------------------------- loyalty (§17)
router.get('/loyalty', (req, res) => {
  const s = settings.getAll();
  const bal = discounts.balance(req.customer.id);
  res.json({ enabled: !!s.loyalty_enabled, balance: bal, tier: discounts.tierOf(bal), tiers: discounts.tiers(), history: discounts.loyaltyHistory(req.customer.id),
    policy: { per_100: s.loyalty_points_per_100, point_value: s.loyalty_point_value, min_redeem: s.loyalty_min_redeem, max_percent: s.loyalty_max_redeem_percent, expiry_days: s.loyalty_expiry_days },
    rewards: db.get().prepare('SELECT id, name_en, name_bn, points_cost, reward_type, value FROM loyalty_rewards WHERE active = 1 ORDER BY points_cost').all() });
});

module.exports = router;

'use strict';
// v8.4 Tournament "Booking closed" fix: one open/closed rule for listing, detail and registration — open statuses,
// date-only deadline until 23:59:59 Asia/Dhaka (dd/mm/yy never parsed with new Date), empty limit = unlimited, and
// registration with the captain's User ID (N7-CUS-… code or numeric id, any case / spaces).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day } = T;
const tournaments = require('../src/tournaments');
const time = require('../src/time');

let st, cust, me;
const players = (n) => Array.from({ length: n }, (_, k) => ({ name: `Sample Player ${k + 1}` }));
const mk = (o = {}) => tournaments.create({ name_en: 'Sample Cup ' + Math.random().toString(36).slice(2, 6), sport: 'football', format: 'knockout', start_date: day(20), end_date: day(22), max_teams: 8, team_size_min: 5, team_size_max: 8, groups_count: 1, match_minutes: 60, status: 'registration', ...o }, { staff: st, isSample: true });
const detail = async (c, t0) => (await c.get('/api/public/tournaments/' + t0.code)).data.tournament;
const reg = (c, t0, b = {}) => c.post(`/api/me/tournaments/${t0.code}/register`, { team_name: 'Sample Team ' + Math.random().toString(36).slice(2, 7), players: players(5), ...b });

before(async () => {
  await T.start();
  await T.newStaff('super_admin', 'tr_owner'); st = { id: db.get().prepare("SELECT id FROM staff WHERE username = 'tr_owner'").get().id };
  cust = await T.newCustomer();
  me = (await cust.get('/api/auth/me')).data.customer;
  db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'team_register%'`).run();
});
after(() => T.stop());
const clearLimit = () => db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'team_register%'`).run();

test('dd/mm/yy is read as day/month/year (03/12/26 = 3 December 2026), never new Date()', () => {
  assert.equal(tournaments.isoDate('03/12/26'), '2026-12-03');
  assert.equal(tournaments.isoDate('3/12/2026'), '2026-12-03');
  assert.equal(tournaments.isoDate('2026-12-03'), '2026-12-03');
  assert.equal(tournaments.isoDate('31/02/26'), null);
  assert.equal(tournaments.isoDate(''), null);
});

test('a date-only deadline stays open until 23:59:59 Asia/Dhaka of that day', () => {
  const end = time.toEpoch('2026-12-03', 24 * 60); // 04/12/26 00:00 Dhaka = 03/12/26 18:00 UTC
  assert.equal(tournaments.deadlinePassed('2026-12-03', end - 1), false, '23:59:59 Dhaka is still open');
  assert.equal(tournaments.deadlinePassed('03/12/26', end - 1), false);
  assert.equal(tournaments.deadlinePassed('2026-12-03', end), true, 'midnight after is closed');
  // midnight UTC of the 3rd (06:00 Dhaka) is well inside the day
  assert.equal(tournaments.deadlinePassed('2026-12-03', Date.UTC(2026, 11, 3) / 1000), false);
});

test('open tournament with today as deadline: shown open and accepts registration by User ID (any case, spaces)', async () => {
  clearLimit();
  const t0 = mk({ registration_deadline: time.today() });
  const d = await detail(cust, t0);
  assert.equal(d.reg, 'open');
  const r = await reg(cust, t0, { user_id: '  ' + me.customer_code.toLowerCase() + ' ' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.team.captain_customer_id, db.get().prepare('SELECT id FROM customers WHERE customer_code = ?').get(me.customer_code).id);
  assert.equal((await detail(cust, t0)).registered, true);
});

test('the deadline saved as dd/mm/yy by an older form is converted and does not close registration', async () => {
  clearLimit();
  const t0 = mk();
  const [y, m, dd] = time.today().split('-');
  db.get().prepare('UPDATE tournaments SET registration_deadline = ? WHERE id = ?').run(`${dd}/${m}/${y.slice(2)}`, t0.id);
  assert.equal((await detail(cust, t0)).reg, 'open');
  assert.equal((await reg(cust, t0)).status, 201);
});

test('open status names (open / published / upcoming / active) all count as open everywhere', async () => {
  for (const s of ['open', 'published', 'upcoming', 'active']) {
    clearLimit();
    const t0 = mk({ status: s }); // created with that name
    assert.equal(tournaments.byId(t0.id).status, 'registration', s);
    assert.equal((await detail(cust, t0)).reg, 'open', s);
    const t1 = mk({ status: 'draft' });
    tournaments.setStatus(t1.id, s, { staff: st }); // opened with that name
    assert.equal((await detail(cust, t1)).reg, 'open', s);
    assert.ok((await cust.get('/api/public/tournaments')).data.tournaments.find((x) => x.code === t0.code && x.reg === 'open'), s);
    assert.equal((await reg(cust, t0)).status, 201, s);
  }
});

test('empty team limit means unlimited, never full', async () => {
  clearLimit();
  const t0 = mk({ max_teams: '', team_size_max: '' });
  assert.equal(tournaments.byId(t0.id).max_teams, 0);
  const d = await detail(cust, t0);
  assert.equal(d.reg, 'open');
  assert.equal(d.spots_left, null);
  assert.equal(d.max_teams, null);
  assert.equal((await reg(cust, t0, { players: players(12) })).status, 201, 'no player maximum either');
});

test('genuinely closed: past deadline, draft / ongoing, or full -> Registration closed / full', async () => {
  clearLimit();
  const past = mk({ registration_deadline: time.addDays(time.today(), -1) });
  assert.equal((await detail(cust, past)).reg, 'closed');
  assert.equal((await reg(cust, past)).status, 409);
  const ongoing = mk();
  db.get().prepare(`UPDATE tournaments SET status = 'ongoing' WHERE id = ?`).run(ongoing.id);
  assert.equal((await detail(cust, ongoing)).reg, 'closed');
  assert.equal((await reg(cust, ongoing)).status, 409);
  const full = mk({ max_teams: 2 });
  for (let i = 0; i < 2; i++) tournaments.registerTeam(full.id, { team_name: 'Sample Full ' + i, captain_name: 'Sample Captain', captain_mobile: '01710000001', players: players(5) }, { staff: st });
  assert.equal((await detail(cust, full)).reg, 'full');
  const r = await reg(cust, full);
  assert.equal(r.status, 409);
  assert.equal(r.data.error, 'full');
});

test('User ID: someone else\'s ID is refused; staff can register a team for a customer by numeric ID', async () => {
  clearLimit();
  const t0 = mk();
  const other = await T.newCustomer();
  const oc = (await other.get('/api/auth/me')).data.customer;
  const r = await reg(cust, t0, { user_id: oc.customer_code });
  assert.equal(r.status, 403);
  assert.equal((await reg(cust, t0, { user_id: 'N7-CUS-00000000-9999' })).status, 400);
  const oid = db.get().prepare('SELECT id FROM customers WHERE customer_code = ?').get(oc.customer_code).id;
  const tm = tournaments.registerTeam(t0.id, { team_name: 'Sample Staff Team', user_id: String(oid), players: players(5) }, { staff: st });
  assert.equal(tm.captain_customer_id, oid);
  assert.equal(tm.captain_mobile, db.get().prepare('SELECT mobile FROM customers WHERE id = ?').get(oid).mobile);
});

test('v8.4.1 a tournament started by mistake can reopen registration until a result is recorded', async () => {
  const t0 = mk();
  // v8.25 it can no longer be started before its first day ...
  assert.throws(() => tournaments.setStatus(t0.id, 'ongoing', { staff: st }), (e) => e.code === 'not_started');
  // ... but one saved that way by an older version (the owner's live case) still shows Upcoming, closed by the venue
  db.get().prepare(`UPDATE tournaments SET status = 'ongoing' WHERE id = ?`).run(t0.id);
  const early = await detail(cust, t0);
  assert.equal(early.reg, 'closed', 'started: closed'); assert.equal(early.reg_reason, 'closed_by_venue'); assert.equal(early.event_state, 'upcoming');
  tournaments.setStatus(t0.id, 'registration', { staff: st });
  assert.equal((await detail(cust, t0)).reg, 'open', 'reopened: players can register again');
  clearLimit();
  assert.equal((await reg(cust, t0)).status, 201);
  db.get().prepare('UPDATE tournaments SET start_date = ? WHERE id = ?').run(time.today(), t0.id); // its first day has come
  tournaments.setStatus(t0.id, 'ongoing', { staff: st });
  db.get().prepare(`INSERT INTO tournament_matches(tournament_id, stage, round, match_no, status, home_score, away_score, updated_at) VALUES (?, 'final', 1, 1, 'completed', 2, 1, ?)`).run(t0.id, db.now());
  assert.throws(() => tournaments.setStatus(t0.id, 'registration', { staff: st }), /results are already recorded/);
});

test('v8.26.7 "Hide from the public site" and "Close registration" ticked when creating are saved (not only on Edit)', async () => {
  const hidden = mk({ hide_public: true });
  assert.equal(hidden.hide_public, 1, 'hide saved on create');
  const pub = await cust.get('/api/public/tournaments');
  assert.ok(!JSON.stringify(pub.data).includes(hidden.code), 'not in the public list');
  assert.equal((await cust.get('/api/public/tournaments/' + hidden.code)).status, 404, 'direct link: not found');
  const closed = mk({ registration_closed: true });
  assert.equal(closed.registration_closed, 1, 'close registration saved on create');
  assert.equal((await detail(cust, closed)).reg, 'closed');
  const plain = mk();
  assert.equal(plain.hide_public, 0); assert.equal(plain.registration_closed, 0);
});

'use strict';
// v8.20 Tournaments: event state is separate from registration state, staff can close registration by hand (event stays
// visible), and a test/rehearsal tournament can be hidden from the public site without deleting anything.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, day } = T;
const tournaments = require('../src/tournaments');
const time = require('../src/time');

let st, cust;
const mk = (o = {}) => tournaments.create({ name_en: 'Sample Cup ' + Math.random().toString(36).slice(2, 6), sport: 'football', format: 'knockout', start_date: day(20), end_date: day(22), max_teams: 8, team_size_min: 5, team_size_max: 8, groups_count: 1, match_minutes: 60, status: 'registration', ...o }, { staff: st, isSample: true });
const players = (n) => Array.from({ length: n }, (_, k) => ({ name: `Sample Player ${k + 1}` }));

before(async () => {
  await T.start();
  await T.newStaff('super_admin', 'ts_owner'); st = { id: db.get().prepare("SELECT id FROM staff WHERE username = 'ts_owner'").get().id };
  cust = await T.newCustomer();
});
after(() => T.stop());

test('event state uses venue calendar days and never mixes with registration', () => {
  const t0 = { status: 'registration', start_date: '2026-12-10', end_date: '2026-12-12' };
  const at = (d, min) => time.toEpoch(d, min);
  assert.equal(tournaments.eventState(t0, at('2026-12-09', 23 * 60 + 59)), 'upcoming', '23:59 Dhaka the night before');
  assert.equal(tournaments.eventState(t0, at('2026-12-10', 0)), 'ongoing', 'from 00:00 Dhaka on the start day');
  assert.equal(tournaments.eventState(t0, at('2026-12-12', 23 * 60 + 59)), 'ongoing', 'last day until 23:59 Dhaka');
  assert.equal(tournaments.eventState(t0, at('2026-12-13', 60)), 'completed', 'v8.25 after the end date = Completed (owner rule)');
  assert.equal(tournaments.eventState({ ...t0, status: 'completed' }, at('2026-12-09', 0)), 'completed');
  assert.equal(tournaments.eventState({ ...t0, status: 'cancelled' }, at('2026-12-11', 0)), 'cancelled');
});

test('manual closure: event stays listed as upcoming, registration shows closed and is refused', async () => {
  const t0 = mk();
  const admin = await T.newStaff('super_admin', 'ts_admin2');
  const r = await admin.patch('/api/admin/tournaments/' + t0.id, { registration_closed: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const row = (await cust.get('/api/public/tournaments')).data.tournaments.find((x) => x.code === t0.code);
  assert.ok(row, 'still visible');
  assert.equal(row.event_state, 'upcoming');
  assert.equal(row.reg, 'closed');
  const d = (await cust.get('/api/public/tournaments/' + t0.code)).data.tournament;
  assert.equal(d.event_state, 'upcoming'); assert.equal(d.reg, 'closed');
  const reg = await cust.post(`/api/me/tournaments/${t0.code}/register`, { team_name: 'Sample Team X', players: players(5) });
  assert.equal(reg.status, 409);
  // reopening by hand works and nothing was lost
  await admin.patch('/api/admin/tournaments/' + t0.id, { registration_closed: false });
  assert.equal((await cust.get('/api/public/tournaments/' + t0.code)).data.tournament.reg, 'open');
});

test('hidden test tournament: off the public list, detail and home, still in admin with its row intact', async () => {
  const t0 = mk({ name_en: 'Sample Rehearsal Cup' });
  const admin = await T.newStaff('super_admin', 'ts_admin3');
  await admin.patch('/api/admin/tournaments/' + t0.id, { hide_public: true });
  assert.ok(!(await cust.get('/api/public/tournaments')).data.tournaments.some((x) => x.code === t0.code));
  assert.equal((await cust.get('/api/public/tournaments/' + t0.code)).status, 404);
  const adm = (await admin.get('/api/admin/tournaments')).data.tournaments.find((x) => x.id === t0.id);
  assert.ok(adm && adm.hide_public === true, 'staff still see it, flagged');
  assert.ok(db.get().prepare('SELECT 1 FROM tournaments WHERE id = ?').get(t0.id), 'not deleted');
});

// ---------------------------------------------------------------- v8.25 owner's case: Test Tournament 01 (16–24 Dec)
// On 9 Dec it showed Ongoing on the homepage, list and detail, and the Register tab said closed although the deadline
// is 15 Dec. Frozen-time checks of the ONE rule (venue time, Asia/Dhaka) that every page and registerTeam use.
test('v8.25 frozen time: before the start, start day, after the end, manual closure, deadline, full', () => {
  const at = (d, min = 12 * 60) => time.toEpoch(d, min);
  const base = mk({ start_date: '2026-12-16', end_date: '2026-12-24', registration_deadline: '2026-12-15', max_teams: 2 });
  const row = () => tournaments.byId(base.id);
  const s = (now) => ({ ev: tournaments.eventState(row(), now), ...tournaments.regState(row(), null, now) });
  // before the start: Upcoming, registration open (deadline not passed)
  let x = s(at('2026-12-09'));
  assert.equal(x.ev, 'upcoming'); assert.equal(x.reg, 'open'); assert.equal(x.reg_reason, null); assert.equal(x.deadline, '2026-12-15');
  assert.equal(s(at('2026-12-15', 23 * 60 + 59)).reg, 'open', 'deadline day lasts until 23:59 Dhaka');
  // the owner's live data: "Start tournament" pressed early stored 'ongoing' — still Upcoming, closed by the venue
  db.get().prepare(`UPDATE tournaments SET status = 'ongoing' WHERE id = ?`).run(base.id);
  x = s(at('2026-12-09'));
  assert.equal(x.ev, 'upcoming', 'never Ongoing before the first day'); assert.equal(x.reg, 'closed'); assert.equal(x.reg_reason, 'closed_by_venue');
  db.get().prepare(`UPDATE tournaments SET status = 'registration' WHERE id = ?`).run(base.id);
  // manual closure: event state does not move
  db.get().prepare('UPDATE tournaments SET registration_closed = 1 WHERE id = ?').run(base.id);
  x = s(at('2026-12-09'));
  assert.equal(x.ev, 'upcoming'); assert.equal(x.reg, 'closed'); assert.equal(x.reg_reason, 'closed_by_venue');
  db.get().prepare('UPDATE tournaments SET registration_closed = 0 WHERE id = ?').run(base.id);
  // deadline passed but not started yet: Upcoming, closed for the deadline
  db.get().prepare('UPDATE tournaments SET registration_deadline = ? WHERE id = ?').run('2026-12-12', base.id);
  x = s(at('2026-12-13'));
  assert.equal(x.ev, 'upcoming'); assert.equal(x.reg_reason, 'deadline_passed');
  db.get().prepare('UPDATE tournaments SET registration_deadline = ? WHERE id = ?').run('2026-12-15', base.id);
  // start day (00:00 Dhaka): Ongoing, registration closed because it started
  x = s(at('2026-12-16', 0));
  assert.equal(x.ev, 'ongoing'); assert.equal(x.reg, 'closed'); assert.equal(x.reg_reason, 'started');
  assert.equal(s(at('2026-12-15', 23 * 60 + 59)).ev, 'upcoming', '23:59 the night before');
  // after the end: Completed
  x = s(at('2026-12-25', 0));
  assert.equal(x.ev, 'completed'); assert.equal(x.reg_reason, 'completed');
  // cancelled always wins
  db.get().prepare(`UPDATE tournaments SET status = 'cancelled' WHERE id = ?`).run(base.id);
  assert.equal(s(at('2026-12-18')).ev, 'cancelled'); assert.equal(s(at('2026-12-09')).reg_reason, 'cancelled');
  db.get().prepare(`UPDATE tournaments SET status = 'registration' WHERE id = ?`).run(base.id);
  // capacity: 2 teams fill it
  const ins = db.get().prepare(`INSERT INTO tournament_teams(tournament_id, name, captain_name, captain_mobile, status, fee_amount, payment_status, is_sample, created_at, updated_at) VALUES (?, ?, 'Sample Captain', '01700000000', 'pending', 0, 'paid', 1, 0, 0)`);
  ins.run(base.id, 'Sample Full A'); ins.run(base.id, 'Sample Full B');
  x = s(at('2026-12-09'));
  assert.equal(x.ev, 'upcoming'); assert.equal(x.reg, 'full'); assert.equal(x.reg_reason, 'full'); assert.equal(x.spots_left, 0);
});

test('v8.25 homepage, list, detail and Register tab agree; Start tournament is refused before day one', async () => {
  const t0 = mk({ start_date: day(7), end_date: day(15), registration_deadline: day(6) });
  db.get().prepare(`UPDATE tournaments SET status = 'ongoing' WHERE id = ?`).run(t0.id); // saved by an older version
  const home = (await cust.get('/api/public/home')).data.tournaments.find((x) => x.code === t0.code);
  const list = (await cust.get('/api/public/tournaments')).data.tournaments.find((x) => x.code === t0.code);
  const det = (await cust.get('/api/public/tournaments/' + t0.code)).data.tournament;
  for (const [name, v] of [['home', home], ['list', list], ['detail', det]]) {
    assert.ok(v, name + ' shows it');
    assert.equal(v.event_state, 'upcoming', name); assert.equal(v.reg, 'closed', name); assert.equal(v.reg_reason, 'closed_by_venue', name);
  }
  const r = await cust.post(`/api/me/tournaments/${t0.code}/register`, { team_name: 'Sample Team Z', players: players(5) });
  assert.equal(r.status, 409); assert.equal(r.data.reg_reason, 'closed_by_venue');
  // staff reopen: registration opens, the event is still upcoming
  db.get().prepare(`UPDATE tournaments SET status = 'registration' WHERE id = ?`).run(t0.id);
  const admin = await T.newStaff('super_admin', 'ts_admin25');
  assert.equal((await admin.post(`/api/admin/tournaments/${t0.id}/status`, { status: 'ongoing' })).status, 409, 'cannot start before its first day');
  const det2 = (await cust.get('/api/public/tournaments/' + t0.code)).data.tournament;
  assert.equal(det2.event_state, 'upcoming'); assert.equal(det2.reg, 'open');
});

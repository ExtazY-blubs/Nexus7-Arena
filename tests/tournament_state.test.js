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
  assert.equal(tournaments.eventState(t0, at('2026-12-13', 60)), 'awaiting_results', 'after the end date, not yet marked complete');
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

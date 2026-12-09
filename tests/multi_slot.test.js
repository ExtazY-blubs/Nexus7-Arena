'use strict';
// v7.0 multi-slot bookings: many slots per day across games; more than 3 on one day = booking-agent approval
// (a trigger, never a limit). Agents' online status and numbers; advance recorded, then approval; history kept.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, db, day, H } = T;

before(async () => { await T.start(); });
after(() => T.stop());

const clean = () => db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'booking_create:%' OR bucket LIKE 'group_%' OR bucket LIKE 'agent_%'`).run();
const staffId = (username) => db.get().prepare('SELECT id FROM staff WHERE username = ?').get(username).id;

test('three slots on one day across games: booked together, no agent needed, each behaves like a normal booking', async () => {
  const c = await T.newCustomer(); clean();
  const items = [
    { activity: 'football', date: day(5), start_minute: H(8), duration_minutes: 120 },
    { activity: 'badminton', date: day(5), start_minute: H(11), duration_minutes: 60 },
    { activity: 'pool_8ball', date: day(5), start_minute: H(13), duration_minutes: 30, players: 2 },
    { activity: 'cricket', date: day(6), start_minute: H(8), duration_minutes: 120 },
  ];
  const r = await c.post('/api/booking-groups', { items });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.group.needs_agent, false);
  assert.equal(r.data.group.status, 'open');
  assert.equal(r.data.group.bookings.length, 4);
  const sum = r.data.group.bookings.reduce((n, b) => n + b.total, 0);
  assert.equal(r.data.group.total, sum);
  // a slot of a basket can be approved on its own as usual
  const owner = await T.newStaff('super_admin');
  const id = db.get().prepare('SELECT id FROM bookings WHERE reference = ?').get(r.data.group.bookings[0].reference).id;
  // v8.25 same approval rule as any booking: refused until its own advance is verified, then approved
  assert.equal((await owner.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status, 409);
  const adv = db.get().prepare('SELECT advance_amount FROM bookings WHERE id = ?').get(id).advance_amount;
  assert.equal((await owner.post(`/api/admin/bookings/${id}/payments`, { method: 'cash', amount: adv })).status, 201);
  assert.equal((await owner.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status, 200);
  // the customer can view the request; a stranger cannot
  assert.equal((await c.get('/api/booking-groups/' + r.data.group.code)).status, 200);
  assert.equal((await new Client().get('/api/booking-groups/' + r.data.group.code)).status, 404);
});

test('more than 3 slots on one day: still booked & held, agent shown, cannot be approved until the advance is recorded', async () => {
  const c = await T.newCustomer(); clean();
  // an online agent with a number (signed in, switched on)
  const uname = 'agent_' + Math.random().toString(36).slice(2, 7);
  const agent = await T.newStaff('booking_staff', uname);
  assert.equal((await agent.patch('/api/admin/agents/me', { available: true })).status, 403, 'not an agent yet');
  const owner = await T.newStaff('super_admin');
  assert.equal((await owner.patch('/api/admin/agents/' + staffId(uname), { is_agent: true, phone: '01711000111' })).status, 200);
  const on = await agent.patch('/api/admin/agents/me', { available: true });
  assert.equal(on.status, 200, JSON.stringify(on.data)); assert.equal(on.data.agent.online, true);
  const pub = (await new Client().get('/api/public/agent')).data;
  assert.equal(pub.online, true); assert.equal(pub.phone, '01711000111');

  const d = day(9);
  const items = [8, 10, 12, 14, 16].map((h) => ({ activity: 'football', date: d, start_minute: H(h), duration_minutes: 120 }));
  items.push({ activity: 'swimming', date: d, start_minute: H(18), duration_minutes: 60, quantity: 2 });
  const pre = (await c.post('/api/booking-groups/check', { items })).data;
  assert.equal(pre.needs_agent, true); assert.equal(pre.over[0].slots, 6);
  const r = await c.post('/api/booking-groups', { items });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const g = r.data.group;
  assert.equal(g.needs_agent, true); assert.equal(g.status, 'pending_agent'); assert.equal(g.bookings.length, 6);
  assert.equal(g.contact.online, true); assert.equal(g.contact.phone, '01711000111');
  const gid = db.get().prepare('SELECT id FROM booking_groups WHERE code = ?').get(g.code).id;
  const bk = db.get().prepare('SELECT * FROM bookings WHERE group_id = ?').all(gid);
  assert.ok(bk.every((b) => b.hold_expires_at > db.now() + 100 * 60), 'held for the agent hold time');
  // a single booking can't bypass it, and auto-approval never fires
  assert.equal((await owner.post(`/api/admin/bookings/${bk[0].id}/status`, { to: 'approved' })).status, 409);
  assert.equal((await owner.post(`/api/admin/booking-groups/${gid}/approve`, {})).status, 409, 'advance first');
  // a 7th slot booked on its own the same day also needs the agent (counts existing slots, all games)
  clean();
  const one = await c.post('/api/bookings', { activity: 'badminton', date: d, start_minute: H(20), duration_minutes: 60 });
  assert.equal(one.status, 201); assert.equal(one.data.group.needs_agent, true);

  // staff without payments.record cannot record; agent with it can. Split over slots; TrxID kept once.
  const viewer = await T.newStaff('viewer');
  assert.equal((await viewer.post(`/api/admin/booking-groups/${gid}/advance`, { method: 'cash', amount: 100 })).status, 403);
  const det = (await agent.get('/api/admin/booking-groups/' + gid)).data;
  assert.equal(det.status, 'pending_agent'); assert.equal(det.bookings.length, 6);
  const part = await agent.post(`/api/admin/booking-groups/${gid}/advance`, { method: 'bkash', amount: 100, trx_id: 'GRPTRX0001' });
  assert.equal(part.status, 200, JSON.stringify(part.data)); assert.equal(part.data.group.status, 'pending_agent');
  const rest = det.advance - 100;
  const full = await agent.post(`/api/admin/booking-groups/${gid}/advance`, { method: 'cash', amount: rest });
  assert.equal(full.status, 200, JSON.stringify(full.data));
  assert.equal(full.data.group.status, 'advance_confirmed');
  assert.equal(db.get().prepare(`SELECT COUNT(*) c FROM payments WHERE trx_id = 'GRPTRX0001'`).get().c, 1);
  // booking_staff has no bookings.approve: an authorised admin approves
  assert.equal((await agent.post(`/api/admin/booking-groups/${gid}/approve`, {})).status, 403);
  const ap = await owner.post(`/api/admin/booking-groups/${gid}/approve`, {});
  assert.equal(ap.status, 200, JSON.stringify(ap.data)); assert.equal(ap.data.group.status, 'approved');
  assert.ok(db.get().prepare('SELECT booking_status FROM bookings WHERE group_id = ?').all(gid).every((b) => b.booking_status === 'approved'));
  const hist = (await owner.get('/api/admin/booking-groups/' + gid)).data.history.map((h) => h.action);
  for (const a of ['group.create', 'group.advance', 'group.advance_confirmed', 'group.approve', 'payment.record', 'booking.approved']) assert.ok(hist.includes(a), a);
  assert.equal((await c.get('/api/booking-groups/' + g.code)).data.group.status, 'approved');
  // agent going offline: customers get the venue's alternative contact
  await agent.patch('/api/admin/agents/me', { available: false });
  const off = (await new Client().get('/api/public/agent')).data;
  assert.equal(off.online, false); assert.ok('alt' in off);
});

test('rejecting a request releases every slot; an unhandled request expires after the hold', async () => {
  const c = await T.newCustomer(); clean();
  const owner = await T.newStaff('super_admin');
  const d = day(10);
  const items = [8, 10, 12, 14].map((h) => ({ activity: 'cricket', date: d, start_minute: H(h), duration_minutes: 120 }));
  const r = await c.post('/api/booking-groups', { items });
  const gid = db.get().prepare('SELECT id FROM booking_groups WHERE code = ?').get(r.data.group.code).id;
  assert.equal((await owner.post(`/api/admin/booking-groups/${gid}/reject`, {})).status, 400, 'reason required');
  const rj = await owner.post(`/api/admin/booking-groups/${gid}/reject`, { reason: 'Field closed for maintenance' });
  assert.equal(rj.status, 200); assert.equal(rj.data.group.status, 'rejected');
  assert.ok(db.get().prepare('SELECT booking_status FROM bookings WHERE group_id = ?').all(gid).every((b) => b.booking_status === 'rejected'));
  // the same times can be booked again
  clean();
  const again = await c.post('/api/booking-groups', { items });
  assert.equal(again.status, 201);
  const g2 = db.get().prepare('SELECT id FROM booking_groups WHERE code = ?').get(again.data.group.code).id;
  db.get().prepare('UPDATE bookings SET hold_expires_at = ? WHERE group_id = ?').run(db.now() - 5, g2);
  const list = (await owner.get('/api/admin/booking-groups?status=expired')).data.groups;
  assert.ok(list.some((x) => x.id === g2), 'expired after the hold');
});

test('agent list and staff management need the right permissions', async () => {
  const viewer = await T.newStaff('viewer');
  assert.equal((await viewer.patch('/api/admin/agents/1', { is_agent: true })).status, 403);
  const r = await viewer.get('/api/admin/agents');
  assert.equal(r.status, 200); assert.equal(r.data.can_manage, false);
  const counter = await T.newStaff('counter_staff');
  assert.equal((await counter.get('/api/admin/booking-groups')).status, 403);
});

test('8-Ball Pool is a 30-minute game: one session = 30 min, priced per session; 5+ sessions in a day go to an agent', async () => {
  const c = await T.newCustomer(); clean();
  const act = db.get().prepare(`SELECT slot_minutes, min_minutes, max_minutes FROM activities WHERE code = 'pool_8ball'`).get();
  assert.deepEqual(act, { slot_minutes: 30, min_minutes: 30, max_minutes: 30 });
  const d = day(11);
  assert.equal((await c.post('/api/bookings', { activity: 'pool_8ball', date: d, start_minute: H(15), duration_minutes: 60, players: 2 })).status, 400, 'never 1 hour');
  const q = (await c.post('/api/public/quote', { activity: 'pool_8ball', date: d, start_minute: H(15) + 30, duration_minutes: 30 })).data;
  const rate = db.get().prepare(`SELECT MIN(rate_per_hour) r FROM pricing_rules WHERE activity = 'pool_8ball' AND active = 1 AND label = 'normal'`).get().r;
  assert.equal(q.price_set, true); assert.equal(q.total, Math.ceil(rate / 2));
  // back-to-back and separate sessions, 2–4 players each; 5 sessions on one day = agent request (not a limit)
  const items = [[15, 0], [15, 30], [16, 0], [18, 30], [21, 0]].map(([hh, m], i) => ({ activity: 'pool_8ball', date: d, start_minute: H(hh) + m, duration_minutes: 30, players: 2 + (i % 3) }));
  const r = await c.post('/api/booking-groups', { items });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.group.needs_agent, true); assert.equal(r.data.group.bookings.length, 5);
  assert.ok(r.data.group.bookings.every((b) => b.end_at - b.start_at === 1800));
  assert.deepEqual(r.data.group.bookings.map((b) => b.players), [2, 3, 4, 2, 3]);
  assert.equal(r.data.group.total, r.data.group.bookings.reduce((n, b) => n + b.total, 0));
  const owner = await T.newStaff('super_admin');
  const gid = db.get().prepare('SELECT id FROM booking_groups WHERE code = ?').get(r.data.group.code).id;
  const det = (await owner.get('/api/admin/booking-groups/' + gid)).data;
  assert.ok(det.bookings.every((b) => b.players >= 2 && b.end_at - b.start_at === 1800));
});

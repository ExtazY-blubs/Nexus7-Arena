'use strict';
// v6.1 device notifications: subscribe/unsubscribe, every in-app notice goes to the player's devices, the 30-minute game
// reminder reaches the owner AND friends in the match team, private keys never leave the server, glass is the default chat look.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, db } = T;
const push = require('../src/push');

before(async () => { await T.start(); });
after(() => T.stop());

const sub = (n) => ({ endpoint: `https://push.example.test/send/${n}`, keys: { p256dh: 'B' + 'x'.repeat(86), auth: 'a'.repeat(22) } });
const idOf = (c) => db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;

test('public key is served; the private key is never sent (not even to the Super Admin)', async () => {
  const k = (await new Client().get('/api/public/push-key')).data.key;
  assert.match(k, /^[A-Za-z0-9_-]{80,}$/);
  assert.equal((await new Client().get('/api/public/push-key')).data.key, k, 'stable key');
  const owner = await T.newStaff('super_admin');
  const s = JSON.stringify((await owner.get('/api/admin/settings')).data);
  assert.ok(!s.includes(push.keys().privateKey));
});

test('subscribe checks the data, needs a login, and a device can be removed', async () => {
  const c = await T.newCustomer();
  assert.equal((await new Client().post('/api/me/push/subscribe', { subscription: sub(1) })).status, 401);
  assert.equal((await c.post('/api/me/push/subscribe', { subscription: { endpoint: 'http://insecure', keys: {} } })).status, 400);
  let r = await c.post('/api/me/push/subscribe', { subscription: sub('c1') });
  assert.equal(r.status, 200); assert.equal(r.data.devices, 1);
  r = await c.post('/api/me/push/subscribe', { subscription: sub('c1') }); // same device again: no duplicate
  assert.equal(r.data.devices, 1);
  assert.equal((await c.get('/api/me/push')).data.devices, 1);
  r = await c.post('/api/me/push/test');
  assert.equal(r.data.devices, 1);
  assert.ok(push.sent.some((x) => x.endpoint === sub('c1').endpoint && x.payload.tag === 'test'));
  r = await c.post('/api/me/push/unsubscribe', { endpoint: sub('c1').endpoint });
  assert.equal(r.data.devices, 0);
});

test('30 minutes before the game: owner and match-team friends get the reminder on their devices', async () => {
  const owner = await T.newCustomer(), mate = await T.newCustomer();
  const oid = idOf(owner), mid = idOf(mate);
  await owner.post('/api/me/friends/request', { player_id: mid });
  const inc = (await mate.get('/api/me/friends')).data.incoming[0];
  await mate.post(`/api/me/friends/${inc.request_id}/respond`, { accept: true });
  await owner.post('/api/me/push/subscribe', { subscription: sub('owner') });
  await mate.post('/api/me/push/subscribe', { subscription: sub('mate') });
  const r = await owner.post('/api/bookings', { activity: 'badminton', date: T.day(5), start_minute: T.H(10), duration_minutes: 60, team_member_ids: [mid] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const b = db.get().prepare('SELECT * FROM bookings WHERE reference = ?').get(r.data.booking.reference);
  db.get().prepare(`UPDATE bookings SET booking_status = 'approved' WHERE id = ?`).run(b.id);
  push.sent.length = 0;
  require('../src/notify').runAutomations(b.start_at - 25 * 60); // 25 minutes before the start
  const got = (end) => push.sent.filter((x) => x.endpoint === sub(end).endpoint && /starts in about 30 minutes/.test(x.payload.body));
  assert.equal(got('owner').length, 1); assert.equal(got('mate').length, 1);
  assert.equal(got('mate')[0].payload.url, `/booking.html?ref=${b.reference}`);
  // only once
  require('../src/notify').runAutomations(b.start_at - 20 * 60);
  assert.equal(got('owner').length, 1);
  void oid;
});

test('the messenger-style bubble is the default; a "last seen" row does not change it', async () => {
  const c = await T.newCustomer();
  assert.equal((await c.get('/api/me/chat-prefs')).data.prefs.bubble, 'insta');
  require('../src/social').touchLastSeen(idOf(c));
  assert.equal((await c.get('/api/me/chat-prefs')).data.prefs.bubble, 'insta');
  assert.equal((await c.req('PUT', '/api/me/chat-prefs', { bubble: 'brand' })).data.prefs.bubble, 'brand');
});

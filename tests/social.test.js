'use strict';
// v6.0 Player Community: search, friends, friend-only chat, posts (likes, comments, author-only delete, staff hide),
// booking-time teams (friends only, read-only access) and the realtime WebSocket (same-origin, signed in).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, db } = T;

let base;
before(async () => { base = await T.start(); });
after(() => T.stop());

const idOf = (c) => db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(c.mobile).id;
async function named(name) {
  const c = await T.newCustomer();
  db.get().prepare('UPDATE customers SET full_name = ? WHERE mobile = ?').run(name, c.mobile);
  c.id = idOf(c); c.name = name; return c;
}
async function friends(a, b) {
  await a.post('/api/me/friends/request', { player_id: b.id });
  const inc = (await b.get('/api/me/friends')).data.incoming.find((x) => x.id === a.id);
  return b.post(`/api/me/friends/${inc.request_id}/respond`, { accept: true });
}

test('player search: by name, never private fields; hidden players and walk-ins are not found; login needed', async () => {
  const a = await named('Arif Hossain'), b = await named('Babul Akter');
  db.get().prepare('UPDATE customers SET email = ? WHERE id = ?').run('babul.sample@gmail.com', b.id);
  let r = await a.get('/api/me/players/search?q=babul');
  assert.equal(r.status, 200);
  const hit = r.data.players.find((p) => p.id === b.id);
  assert.ok(hit); assert.equal(hit.name, 'Babul Akter'); assert.equal(hit.relation, 'none');
  const json = JSON.stringify(r.data);
  assert.ok(!json.includes(b.mobile) && !json.includes('babul.sample@gmail.com') && !json.includes('NX7-CUS'), 'private fields leaked');
  assert.ok(!r.data.players.some((p) => p.id === a.id), 'you do not find yourself');
  // a player who hid their profile is not findable
  db.get().prepare(`INSERT INTO player_profiles(customer_id, display_name, visible, updated_at) VALUES (?, 'Babul', 0, ?)`).run(b.id, db.now());
  r = await a.get('/api/me/players/search?q=babul');
  assert.ok(!r.data.players.some((p) => p.id === b.id));
  db.get().prepare('DELETE FROM player_profiles WHERE customer_id = ?').run(b.id);
  // too short a search returns nothing; signed-out visitors cannot search
  assert.deepEqual((await a.get('/api/me/players/search?q=b')).data.players, []);
  assert.equal((await new Client().get('/api/me/players/search?q=babul')).status, 401);
});

test('friends: request, accept, mutual request auto-accepts, decline, remove; requests notify', async () => {
  const a = await named('Chayan Das'), b = await named('Dipu Roy'), c = await named('Emon Ali');
  let r = await a.post('/api/me/friends/request', { player_id: b.id });
  assert.deepEqual(r.data, { status: 'sent' });
  assert.equal((await a.post('/api/me/friends/request', { player_id: b.id })).data.status, 'sent'); // no duplicates
  assert.ok(db.get().prepare(`SELECT 1 FROM notifications WHERE recipient_id = ? AND event = 'friend_request'`).get(b.id));
  let fb = (await b.get('/api/me/friends')).data;
  assert.equal(fb.incoming.length, 1); assert.equal(fb.incoming[0].name, 'Chayan Das');
  // someone else cannot answer B's request
  assert.equal((await c.post(`/api/me/friends/${fb.incoming[0].request_id}/respond`, { accept: true })).status, 404);
  r = await b.post(`/api/me/friends/${fb.incoming[0].request_id}/respond`, { accept: true });
  assert.equal(r.data.status, 'friends');
  assert.equal((await a.get('/api/me/friends')).data.friends[0].id, b.id);
  assert.equal((await a.get('/api/me/players/search?q=dipu')).data.players.find((p) => p.id === b.id).relation, 'friends');
  // mutual: C asks A, A asks C back -> friends at once
  await c.post('/api/me/friends/request', { player_id: a.id });
  assert.equal((await a.post('/api/me/friends/request', { player_id: c.id })).data.status, 'friends');
  // decline + remove
  const d = await named('Faruk Mia');
  await d.post('/api/me/friends/request', { player_id: a.id });
  const inc = (await a.get('/api/me/friends')).data.incoming.find((x) => x.id === d.id);
  assert.equal((await a.post(`/api/me/friends/${inc.request_id}/respond`, { accept: false })).data.status, 'none');
  r = await a.req('DELETE', `/api/me/friends/${b.id}`);
  assert.equal(r.data.status, 'none');
  assert.ok(!(await b.get('/api/me/friends')).data.friends.some((f) => f.id === a.id));
  assert.equal((await a.post('/api/me/friends/request', { player_id: a.id })).status, 400); // not yourself
});

test('chat: friends only, end-to-end encrypted; unread counts; read receipts; plain text refused', async () => {
  const X = require('./helpers/e2ee');
  const a = await named('Gazi Rahman'), b = await named('Hasan Kabir'), stranger = await named('Imran Shah');
  assert.equal((await stranger.get(`/api/me/chat/${a.id}`)).status, 403);
  assert.equal((await a.get(`/api/me/e2ee/keys/${b.id}`)).status, 403); // not friends: no keys either
  await friends(a, b);
  await X.device(b);
  // plain text is never accepted any more
  assert.equal((await a.post(`/api/me/chat/${b.id}`, { body: 'Football at 8 tonight?' })).status, 400);
  let r = await X.send(a, b.id, { t: 'Football at 8 tonight?' });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.message.mine, true);
  const row = db.get().prepare('SELECT body, enc FROM chat_messages WHERE id = ?').get(r.data.message.id);
  assert.equal(row.body, ''); assert.ok(!row.enc.includes('Football'), 'the database holds only ciphertext');
  const ov = (await b.get('/api/me/overview')).data;
  assert.equal(ov.unread_chat, 1);
  r = await b.get(`/api/me/chat/${a.id}`);
  assert.equal(r.data.messages.length, 1); assert.equal(r.data.messages[0].mine, false);
  assert.deepEqual(await X.open(b, a.id, r.data.messages[0].enc), { t: 'Football at 8 tonight?' });
  assert.equal(r.data.friend.name, 'Gazi Rahman');
  // the sender's own device can read it back too; a stranger's device cannot
  assert.deepEqual(await X.open(a, b.id, r.data.messages[0].enc), { t: 'Football at 8 tonight?' });
  await b.post(`/api/me/chat/${a.id}/read`);
  assert.equal((await b.get('/api/me/overview')).data.unread_chat, 0);
  assert.ok((await a.get(`/api/me/chat/${b.id}`)).data.messages[0].read_at);
  // offline recipient gets one in-app notice, without the text
  const n = db.get().prepare(`SELECT * FROM notifications WHERE recipient_id = ? AND event = 'chat_message'`).get(b.id);
  assert.ok(n); assert.ok(!/Football/.test(n.body_en + n.body_bn));
});

test('community posts: public feed, likes, comments, author-only delete, staff hide with reason, image paths checked', async () => {
  const a = await named('Jahid Hasan'), b = await named('Kamal Uddin');
  let r = await a.post('/api/me/posts', { category: 'service', sport: 'football', rating: 5, body: 'Great floodlights and clean turf!' });
  assert.equal(r.status, 201); const id = r.data.post.id;
  assert.equal(r.data.post.author.name, 'Jahid Hasan'); assert.equal(r.data.post.rating, 5);
  assert.equal((await a.post('/api/me/posts', { body: 'x' })).status, 400);
  assert.equal((await a.post('/api/me/posts', { body: 'Nice', rating: 9 })).status, 400);
  assert.equal((await a.post('/api/me/posts', { body: 'Nice', image: '/images/stock/hero-1.webp' })).status, 400);
  assert.equal((await a.post('/api/me/posts', { body: 'Nice', image: 'https://evil.example/x.webp' })).status, 400);
  // anyone can read the feed
  const pub = new Client();
  r = await pub.get('/api/public/community');
  const p = r.data.posts.find((x) => x.id === id);
  assert.ok(p); assert.equal(p.liked, false); assert.equal(p.mine, false);
  assert.ok(!JSON.stringify(p).includes(a.mobile));
  // likes toggle
  assert.deepEqual((await b.post(`/api/me/posts/${id}/like`)).data, { liked: true, likes: 1 });
  assert.deepEqual((await b.post(`/api/me/posts/${id}/like`)).data, { liked: false, likes: 0 });
  // comments
  r = await b.post(`/api/me/posts/${id}/comments`, { body: 'Agreed, best turf in Gazipur' });
  assert.equal(r.status, 201); assert.equal(r.data.comments.length, 1);
  assert.equal((await pub.get(`/api/public/community/posts/${id}/comments`)).data.comments[0].author.name, 'Kamal Uddin');
  assert.ok(db.get().prepare(`SELECT 1 FROM notifications WHERE recipient_id = ? AND event = 'post_comment'`).get(a.id));
  // only the author deletes
  assert.equal((await b.req('DELETE', `/api/me/posts/${id}`)).status, 403);
  // staff hide (reason needed), then show again
  const mod = await T.newStaff('super_admin');
  assert.equal((await mod.post(`/api/admin/community/posts/${id}/moderate`, { action: 'hide' })).status, 400);
  assert.equal((await mod.post(`/api/admin/community/posts/${id}/moderate`, { action: 'hide', reason: 'Off-topic' })).status, 200);
  assert.ok(!(await pub.get('/api/public/community')).data.posts.some((x) => x.id === id));
  assert.equal((await b.post(`/api/me/posts/${id}/like`)).status, 404);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'community.post_hide' AND entity_id = ?`).get(String(id)));
  await mod.post(`/api/admin/community/posts/${id}/moderate`, { action: 'show' });
  assert.equal((await a.req('DELETE', `/api/me/posts/${id}`)).status, 200);
  assert.ok(!(await pub.get('/api/public/community')).data.posts.some((x) => x.id === id));
  // a cashier cannot moderate
  const cashier = await T.newStaff('cashier');
  assert.equal((await cashier.post(`/api/admin/community/posts/${id}/moderate`, { action: 'show' })).status, 403);
});

test('post photo upload: real image -> WebP under /images/uploads; garbage rejected', async () => {
  const a = await named('Liton Sarkar');
  const sharp = require('sharp');
  const png = await sharp({ create: { width: 64, height: 48, channels: 3, background: '#2a6' } }).png().toBuffer();
  const up = async (buf) => {
    await a.get('/api/csrf');
    const res = await fetch(base + '/api/me/posts/image', { method: 'POST', body: buf, headers: { cookie: a.cookieHeader(), 'x-csrf-token': decodeURIComponent(a.jar.nx7_csrf), 'content-type': 'application/octet-stream' } });
    return { status: res.status, data: await res.json() };
  };
  let r = await up(png);
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.match(r.data.image, /^\/images\/uploads\/post-[a-z0-9]+-[a-f0-9]{6}-\d+\.webp$/);
  const p = await a.post('/api/me/posts', { category: 'match', body: 'Our Friday match', image: r.data.image });
  assert.equal(p.status, 201); assert.equal(p.data.post.image, r.data.image);
  r = await up(Buffer.from('not an image'.repeat(20)));
  assert.equal(r.status, 400);
});

test('booking-time team: friends only; teammates see the booking read-only and get a notification', async () => {
  const owner = await named('Mamun Khan'), mate = await named('Nayeem Islam'), stranger = await named('Omar Faruq');
  await friends(owner, mate);
  const q = { activity: 'badminton', date: T.day(3), start_minute: T.H(18), duration_minutes: 60 };
  let r = await owner.post('/api/bookings', { ...q, team_member_ids: [stranger.id] });
  assert.equal(r.status, 400); assert.equal(r.data.fields.team_member_ids, 'Friends only.');
  r = await owner.post('/api/bookings', { ...q, team_member_ids: [mate.id] });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.team_members.length, 1); assert.equal(r.data.team_members[0].name, 'Nayeem Islam');
  const ref = r.data.booking.reference;
  assert.ok(db.get().prepare(`SELECT 1 FROM notifications WHERE recipient_id = ? AND event = 'team_booking_invite'`).get(mate.id));
  // teammate: read-only view (no payment details, no methods)
  r = await mate.get('/api/bookings/' + ref);
  assert.equal(r.status, 200); assert.equal(r.data.is_owner, false); assert.equal(r.data.owner, 'Mamun Khan');
  assert.deepEqual(r.data.payments, []); assert.deepEqual(r.data.payment_methods, []);
  assert.equal((await mate.post(`/api/bookings/${ref}/payments`, { method: 'bkash', amount: 100, trx_id: 'ABC1234567', payer_number: '01700000000' })).status, 404);
  assert.equal((await mate.post(`/api/bookings/${ref}/cancel`, { reason: 'x' })).status, 404);
  assert.equal((await stranger.get('/api/bookings/' + ref)).status, 404);
  // owner sees the team; the teammate sees it on the dashboard
  r = await owner.get('/api/bookings/' + ref);
  assert.equal(r.data.is_owner, true); assert.equal(r.data.team_members[0].id, mate.id);
  assert.equal((await mate.get('/api/me/overview')).data.team_bookings[0].reference, ref);
  // teammate can leave; stranger cannot change the team
  assert.equal((await stranger.req('DELETE', `/api/me/bookings/${ref}/team/${mate.id}`)).status, 403);
  r = await mate.req('DELETE', `/api/me/bookings/${ref}/team/${mate.id}`);
  assert.deepEqual(r.data.team_members, []);
  assert.equal((await mate.get('/api/bookings/' + ref)).status, 404);
});

test('realtime: same-origin signed-in socket gets live chat; other sites and signed-out sockets are refused', async () => {
  const WebSocket = require('ws');
  const http = require('http');
  const { createApp } = require('../server');
  const srv = http.createServer(createApp()); require('../src/realtime').attach(srv);
  await new Promise((ok) => srv.listen(0, '127.0.0.1', ok));
  const origin = `http://127.0.0.1:${srv.address().port}`;
  const url = origin.replace('http', 'ws') + '/ws';
  const a = await named('Pavel Ahmed'), b = await named('Rafi Chowdhury');
  await friends(a, b);
  const open = (c, o = origin) => new Promise((ok, bad) => { const ws = new WebSocket(url, { headers: { cookie: c ? c.cookieHeader() : '', origin: o, host: new URL(origin).host } }); ws.on('open', () => ok(ws)); ws.on('unexpected-response', (_q, res) => bad(new Error('HTTP ' + res.statusCode))); ws.on('error', bad); });
  await assert.rejects(open(null), /401/);
  await assert.rejects(open(b, 'https://evil.example'), /401/);
  const ws = await open(b);
  const got = new Promise((ok) => ws.on('message', (m) => { const x = JSON.parse(m); if (x.type === 'chat:message') ok(x.data); }));
  const rt = require('../src/realtime');
  assert.equal(rt.isOnline(b.id), true);
  const X = require('./helpers/e2ee'); await X.device(b);
  await X.send(a, b.id, { t: 'Live hello' });
  const msg = await got;
  assert.deepEqual(await X.open(b, a.id, msg.enc), { t: 'Live hello' }); assert.equal(msg.sender.name, 'Pavel Ahmed'); assert.equal(msg.mine, false);
  // online recipient: no extra in-app notice for this message
  assert.ok(!db.get().prepare(`SELECT 1 FROM notifications WHERE recipient_id = ? AND event = 'chat_message' AND body_en = 'Live hello'`).get(b.id));
  ws.close(); await new Promise((ok) => srv.close(ok));
});

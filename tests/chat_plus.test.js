'use strict';
// v6.1 messenger features: replies, photos, emoji reactions, delete for everyone (1 hour, own messages only),
// delivered / read ticks that respect the read-receipt switch, last seen privacy, per-player chat look.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db } = T;

let base;
before(async () => { base = await T.start(); });
after(() => T.stop());

async function pair() {
  const a = await T.newCustomer(), b = await T.newCustomer();
  a.id = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(a.mobile).id;
  b.id = db.get().prepare('SELECT id FROM customers WHERE mobile = ?').get(b.mobile).id;
  await a.post('/api/me/friends/request', { player_id: b.id });
  const inc = (await b.get('/api/me/friends')).data.incoming[0];
  await b.post(`/api/me/friends/${inc.request_id}/respond`, { accept: true });
  return [a, b];
}

test('reply quotes the earlier message; replying to a message from another chat is refused', async () => {
  const [a, b] = await pair();
  const m1 = (await a.post(`/api/me/chat/${b.id}`, { body: 'Who brings the ball?' })).data.message;
  const r = await b.post(`/api/me/chat/${a.id}`, { body: 'I will', reply_to: m1.id });
  assert.equal(r.status, 201);
  assert.equal(r.data.message.reply.id, m1.id); assert.equal(r.data.message.reply.body, 'Who brings the ball?'); assert.equal(r.data.message.reply.mine, false);
  const [c, d] = await pair();
  const other = (await c.post(`/api/me/chat/${d.id}`, { body: 'secret' })).data.message;
  assert.equal((await a.post(`/api/me/chat/${b.id}`, { body: 'x', reply_to: other.id })).status, 400);
});

test('reactions: one emoji per player, same emoji again removes it; strangers cannot react; text is not an emoji', async () => {
  const [a, b] = await pair();
  const m = (await a.post(`/api/me/chat/${b.id}`, { body: 'Goal!' })).data.message;
  let r = await b.post(`/api/me/chat/messages/${m.id}/react`, { emoji: '🔥' });
  assert.deepEqual(r.data.reactions, [{ emoji: '🔥', count: 1, mine: true }]);
  r = await b.post(`/api/me/chat/messages/${m.id}/react`, { emoji: '👍🏽' });
  assert.deepEqual(r.data.reactions, [{ emoji: '👍🏽', count: 1, mine: true }]);
  r = await a.post(`/api/me/chat/messages/${m.id}/react`, { emoji: '👍🏽' });
  assert.deepEqual(r.data.reactions, [{ emoji: '👍🏽', count: 2, mine: true }]);
  r = await b.post(`/api/me/chat/messages/${m.id}/react`, { emoji: '👍🏽' });
  assert.deepEqual(r.data.reactions, [{ emoji: '👍🏽', count: 1, mine: true }].map((x) => ({ ...x, mine: false })));
  assert.equal((await b.post(`/api/me/chat/messages/${m.id}/react`, { emoji: 'hello' })).status, 400);
  const stranger = await T.newCustomer();
  assert.equal((await stranger.post(`/api/me/chat/messages/${m.id}/react`, { emoji: '😀' })).status, 404);
  assert.deepEqual((await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id).reactions, [{ emoji: '👍🏽', count: 1, mine: true }]);
});

test('delete for everyone: own message within one hour; the text is gone for both', async () => {
  const [a, b] = await pair();
  const m = (await a.post(`/api/me/chat/${b.id}`, { body: 'Wrong chat, sorry' })).data.message;
  assert.equal(m.can_delete, true);
  assert.equal((await b.req('DELETE', `/api/me/chat/messages/${m.id}`)).status, 403);
  assert.equal((await a.req('DELETE', `/api/me/chat/messages/${m.id}`)).status, 200);
  const seen = (await b.get(`/api/me/chat/${a.id}`)).data.messages.find((x) => x.id === m.id);
  assert.equal(seen.deleted, true); assert.equal(seen.body, '');
  assert.equal(db.get().prepare('SELECT body FROM chat_messages WHERE id = ?').get(m.id).body, '');
  const old = (await a.post(`/api/me/chat/${b.id}`, { body: 'old one' })).data.message;
  db.get().prepare('UPDATE chat_messages SET created_at = created_at - 7200 WHERE id = ?').run(old.id);
  assert.equal((await a.req('DELETE', `/api/me/chat/messages/${old.id}`)).status, 409);
});

test('photo messages: upload -> WebP, sent without text; foreign paths refused', async () => {
  const [a, b] = await pair();
  const png = await require('sharp')({ create: { width: 40, height: 30, channels: 3, background: '#e63' } }).png().toBuffer();
  await a.get('/api/csrf');
  const up = await fetch(base + '/api/me/chat-image', { method: 'POST', body: png, headers: { cookie: a.cookieHeader(), 'x-csrf-token': decodeURIComponent(a.jar.nx7_csrf), 'content-type': 'application/octet-stream' } });
  const img = (await up.json()).image;
  assert.equal(up.status, 201); assert.match(img, /^\/images\/uploads\/chat-/);
  const r = await a.post(`/api/me/chat/${b.id}`, { image: img });
  assert.equal(r.status, 201); assert.equal(r.data.message.image, img); assert.equal(r.data.message.body, '');
  assert.equal((await a.post(`/api/me/chat/${b.id}`, { image: '/images/uploads/post-abc-123456-480.webp' })).status, 400);
  assert.equal((await a.post(`/api/me/chat/${b.id}`, {})).status, 400);
  assert.match((await b.get('/api/me/friends')).data.friends.find((f) => f.id === a.id).last.photo ? 'photo' : '', /photo/);
});

test('ticks: delivered when the friend opens the chat, read after reading; read receipts off hides blue ticks both ways', async () => {
  const [a, b] = await pair();
  const m = (await a.post(`/api/me/chat/${b.id}`, { body: 'Ping' })).data.message;
  assert.equal(m.delivered_at, null); assert.equal(m.read_at, null);
  await b.get(`/api/me/chat/${a.id}`); // opens the chat
  let mine = (await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id);
  assert.ok(mine.delivered_at); assert.equal(mine.read_at, null);
  await b.post(`/api/me/chat/${a.id}/read`);
  mine = (await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id);
  assert.ok(mine.read_at);
  // B turns read receipts off: A no longer sees blue ticks (and B would not see A's either)
  const p = await b.req('PUT', '/api/me/chat-prefs', { read_receipts: false });
  assert.equal(p.data.prefs.read_receipts, false);
  mine = (await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id);
  assert.equal(mine.read_at, null); assert.ok(mine.delivered_at);
});

test('chat look and privacy are saved per player; bad values keep the old choice; last seen respects both players', async () => {
  const [a, b] = await pair();
  let r = await a.req('PUT', '/api/me/chat-prefs', { wallpaper: 'night', bubble: 'blue', text_size: 'l', enter_send: false });
  assert.deepEqual(r.data.prefs, { wallpaper: 'night', bubble: 'blue', text_size: 'l', enter_send: false, show_last_seen: true, read_receipts: true });
  r = await a.req('PUT', '/api/me/chat-prefs', { wallpaper: 'https://evil.example/x.png', text_size: 'xxl', bubble: 'red;}' });
  assert.equal(r.data.prefs.wallpaper, 'night'); assert.equal(r.data.prefs.text_size, 'l'); assert.equal(r.data.prefs.bubble, 'blue');
  assert.equal((await a.get('/api/me/chat-prefs')).data.prefs.wallpaper, 'night');
  require('../src/social').touchLastSeen(b.id);
  assert.ok((await a.get(`/api/me/chat/${b.id}`)).data.friend.last_seen);
  await b.req('PUT', '/api/me/chat-prefs', { show_last_seen: false });
  assert.equal((await a.get(`/api/me/chat/${b.id}`)).data.friend.last_seen, null);
  await a.req('PUT', '/api/me/chat-prefs', { show_last_seen: false }); await b.req('PUT', '/api/me/chat-prefs', { show_last_seen: true });
  assert.equal((await a.get(`/api/me/chat/${b.id}`)).data.friend.last_seen, null); // you hide yours -> you don't see others'
});

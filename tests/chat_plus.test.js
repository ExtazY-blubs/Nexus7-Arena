'use strict';
// v6.1/v6.2 messenger features on END-TO-END ENCRYPTED chat: replies, encrypted photos, encrypted reactions, delete for
// everyone, ticks, last seen privacy, chat look, disappearing messages, mute, device keys — and staff have no way in.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), path = require('path');
const T = require('./helpers/setup');
const X = require('./helpers/e2ee');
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
  await X.device(a); await X.device(b);
  return [a, b];
}

test('devices: keys are registered once, cannot be changed or stolen by another account, and can be removed', async () => {
  const [a, b] = await pair();
  const d = a.dev;
  let r = await b.post('/api/me/e2ee/devices', { device_id: d.device_id, ecdh_pub: d.ecdh_pub, sign_pub: d.sign_pub });
  assert.equal(r.status, 409);
  const other = await X.E.newDevice();
  r = await a.post('/api/me/e2ee/devices', { device_id: d.device_id, ecdh_pub: other.ecdh_pub, sign_pub: other.sign_pub });
  assert.equal(r.status, 409);
  const k = (await a.get(`/api/me/e2ee/keys/${b.id}`)).data;
  assert.equal(k.mine.length, 1); assert.equal(k.friend.length, 1);
  assert.ok(!JSON.stringify(k).includes('priv'), 'only public keys exist on the server');
  // a message signed by a device that is not mine is refused
  const env = await X.E.seal({ t: 'x' }, [...k.friend], b.dev);
  assert.equal((await a.post(`/api/me/chat/${b.id}`, { enc: env })).status, 409);
  r = await a.req('DELETE', `/api/me/e2ee/devices/${d.device_id}`);
  assert.equal(r.data.devices[0].revoked, true);
  assert.equal((await a.get(`/api/me/e2ee/keys/${b.id}`)).data.mine.length, 0);
});

test('reply keeps only the id (the quote is decrypted on the device); reply into another chat refused', async () => {
  const [a, b] = await pair();
  const m1 = (await X.send(a, b.id, { t: 'Who brings the ball?' })).data.message;
  const r = await X.send(b, a.id, { t: 'I will' }, { reply_to: m1.id });
  assert.equal(r.status, 201); assert.equal(r.data.message.reply_to, m1.id);
  const [c, d] = await pair();
  const other = (await X.send(c, d.id, { t: 'secret' })).data.message;
  assert.equal((await X.send(a, b.id, { t: 'x' }, { reply_to: other.id })).status, 400);
});

test('reactions are encrypted; one per player; removing works; strangers cannot react', async () => {
  const [a, b] = await pair();
  const m = (await X.send(a, b.id, { t: 'Goal!' })).data.message;
  let r = await b.post(`/api/me/chat/messages/${m.id}/react`, { enc: await X.seal(b, a.id, { r: '🔥', m: m.id }) });
  assert.equal(r.data.reactions.length, 1);
  assert.deepEqual(await X.open(a, b.id, r.data.reactions[0].enc), { r: '🔥', m: m.id });
  assert.ok(!db.get().prepare('SELECT enc FROM chat_reactions WHERE message_id = ?').get(m.id).enc.includes('🔥'));
  r = await b.post(`/api/me/chat/messages/${m.id}/react`, { enc: await X.seal(b, a.id, { r: '👍🏽', m: m.id }) });
  assert.equal(r.data.reactions.length, 1);
  r = await b.post(`/api/me/chat/messages/${m.id}/react`, { enc: null });
  assert.equal(r.data.reactions.length, 0);
  const stranger = await T.newCustomer();
  assert.equal((await stranger.post(`/api/me/chat/messages/${m.id}/react`, { enc: null })).status, 404);
});

test('delete for everyone: own message within one hour; the envelope is gone for both', async () => {
  const [a, b] = await pair();
  const m = (await X.send(a, b.id, { t: 'Wrong chat, sorry' })).data.message;
  assert.equal(m.can_delete, true);
  assert.equal((await b.req('DELETE', `/api/me/chat/messages/${m.id}`)).status, 403);
  assert.equal((await a.req('DELETE', `/api/me/chat/messages/${m.id}`)).status, 200);
  const seen = (await b.get(`/api/me/chat/${a.id}`)).data.messages.find((x) => x.id === m.id);
  assert.equal(seen.deleted, true); assert.equal(seen.enc, null);
  assert.equal(db.get().prepare('SELECT enc FROM chat_messages WHERE id = ?').get(m.id).enc, null);
  const old = (await X.send(a, b.id, { t: 'old one' })).data.message;
  db.get().prepare('UPDATE chat_messages SET created_at = created_at - 7200 WHERE id = ?').run(old.id);
  assert.equal((await a.req('DELETE', `/api/me/chat/messages/${old.id}`)).status, 409);
});

test('photos: encrypted on the device, stored outside the public folder, only for the two friends', async () => {
  const [a, b] = await pair();
  const plain = Buffer.from('JPEGDATA'.repeat(50));
  const sealed = await X.E.sealBytes(plain);
  await a.get('/api/csrf');
  const up = await fetch(base + '/api/me/chat-blob', { method: 'POST', body: Buffer.from(sealed.data), headers: { cookie: a.cookieHeader(), 'x-csrf-token': decodeURIComponent(a.jar.nx7_csrf), 'content-type': 'application/octet-stream' } });
  const { id } = await up.json();
  assert.equal(up.status, 201);
  const file = path.join(path.dirname(require('../src/config').dbPath), 'chat-blobs', id + '.bin');
  assert.ok(!fs.readFileSync(file).includes(Buffer.from('JPEGDATA')), 'the server only has ciphertext');
  const msg = (await X.send(a, b.id, { img: { id, key: sealed.key, iv: sealed.iv, type: 'image/jpeg' } })).data.message;
  const content = await X.open(b, a.id, (await b.get(`/api/me/chat/${a.id}`)).data.messages.find((x) => x.id === msg.id).enc);
  const got = await fetch(base + '/api/me/chat-blob/' + content.img.id, { headers: { cookie: b.cookieHeader() } });
  assert.equal(got.status, 200);
  assert.deepEqual(Buffer.from(await X.E.openBytes(new Uint8Array(await got.arrayBuffer()), content.img.key, content.img.iv)), plain);
  const stranger = await T.newCustomer();
  assert.equal((await fetch(base + '/api/me/chat-blob/' + id, { headers: { cookie: stranger.cookieHeader() } })).status, 404);
  assert.equal((await fetch(base + '/images/uploads/' + id + '.bin')).status, 404);
});

test('ticks: delivered when opened, read after reading; read receipts off hides blue ticks', async () => {
  const [a, b] = await pair();
  const m = (await X.send(a, b.id, { t: 'Ping' })).data.message;
  assert.equal(m.delivered_at, null); assert.equal(m.read_at, null);
  await b.get(`/api/me/chat/${a.id}`);
  let mine = (await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id);
  assert.ok(mine.delivered_at); assert.equal(mine.read_at, null);
  await b.post(`/api/me/chat/${a.id}/read`);
  assert.ok((await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id).read_at);
  await b.req('PUT', '/api/me/chat-prefs', { read_receipts: false });
  mine = (await a.get(`/api/me/chat/${b.id}`)).data.messages.find((x) => x.id === m.id);
  assert.equal(mine.read_at, null); assert.ok(mine.delivered_at);
});

test('chat look + privacy saved per player; last seen respects both players', async () => {
  const [a, b] = await pair();
  let r = await a.req('PUT', '/api/me/chat-prefs', { wallpaper: 'night', bubble: 'insta', text_size: 'l', enter_send: false });
  assert.deepEqual(r.data.prefs, { wallpaper: 'night', bubble: 'insta', text_size: 'l', enter_send: false, show_last_seen: true, read_receipts: true });
  r = await a.req('PUT', '/api/me/chat-prefs', { wallpaper: 'https://evil.example/x.png', text_size: 'xxl', bubble: 'red;}' });
  assert.equal(r.data.prefs.wallpaper, 'night'); assert.equal(r.data.prefs.bubble, 'insta');
  require('../src/social').touchLastSeen(b.id);
  assert.ok((await a.get(`/api/me/chat/${b.id}`)).data.friend.last_seen);
  await b.req('PUT', '/api/me/chat-prefs', { show_last_seen: false });
  assert.equal((await a.get(`/api/me/chat/${b.id}`)).data.friend.last_seen, null);
});

test('disappearing messages: same setting for both; expired messages are emptied', async () => {
  const [a, b] = await pair();
  assert.equal((await a.req('PUT', `/api/me/chat/${b.id}/disappearing`, { seconds: 123 })).status, 400);
  assert.equal((await a.req('PUT', `/api/me/chat/${b.id}/disappearing`, { seconds: 86400 })).data.disappear_seconds, 86400);
  assert.equal((await b.get(`/api/me/chat/${a.id}`)).data.disappear_seconds, 86400);
  const m = (await X.send(a, b.id, { t: 'gone tomorrow' })).data.message;
  assert.ok(m.expires_at);
  db.get().prepare('UPDATE chat_messages SET expires_at = ? WHERE id = ?').run(db.now() - 1, m.id);
  const v = (await b.get(`/api/me/chat/${a.id}`)).data.messages.find((x) => x.id === m.id);
  assert.equal(v.deleted, true); assert.equal(v.enc, null);
});

test('mute: no "new message" notice from a muted friend', async () => {
  const [a, b] = await pair();
  assert.ok((await b.req('PUT', `/api/me/chat/${a.id}/mute`, { hours: 8 })).data.muted.until);
  await X.send(a, b.id, { t: 'hi' });
  assert.ok(!db.get().prepare(`SELECT 1 FROM notifications WHERE recipient_id = ? AND event = 'chat_message'`).get(b.id));
  assert.equal((await b.req('PUT', `/api/me/chat/${a.id}/mute`, { hours: 0 })).data.muted, null);
});

test('staff have no way into private chats: no admin chat routes, no chat in admin settings or exports', async () => {
  const src = ['admin.js', 'adminOps.js', 'adminSystem.js', 'adminShop.js', 'adminSms.js'].map((f) => fs.readFileSync(path.join(__dirname, '..', 'src', 'routes', f), 'utf8')).join('\n');
  assert.ok(!/chat_messages|chat_reactions|chat_blobs|chat_devices|chat-blob/.test(src), 'admin code must not touch chat tables');
  const owner = await T.newStaff('super_admin');
  for (const u of ['/api/admin/chat', '/api/admin/chats', '/api/admin/messages']) assert.equal((await owner.get(u)).status, 404);
});

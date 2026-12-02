'use strict';
// Test helper: acts like a player's browser for end-to-end encrypted chat (same code as the site: public/assets/js/e2ee.js).
const E = require('../../public/assets/js/e2ee');

async function device(c) {
  if (!c.dev) {
    c.dev = await E.newDevice();
    const r = await c.post('/api/me/e2ee/devices', { device_id: c.dev.device_id, ecdh_pub: c.dev.ecdh_pub, sign_pub: c.dev.sign_pub, label: 'test' });
    if (r.status !== 200) throw new Error('device register failed ' + JSON.stringify(r.data));
  }
  return c.dev;
}
async function seal(c, friendId, value) {
  const me = await device(c);
  const k = (await c.get(`/api/me/e2ee/keys/${friendId}`)).data;
  return E.seal(value, [...k.friend, ...k.mine], me);
}
async function send(c, friendId, value, extra = {}) { return c.post(`/api/me/chat/${friendId}`, { enc: await seal(c, friendId, value), ...extra }); }
async function open(c, friendId, env) {
  const me = await device(c);
  const k = (await c.get(`/api/me/e2ee/keys/${friendId}`)).data;
  return E.open(env, me, async (id) => (k.signers.find((s) => s.device_id === id) || {}).sign_pub);
}
module.exports = { E, device, seal, send, open };

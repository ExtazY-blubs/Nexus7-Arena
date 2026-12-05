// The Cloudflare web-push replacement (do/shim/webpush.js) checked against the real libraries in Node:
// a message it encrypts is decrypted by http_ece (used by `web-push`), and its VAPID token verifies.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const crypto = require('node:crypto');
const root = path.resolve(__dirname, '../..');
const shim = require('../do/shim/webpush.js');
const ece = require(path.join(root, 'node_modules', 'http_ece'));
const b64u = (b) => Buffer.from(b).toString('base64url');

test('encrypted push message decrypts with http_ece (RFC 8291 aes128gcm)', async () => {
  const ua = crypto.createECDH('prime256v1'); ua.generateKeys();
  const auth = crypto.randomBytes(16);
  const body = await shim.encrypt('{"title":"Nexus7","body":"Slot freed"}', b64u(ua.getPublicKey()), b64u(auth));
  assert.equal(ece.decrypt(Buffer.from(body), { version: 'aes128gcm', privateKey: ua, authSecret: auth }).toString(), '{"title":"Nexus7","body":"Slot freed"}');
});

test('VAPID keys have the web-push format and the token verifies (RFC 8292 ES256)', async () => {
  const k = shim.generateVAPIDKeys();
  assert.equal(Buffer.from(k.publicKey, 'base64url').length, 65);
  assert.equal(Buffer.from(k.privateKey, 'base64url').length, 32);
  require(path.join(root, 'node_modules', 'web-push')).setVapidDetails('mailto:test@nexus7.invalid', k.publicKey, k.privateKey);
  const h = await shim.vapidHeader('https://push.example/send/abc', { subject: 'mailto:test@nexus7.invalid', ...k });
  const [hd, pl, sig] = h.match(/^vapid t=([^,]+), k=(.+)$/)[1].split('.');
  assert.equal(h.split('k=')[1], k.publicKey);
  const pub = Buffer.from(k.publicKey, 'base64url');
  const key = crypto.createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) }, format: 'jwk' });
  assert.ok(crypto.verify('sha256', Buffer.from(`${hd}.${pl}`), { key, dsaEncoding: 'ieee-p1363' }, Buffer.from(sig, 'base64url')));
  const claims = JSON.parse(Buffer.from(pl, 'base64url'));
  assert.equal(claims.aud, 'https://push.example');
  assert.ok(claims.exp > Date.now() / 1000 && claims.exp <= Date.now() / 1000 + 24 * 3600);
});

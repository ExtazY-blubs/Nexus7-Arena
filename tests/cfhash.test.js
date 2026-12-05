'use strict';
// v8.6 Cloudflare move: every password hash carries a second PBKDF2-SHA256 part that the Workers version can verify
// within its CPU limit. New passwords get both parts; old bcrypt-only hashes are upgraded at the next successful login.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { webcrypto } = require('crypto');
const bcrypt = require('bcryptjs');
const T = require('./helpers/setup');
const { db, Client, newCustomer } = T;
const auth = require('../src/auth');

let base;
before(async () => { base = await T.start(); });
after(() => T.stop());

/** The check the Cloudflare Worker will do (WebCrypto only, no Node APIs). */
async function workerVerify(pw, stored) {
  const part = String(stored).split('|')[1];
  if (!part) return false;
  const [alg, iter, saltB64, keyB64] = part.split('$');
  assert.equal(alg, 'pbkdf2-sha256');
  const key = await webcrypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = await webcrypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: Buffer.from(saltB64, 'base64'), iterations: Number(iter) }, key, 256);
  return Buffer.from(bits).toString('base64') === keyB64;
}

test('new hashes have a bcrypt part (checked here) and a PBKDF2 part the Worker can verify', async () => {
  const h = await auth.hashPassword('right-pass-123');
  assert.match(h, /^\$2[aby]\$12\$.{53}\|pbkdf2-sha256\$30000\$[A-Za-z0-9+/=]{24}\$[A-Za-z0-9+/=]{44}$/);
  assert.equal(await auth.checkPassword('right-pass-123', h), true);
  assert.equal(await auth.checkPassword('wrong-pass-123', h), false);
  assert.equal(await workerVerify('right-pass-123', h), true);
  assert.equal(await workerVerify('wrong-pass-123', h), false);
  assert.equal(await auth.checkPassword('right-pass-123', bcrypt.hashSync('right-pass-123', 4)), true, 'old bcrypt-only hashes still work');
});

test('old bcrypt-only hashes get the Cloudflare part at the next successful login (customer and staff), not on a failed one', async () => {
  const c = await newCustomer();
  const row = () => db.get().prepare('SELECT id, password_hash FROM customers WHERE mobile = ?').get(c.mobile);
  assert.equal(auth.hasCfHash(row().password_hash), true, 'registration stores both parts');
  db.get().prepare('UPDATE customers SET password_hash = ? WHERE id = ?').run(bcrypt.hashSync('sample-pass-123', 4), row().id);
  const bad = await new Client().post('/api/auth/login', { identifier: c.mobile, password: 'not-the-password' });
  assert.equal(bad.status, 401);
  assert.equal(auth.hasCfHash(row().password_hash), false, 'a failed login changes nothing');
  const ok = await new Client().post('/api/auth/login', { identifier: c.mobile, password: 'sample-pass-123' });
  assert.equal(ok.status, 200);
  assert.equal(await workerVerify('sample-pass-123', row().password_hash), true);
  assert.equal((await new Client().post('/api/auth/login', { identifier: c.mobile, password: 'sample-pass-123' })).status, 200, 'still signs in');

  const username = 'cfhash_staff';
  db.get().prepare(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at) VALUES ('Sample staff', ?, ?, 'manager', 'active', ?)`)
    .run(username, bcrypt.hashSync('staff-password-123', 4), db.now());
  const sc = new Client();
  await sc.get(require('../src/adminGate').staffPath() + '/'); // hidden staff entrance
  const s = await sc.post('/api/admin/auth/login', { username, password: 'staff-password-123' });
  assert.equal(s.status, 200, JSON.stringify(s.data));
  const sh = db.get().prepare('SELECT password_hash FROM staff WHERE username = ?').get(username).password_hash;
  assert.equal(await workerVerify('staff-password-123', sh), true);
});

'use strict';
// v5.7: Gmail sending (built-in SMTP, no packages) and staff e-mail confirmation.
// A local MOCK mail server stands in for smtp.gmail.com — no real e-mail is sent by these tests.
process.env.NX7_SMTP_PLAIN = '1'; // tests only: talk to the mock server without TLS
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('net');
const T = require('./helpers/setup');
const { db, newStaff, Client } = T;
const settings = require('../src/settings');

let base, owner, manager, mock, mockPort;
const mails = [];
const APP_PASSWORD = 'sampleapppassword'; // SAMPLE

function startMock() {
  mock = net.createServer((sock) => {
    sock.setEncoding('utf8');
    let buf = '', inData = false, data = '', user = '', step = null, cur = {};
    const say = (l) => sock.write(l + '\r\n');
    say('220 mock.smtp ready');
    sock.on('data', (d) => {
      buf += d;
      let i;
      while ((i = buf.indexOf('\r\n')) >= 0) {
        const line = buf.slice(0, i); buf = buf.slice(i + 2);
        if (inData) {
          if (line === '.') { inData = false; cur.data = data; mails.push(cur); cur = {}; data = ''; say('250 2.0.0 OK queued'); } else data += (line.startsWith('..') ? line.slice(1) : line) + '\r\n';
          continue;
        }
        if (step === 'user') { user = Buffer.from(line, 'base64').toString(); step = 'pass'; say('334 UGFzc3dvcmQ6'); continue; }
        if (step === 'pass') { step = null; const pass = Buffer.from(line, 'base64').toString(); if (pass === APP_PASSWORD) { cur.user = user; say('235 2.7.0 Accepted'); } else say('535 5.7.8 Username and Password not accepted'); continue; }
        if (/^EHLO/i.test(line)) { sock.write('250-mock.smtp\r\n250-AUTH LOGIN PLAIN\r\n250 8BITMIME\r\n'); continue; }
        if (/^AUTH LOGIN/i.test(line)) { step = 'user'; say('334 VXNlcm5hbWU6'); continue; }
        if (/^MAIL FROM:/i.test(line)) { cur.from = line.slice(10).replace(/[<>]/g, ''); say('250 OK'); continue; }
        if (/^RCPT TO:/i.test(line)) { cur.to = line.slice(8).replace(/[<>]/g, ''); say('250 OK'); continue; }
        if (/^DATA/i.test(line)) { inData = true; say('354 Go ahead'); continue; }
        if (/^QUIT/i.test(line)) { say('221 bye'); sock.end(); continue; }
        say('502 unknown');
      }
    });
    sock.on('error', () => {});
  }).listen(0, '127.0.0.1');
  return new Promise((ok) => mock.once('listening', () => { mockPort = mock.address().port; ok(); }));
}
const bodyOf = (m) => Buffer.from(m.data.split('\r\n\r\n').slice(1).join('').replace(/\r\n/g, ''), 'base64').toString('utf8');
const subjectOf = (m) => (m.data.match(/^Subject: (.*)$/m) || [])[1];
const waitMail = async (n) => { for (let i = 0; i < 100 && mails.length < n; i++) await new Promise((r) => setTimeout(r, 30)); assert.ok(mails.length >= n, 'mail not delivered'); return mails[n - 1]; };
const tokenIn = (m) => bodyOf(m).match(/verify-email\?t=([\w-]+)/)[1];
const staffRow = (u) => db.get().prepare('SELECT * FROM staff WHERE username = ?').get(u);

before(async () => {
  base = await T.start();
  await startMock();
  owner = await newStaff('super_admin', 'sv_owner');
  manager = await newStaff('manager', 'sv_manager');
});
after(() => { mock.close(); T.stop(); });

function useGmail(pass = APP_PASSWORD) {
  // Direct settings: the mock listens on 127.0.0.1:<random port>, which the admin form (465/587, real host names) rejects on purpose.
  settings.set('email_provider', 'smtp'); settings.set('email_smtp_host', '127.0.0.1'); settings.set('email_smtp_port', mockPort);
  settings.set('email_smtp_user', 'venue.sample@gmail.com'); settings.set('email_smtp_pass', pass); settings.set('email_last_test', null);
}

test('Gmail settings: the App Password is never sent back; a wrong one fails honestly; the right one passes the test', async () => {
  let r = await owner.patch('/api/admin/messaging', { email_provider: 'smtp', email_smtp_user: 'venue.sample@gmail.com', email_smtp_pass: 'abcd efgh ijkl mnop', email_smtp_port: 465 });
  assert.equal(r.status, 200);
  const cfg = (await owner.get('/api/admin/messaging')).data.config;
  assert.equal(cfg.email_smtp_pass_set, true);
  assert.doesNotMatch(JSON.stringify(cfg), /abcd|mnop/);
  assert.equal(settings.get('email_smtp_pass'), 'abcdefghijklmnop'); // spaces Google shows are removed
  assert.equal((await owner.patch('/api/admin/messaging', { email_smtp_port: 25 })).status, 400);

  useGmail('wrong-password');
  r = await owner.post('/api/admin/messaging/test', { channel: 'email', to: 'owner.sample@example.com' });
  assert.equal(r.data.ok, false); assert.match(r.data.detail, /not accepted/);

  useGmail();
  r = await owner.post('/api/admin/messaging/test', { channel: 'email', to: 'owner.sample@example.com' });
  assert.equal(r.data.ok, true, JSON.stringify(r.data));
  const m = await waitMail(1);
  assert.equal(m.user, 'venue.sample@gmail.com'); assert.equal(m.from, 'venue.sample@gmail.com'); assert.equal(m.to, 'owner.sample@example.com');
});

test('adding staff with their Gmail e-mails a one-time link; opening it confirms them', async () => {
  const n0 = mails.length;
  const r = await owner.post('/api/admin/staff', { full_name: 'Sample Desk One', username: 'sv_desk1', email: 'desk.one.sample@gmail.com', role: 'booking_staff', password: 'sample-desk-pass-1' });
  assert.equal(r.status, 201); assert.equal(r.data.verification.status, 'queued');
  const m = await waitMail(n0 + 1);
  assert.equal(m.to, 'desk.one.sample@gmail.com'); assert.match(subjectOf(m), /Confirm your Nexus7 Arena staff e-mail/);
  const tok = tokenIn(m);
  const page = await fetch(`${base}/verify-email?t=${tok}`);
  assert.equal(page.status, 200); assert.match(await page.text(), /E-mail confirmed/);
  assert.ok(staffRow('sv_desk1').email_verified_at);
  const again = await fetch(`${base}/verify-email?t=${tok}`);
  assert.match(await again.text(), /Already confirmed/);
  assert.equal((await fetch(`${base}/verify-email?t=made-up-token`)).status, 400);
  const list = (await owner.get('/api/admin/staff')).data.staff.find((s) => s.username === 'sv_desk1');
  assert.equal(list.email_verified, true); assert.equal(list.verified_via_default, false);
  // A new e-mail address must be confirmed again; old links stop working.
  await owner.patch(`/api/admin/staff/${list.id}`, { email: 'desk.one.new.sample@gmail.com' });
  assert.equal(staffRow('sv_desk1').email_verified_at, null);
});

test('staff without a Gmail use the default Gmail: the link goes to the Super Admin, who confirms them', async () => {
  assert.equal((await manager.patch('/api/admin/security', { staff_default_email: 'x@example.com' })).status, 403);
  assert.equal((await owner.patch('/api/admin/security', { staff_default_email: 'owner.default.sample@gmail.com' })).status, 200);
  assert.doesNotMatch(JSON.stringify((await new Client().get('/api/public/info')).data), /owner\.default/);
  const n0 = mails.length;
  const r = await owner.post('/api/admin/staff', { full_name: 'Sample Counter Two', username: 'sv_counter2', role: 'sales_staff', password: 'sample-counter-pass-2' });
  assert.equal(r.data.verification.uses_default, true);
  const m = await waitMail(n0 + 1);
  assert.equal(m.to, 'owner.default.sample@gmail.com'); assert.match(bodyOf(m), /Sample Counter Two/);
  assert.match(await (await fetch(`${base}/verify-email?t=${tokenIn(m)}`)).text(), /E-mail confirmed/);
  const row = (await owner.get('/api/admin/staff')).data.staff.find((s) => s.username === 'sv_counter2');
  assert.equal(row.email_verified, true); assert.equal(row.verified_via_default, true);
  assert.doesNotMatch(JSON.stringify(row), /owner\.default/);
});

test('"must confirm before signing in": only after a successful Gmail test; unconfirmed staff wait, Super Admins never locked out', async () => {
  settings.set('email_last_test', null);
  assert.equal((await owner.patch('/api/admin/security', { staff_email_verification_required: true })).data.error, 'email_not_tested');
  useGmail(); assert.equal((await owner.post('/api/admin/messaging/test', { channel: 'email', to: 'owner.sample@example.com' })).data.ok, true);
  assert.equal((await owner.patch('/api/admin/security', { staff_email_verification_required: true })).status, 200);

  // sv_desk1 changed e-mail and is unconfirmed now.
  const c = new Client(); await c.get(require('../src/adminGate').adminPath() + '/');
  let r = await c.post('/api/admin/auth/login', { username: 'sv_desk1', password: 'sample-desk-pass-1' });
  assert.equal(r.status, 403); assert.equal(r.data.error, 'email_unverified');
  // A fresh link, opened → can sign in.
  const n0 = mails.length;
  await owner.post(`/api/admin/staff/${staffRow('sv_desk1').id}/verify-email`);
  const m = await waitMail(n0 + 1);
  assert.equal(m.to, 'desk.one.new.sample@gmail.com');
  await fetch(`${base}/verify-email?t=${tokenIn(m)}`);
  r = await c.post('/api/admin/auth/login', { username: 'sv_desk1', password: 'sample-desk-pass-1' });
  assert.equal(r.status, 200);
  // Super Admin without a confirmed e-mail still gets in.
  assert.equal(staffRow('sv_owner').email_verified_at, null);
  assert.equal((await newStaff('super_admin', 'sv_owner2')) instanceof Client, true);
  settings.set('staff_email_verification_required', false);
});

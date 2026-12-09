'use strict';
// v5.13: Gmail is the main (free) channel for one-time codes; SIM SMS stays hidden until switched on in Admin.
// Also: staff "forgot password" while signed in, security headers (v8.26: no speculation rules; pages switch in place).
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, db } = T;
const settings = require('../src/settings');

before(async () => { await T.start(); });
after(() => T.stop());

const human = async (c) => { const hc = (await c.get('/api/auth/human-check')).data; return { human_token: hc.token, human_answer: hc.question.split('+').reduce((a, x) => a + Number(x), 0) }; };
const clearLimits = () => db.get().prepare(`DELETE FROM rate_limits WHERE bucket LIKE 'guest_%' OR bucket LIKE 'otp%' OR bucket LIKE 'forgot%' OR bucket LIKE 'staff_self_forgot%'`).run();
// A connected, tested Gmail (providers are never really called in tests).
function gmailOn() { settings.set('email_provider', 'http'); settings.set('email_http_url', 'https://mail.example.test/send'); settings.set('email_last_test', { at: db.now(), ok: true, detail: 'ok' }); }
function gmailOff() { settings.set('email_provider', 'none'); settings.set('email_http_url', ''); settings.set('email_last_test', null); }
async function live(fn) { settings.set('go_live', true); try { await fn(); } finally { settings.set('go_live', false); gmailOff(); settings.set('sms_module_enabled', false); } }

test('SIM SMS is off by default: SMS never counts as ready and the admin can switch it on and off', async () => {
  assert.equal(settings.get('sms_module_enabled'), false);
  const owner = await T.newStaff('super_admin');
  let m = (await owner.get('/api/admin/messaging')).data;
  assert.equal(m.config.sms_module_enabled, false); assert.equal(m.providers.sms.module_enabled, false);
  assert.equal((await owner.get('/api/admin/meta')).data.settings.sms_module_enabled, false);
  // even a configured + tested SMS gateway is not used while the module is off
  settings.set('sms_provider', 'http'); settings.set('sms_http_url', 'https://sms.example.test/send'); settings.set('sms_last_test', { at: db.now(), ok: true, detail: 'ok' });
  await live(async () => {
    assert.equal((await new Client().get('/api/public/info')).data.settings.sms_ready, false);
    let r = await owner.patch('/api/admin/messaging', { sms_module_enabled: true });
    assert.equal(r.status, 200);
    assert.equal((await owner.get('/api/admin/meta')).data.settings.sms_module_enabled, true);
    assert.equal((await new Client().get('/api/public/info')).data.settings.sms_ready, true);
    r = await owner.patch('/api/admin/messaging', { sms_module_enabled: false });
    assert.equal((await new Client().get('/api/public/info')).data.settings.sms_ready, false);
  });
  settings.set('sms_provider', 'none'); settings.set('sms_http_url', ''); settings.set('sms_last_test', null);
  // only staff who may manage notifications can flip it
  const cashier = await T.newStaff('cashier');
  assert.equal((await cashier.patch('/api/admin/messaging', { sms_module_enabled: true })).status, 403);
  assert.equal(settings.get('sms_module_enabled'), false);
});

test('live with Gmail: guest code goes by e-mail (free), never shown on screen; no e-mail and no SMS = honest error', async () => {
  await live(async () => {
    gmailOn(); clearLimits();
    const s = (await new Client().get('/api/public/info')).data.settings;
    assert.equal(s.email_ready, true); assert.equal(s.sms_ready, false); assert.equal(s.otp_channel, 'email'); assert.equal(s.guest_booking_enabled, true);
    const g = new Client();
    let r = await g.post('/api/auth/guest/start', { name: 'Gmail Guest', mobile: '01822334455', email: 'guest.sample@gmail.com', ...(await human(g)) });
    assert.equal(r.status, 200, JSON.stringify(r.data)); assert.equal(r.data.via, 'email'); assert.equal(r.data.test_code, undefined);
    const out = db.get().prepare(`SELECT * FROM outbox_messages WHERE purpose = 'otp:guest' ORDER BY id DESC LIMIT 1`).get();
    assert.equal(out.channel, 'email'); assert.equal(out.recipient, 'guest.sample@gmail.com'); assert.equal(out.status, 'queued');
    // the code was keyed to the mobile: verifying with the right code works
    const code = out.body.match(/\b(\d{6})\b/)[1];
    r = await g.post('/api/auth/guest/verify', { mobile: '01822334455', name: 'Gmail Guest', code });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // no e-mail given (and SIM SMS off): asked for a Gmail, nothing sent
    const g2 = new Client();
    r = await g2.post('/api/auth/guest/start', { name: 'No Mail', mobile: '01822334466', ...(await human(g2)) });
    assert.equal(r.status, 400); assert.equal(r.data.fields.email, 'Required.');
    r = await g2.post('/api/auth/guest/start', { name: 'Bad Mail', mobile: '01822334466', email: 'not-an-email', ...(await human(g2)) });
    assert.equal(r.status, 400); assert.equal(r.data.fields.email, 'Invalid e-mail.');
  });
});

test('forgot password: code e-mailed to the account e-mail; same answer for unknown accounts (no account discovery)', async () => {
  const c = await T.newCustomer();
  db.get().prepare('UPDATE customers SET email = ? WHERE mobile = ?').run('player.sample@gmail.com', c.mobile);
  await live(async () => {
    gmailOn(); clearLimits();
    const a = new Client();
    const r1 = await a.post('/api/auth/forgot', { identifier: c.mobile, ...(await human(a)) });
    assert.equal(r1.status, 200); assert.equal(r1.data.via, 'email'); assert.equal(r1.data.test_code, undefined);
    const out = db.get().prepare(`SELECT * FROM outbox_messages WHERE purpose = 'otp:reset' ORDER BY id DESC LIMIT 1`).get();
    assert.equal(out.channel, 'email'); assert.equal(out.recipient, 'player.sample@gmail.com');
    const code = out.body.match(/\b(\d{6})\b/)[1];
    const r = await a.post('/api/auth/reset', { identifier: c.mobile, code, new_password: 'brand-new-pass-1', confirm_password: 'brand-new-pass-1' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const b = new Client();
    const r2 = await b.post('/api/auth/forgot', { identifier: '01999999999', ...(await human(b)) });
    assert.equal(r2.status, 200); assert.equal(r2.data.via, 'email');
    assert.deepEqual(Object.keys(r1.data).sort(), Object.keys(r2.data).sort());
  });
});

test('signed-in staff can ask for a reset link: e-mailed when Gmail works, shown only in test mode otherwise', async () => {
  const s = await T.newStaff('booking_staff');
  clearLimits();
  let r = await s.post('/api/admin/me/forgot-password');
  assert.equal(r.status, 200); assert.equal(r.data.sent, false); assert.match(r.data.test_link, /#reset=[\w-]+$/); // test mode (not live)
  await live(async () => {
    clearLimits();
    r = await s.post('/api/admin/me/forgot-password');
    assert.equal(r.status, 409); assert.ok(!r.data.test_link); // live, no Gmail on the account and no default: honest message
    db.get().prepare(`UPDATE staff SET email = 'desk.sample@gmail.com' WHERE role = 'booking_staff'`).run();
    gmailOn();
    r = await s.post('/api/admin/me/forgot-password');
    assert.equal(r.status, 200); assert.equal(r.data.sent, true); assert.equal(r.data.to_hint, 'de***@gmail.com'); assert.ok(!r.data.test_link);
    const out = db.get().prepare(`SELECT * FROM outbox_messages WHERE purpose = 'staff_reset' ORDER BY id DESC LIMIT 1`).get();
    assert.equal(out.recipient, 'desk.sample@gmail.com'); assert.equal(out.sensitive, 1);
  });
  // not reachable without a staff session
  assert.equal((await new Client().post('/api/admin/me/forgot-password')).status, 404);
});

test('security headers and instant page switches', async () => {
  const c = new Client();
  const r = await c.get('/');
  const csp = r.headers.get('content-security-policy');
  for (const d of ["object-src 'none'", "base-uri 'self'", "frame-ancestors 'none'", "form-action 'self'", "script-src-attr 'none'"]) assert.ok(csp.includes(d), d);
  assert.match(r.headers.get('permissions-policy'), /microphone=\(\)/);
  assert.match(r.headers.get('permissions-policy'), /camera=\(self\)/);
  assert.equal(r.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.equal(r.headers.get('cross-origin-opener-policy'), 'same-origin-allow-popups');
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff');
  // v8.26: pages switch in place (app.js reads the next page itself), so the browser is no longer asked to prerender
  // whole pages; old cached pages that still ask for the rules get an empty list (nothing runs in the background).
  assert.equal(r.headers.get('speculation-rules'), null);
  const sr = await fetch((await T.start()) + '/speculation-rules.json');
  assert.equal(sr.headers.get('content-type').split(';')[0], 'application/speculationrules+json');
  const rules = await sr.json();
  assert.ok(!rules.prerender && !(rules.prefetch || []).length);
  assert.equal((await c.get('/api/public/info')).headers.get('speculation-rules'), null);
});

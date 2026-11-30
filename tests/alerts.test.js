'use strict';
// v5.6: staff sign-in alerts go to a private Super Admin address; the venue details are the real Joydebpur ones.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { db, newStaff } = T;
const settings = require('../src/settings');

let owner, manager, base;
const ALERT = 'owner.alerts@example.com'; // SAMPLE test address
const alerts = () => db.get().prepare(`SELECT * FROM outbox_messages WHERE purpose = 'staff_login_alert' ORDER BY id`).all();

before(async () => {
  base = await T.start();
  owner = await newStaff('super_admin', 'al_owner');
  manager = await newStaff('manager', 'al_manager');
});
after(() => T.stop());

test('venue details are the real ones (Joydebpur, Gazipur) and the sample e-mail is gone', async () => {
  const s = (await new T.Client().get('/api/public/info')).data.settings;
  assert.equal(s.business_phone, '+880 1518-974500');
  assert.equal(s.business_area_en, 'Joydebpur'); assert.equal(s.business_city_en, 'Gazipur');
  assert.match(s.business_address_en, /Banggal Gach, Joydebpur, Gazipur 1700/);
  assert.equal(s.business_email, '');
  assert.equal(s.whatsapp_number, '+8801518974500');
  assert.equal(s.social_facebook, 'https://www.facebook.com/share/1KcKYZbKxt/');
  assert.doesNotMatch(JSON.stringify(s), /Uttara|hello@nexus7arena\.com/);
});

test('only the Super Admin sets the alert address; it never appears in public or general settings', async () => {
  assert.equal((await manager.patch('/api/admin/security', { login_alert_email: 'x@example.com' })).status, 403);
  assert.equal((await owner.patch('/api/admin/security', { login_alert_email: 'not-an-email' })).status, 400);
  assert.equal((await owner.patch('/api/admin/security', { login_alert_email: ALERT })).status, 200);
  assert.equal((await owner.get('/api/admin/security')).data.login_alert.email, ALERT);
  assert.doesNotMatch(JSON.stringify((await new T.Client().get('/api/public/info')).data), /owner\.alerts/);
  assert.doesNotMatch(JSON.stringify((await manager.get('/api/admin/settings')).data), /owner\.alerts/);
  // The audit log keeps only a masked form.
  const a = db.get().prepare(`SELECT * FROM audit_logs WHERE action = 'security.login_alert_email' ORDER BY id DESC`).get();
  assert.doesNotMatch(a.new_values, /owner\.alerts@/); assert.match(a.new_values, /@example\.com/);
});

test('every staff sign-in queues an alert to that address (honestly "not connected" without an e-mail provider)', async () => {
  const n0 = alerts().length;
  const c = await newStaff('booking_staff', 'al_desk'); // newStaff signs in through the real login route
  const list = alerts();
  assert.equal(list.length, n0 + 1);
  const m = list[list.length - 1];
  assert.equal(m.channel, 'email'); assert.equal(m.recipient, ALERT);
  assert.equal(m.status, 'not_configured');
  assert.match(m.subject, /Staff sign-in/); assert.match(m.body, /al_desk/); assert.match(m.body, /IP address/);
  // A wrong password sends no "signed in" alert.
  const bad = new T.Client();
  await bad.get(require('../src/adminGate').adminPath() + '/');
  await bad.post('/api/admin/auth/login', { username: 'al_desk', password: 'wrong-password' });
  assert.equal(alerts().length, n0 + 1);
  // Clearing the address switches alerts off.
  assert.equal((await owner.patch('/api/admin/security', { login_alert_email: '' })).status, 200);
  await newStaff('viewer', 'al_viewer');
  assert.equal(alerts().length, n0 + 1);
  assert.equal(settings.get('staff_login_alert_email'), '');
  void c;
});

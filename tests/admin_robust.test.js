'use strict';
// v8.28.2 bugs found by sending every API route empty and malformed requests:
//  - editing a discount always failed (the update wrote a column only coupons have)
//  - two backups in the same second failed ("output file already exists")
//  - a price quote sent without a JSON body crashed instead of answering "choose a facility"
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client, newStaff } = T;

let admin;
before(async () => { await T.start(); admin = await newStaff('super_admin', 'robust_owner'); });
after(() => T.stop());

test('a discount can be created and then edited', async () => {
  const c = await admin.post('/api/admin/discounts', { name: 'SAMPLE Eid offer', kind: 'occasion', value_type: 'percent', value: 10 });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const e = await admin.req('PATCH', '/api/admin/discounts/' + c.data.id, { value: 15, active: false });
  assert.equal(e.status, 200, JSON.stringify(e.data));
  const row = T.db.get().prepare('SELECT value, active, name FROM discounts WHERE id = ?').get(c.data.id);
  assert.deepEqual({ ...row }, { value: 15, active: 0, name: 'SAMPLE Eid offer' });
  const bad = await admin.req('PATCH', '/api/admin/discounts/' + c.data.id, { value: 150 });
  assert.equal(bad.status, 400, 'an impossible percentage is refused, not saved');
  assert.equal((await admin.req('PATCH', '/api/admin/discounts/999999', { value: 5 })).status, 404);
});

test('two backups straight after each other both succeed', async () => {
  const a = await admin.post('/api/admin/backups', {});
  const b = await admin.post('/api/admin/backups', {});
  assert.equal(a.status, 201, JSON.stringify(a.data));
  assert.equal(b.status, 201, JSON.stringify(b.data));
  assert.ok(b.data.backups.length >= 1);
});

test('a price quote without a JSON body is a clear 4xx, not a crash', async () => {
  const g = new Client();
  await g.get('/api/csrf');
  const r = await g.req('POST', '/api/public/quote'); // no body at all
  assert.ok(r.status >= 400 && r.status < 500, 'status ' + r.status);
});

test('the "Show in website Offers" switch is on coupons and really shows / hides the code', async () => {
  const g = new Client();
  const offers = async () => (await g.get('/api/public/home')).data.offers.map((o) => o.code);
  const c = await admin.post('/api/admin/coupons', { code: 'SAMPLEOFFER', value_type: 'percent', value: 5, show_public: true });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  assert.ok((await offers()).includes('SAMPLEOFFER'), 'ticked when created -> shown');
  assert.equal((await admin.req('PATCH', '/api/admin/coupons/' + c.data.id, { show_public: false })).status, 200);
  assert.ok(!(await offers()).includes('SAMPLEOFFER'), 'unticked on edit -> hidden');
  assert.equal((await admin.req('PATCH', '/api/admin/coupons/' + c.data.id, { show_public: true })).status, 200);
  assert.ok((await offers()).includes('SAMPLEOFFER'), 'ticked again on edit -> shown');
  assert.equal((await admin.req('PATCH', '/api/admin/coupons/' + c.data.id, { value: 7 })).status, 200);
  assert.ok((await offers()).includes('SAMPLEOFFER'), 'an edit that does not touch the switch keeps it');
});

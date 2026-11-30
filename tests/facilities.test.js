'use strict';
// v5.8: facility status (Available / On hold / Coming soon), adding a new facility, and the shop's two sections.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client } = T;

before(async () => { await T.start(); });
after(() => T.stop());

test('admin switches a facility between Available, On hold and Coming soon; only Available can be booked', async () => {
  const admin = await T.newStaff('super_admin');
  const pub = new Client();
  const status = async (code) => (await pub.get('/api/public/info')).data.activities.find((a) => a.code === code);
  assert.equal((await status('badminton')).status, 'available');

  let r = await admin.patch('/api/admin/activities/badminton', { status: 'coming_soon' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let a = await status('badminton');
  assert.equal(a.status, 'coming_soon'); assert.equal(a.active, false); assert.equal(a.closed_reason, 'Coming soon');
  r = await pub.get('/api/public/availability?activity=badminton&date=' + new Date(Date.now() + 864e5).toISOString().slice(0, 10));
  assert.equal(r.status, 409);

  await admin.patch('/api/admin/activities/badminton', { status: 'on_hold', closed_reason: 'Floor repair' });
  a = await status('badminton'); assert.equal(a.status, 'on_hold'); assert.equal(a.closed_reason, 'Floor repair');

  await admin.patch('/api/admin/activities/badminton', { status: 'available' });
  a = await status('badminton'); assert.equal(a.status, 'available'); assert.equal(a.active, true); assert.equal(a.closed_reason, null);

  r = await admin.patch('/api/admin/activities/badminton', { status: 'deleted' });
  assert.equal(r.status, 400);
});

test('admin adds a new facility; it starts as Coming soon with its own areas and photo slot', async () => {
  const admin = await T.newStaff('super_admin');
  let r = await admin.post('/api/admin/activities', { name_en: 'Table Tennis', name_bn: 'টেবিল টেনিস', unit_mode: 'one_unit', units: 2, unit_label: 'Table' });
  assert.equal(r.status, 201, JSON.stringify(r.data)); assert.equal(r.data.code, 'table_tennis');
  const a = (await new Client().get('/api/public/info')).data.activities.find((x) => x.code === 'table_tennis');
  assert.equal(a.status, 'coming_soon'); assert.deepEqual(a.units.map((u) => u.name_en), ['Table 01', 'Table 02']);
  r = await admin.post('/api/admin/activities', { name_en: 'Table Tennis' });
  assert.equal(r.status, 409);
  r = await admin.post('/api/admin/activities', { name_en: 'Steam Room', unit_mode: 'capacity', capacity: 8 });
  assert.equal(r.status, 201);
  r = await admin.patch('/api/admin/activities/table_tennis', { status: 'available' });
  assert.equal(r.status, 200);
  const day = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  r = await new Client().get('/api/public/availability?activity=table_tennis&date=' + day);
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // A booking-only staff member cannot add facilities.
  const desk = await T.newStaff('booking_staff');
  r = await desk.post('/api/admin/activities', { name_en: 'Squash' });
  assert.equal(r.status, 403);
});

test('shop products carry a section: Food & Drinks or Sports Gear (gear items are labelled SAMPLE)', async () => {
  const d = (await new Client().get('/api/public/products')).data;
  const gear = d.products.filter((p) => p.section === 'gear');
  const food = d.products.filter((p) => p.section === 'food');
  assert.ok(gear.length >= 9 && food.length >= 7, `gear ${gear.length} food ${food.length}`);
  for (const p of gear.filter((x) => x.sku?.startsWith('GEAR-') || /Boots|Cricket|Racket|Shuttle|Gloves|Jersey|T-shirt|Football \(/.test(x.name_en))) {
    assert.ok(p.image && p.image.startsWith('/assets/menu/gear-'), p.name_en);
  }
  assert.ok(gear.every((p) => p.is_sample || /Socks/.test(p.name_en)));
  assert.ok(d.categories.some((c) => c.section === 'gear' && c.name_en === 'Equipment'));
});

test('before launch: "Remove SAMPLE items" clears the demo gear so the go-live check passes (own items stay)', async () => {
  const boss = await T.newStaff('super_admin');
  const own = await boss.post('/api/admin/items/products', { name_en: 'Own Item Test', selling_price: 99 });
  assert.equal(own.status, 201);
  let ov = await boss.get('/api/admin/overview');
  const before = ov.data.sample_data;
  const r = await boss.post('/api/admin/items/products/remove-sample');
  assert.equal(r.status, 200); assert.ok(r.data.removed >= 9);
  const left = (await boss.get('/api/admin/items/products')).data.products;
  assert.ok(left.every((p) => !p.is_sample)); assert.ok(left.some((p) => p.name_en === 'Own Item Test'));
  const pub = (await new T.Client().get('/api/public/products')).data.products;
  assert.ok(!pub.some((p) => p.is_sample));
  ov = await boss.get('/api/admin/overview');
  assert.equal(before, true); assert.equal(ov.data.sample_data, false);
  // a role without products.edit cannot do it
  const desk = await T.newStaff('booking_staff');
  assert.equal((await desk.post('/api/admin/items/products/remove-sample')).status, 403);
});

test('launch safety: placeholder Nagad / Rocket / Bank numbers are never offered to customers; real bKash stays', async () => {
  const d = (await new T.Client().get('/api/public/info')).data;
  const shown = JSON.stringify(d.payment_methods);
  for (const fake of ['01800777007', '01900777007', '1041070098211']) assert.ok(!shown.includes(fake), fake + ' is shown');
  assert.ok(shown.includes('01989388088'), 'real bKash merchant number missing');
});

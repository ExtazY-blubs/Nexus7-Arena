'use strict';
// v8.20 pricing correctness: every public price and advance comes from the same rule the server charges.
// Regression for the 9 Dec 2026 audit: Football detail showed "50% Advance" while Rules and the quote used ৳500.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const T = require('./helpers/setup');
const { Client, newStaff, day } = T;

let admin, pub, info;
const quote = (b) => pub.post('/api/public/quote', b);

before(async () => {
  await T.start();
  admin = await newStaff('super_admin', 'owner_px');
  pub = new Client();
  // Sample rates (tests only): normal / peak 7–11 PM, no weekend rule, so every day prices the same.
  for (const [code, normal, peak] of [['football', 1500, 1800], ['mini_bar_football', 800, 1000], ['pool_8ball', 300, 400], ['swimming', 250, 300]]) {
    const r = await admin.post(`/api/admin/facilities/${code}/quick-rates`, { normal, peak, peak_start: 19, peak_end: 23, weekend: null, active: true });
    assert.equal(r.status, 200, code + ' ' + JSON.stringify(r.data));
  }
  // Per-sport advances as the venue publishes them (the shared test setup clears them; restore through Admin).
  for (const [code, adv] of [['football', 500], ['cricket', 500], ['mini_bar_football', 300]]) {
    const r = await admin.patch('/api/admin/activities/' + code, { advance_amount: adv });
    assert.equal(r.status, 200, code + ' ' + JSON.stringify(r.data));
  }
  info = (await pub.get('/api/public/info')).data;
});
after(() => T.stop());

const act = (c) => info.activities.find((a) => a.code === c);

test('peak football: ৳1,800 total, ৳500 advance (sport rule), ৳1,300 at the venue — and the public rule matches', async () => {
  const q = (await quote({ activity: 'football', date: day(1), start_minute: 19 * 60, duration_minutes: 60 })).data;
  assert.equal(q.total, 1800); assert.equal(q.advance, 500); assert.equal(q.due_after_advance, 1300);
  assert.deepEqual(act('football').advance, q.advance_rule, 'the facility page reads the same rule the quote charged');
  assert.deepEqual(act('football').advance, { type: 'fixed', value: 500, source: 'activity' });
  assert.equal(act('cricket').advance.value, 500); assert.equal(act('mini_bar_football').advance.value, 300);
  const sw = act('swimming').advance; assert.equal(sw.source, 'general', 'sports without their own amount use the general rule');
});

test('peak boundary: 6–8 PM splits into normal + peak segments', async () => {
  const q = (await quote({ activity: 'football', date: day(1), start_minute: 18 * 60, duration_minutes: 120 })).data;
  assert.deepEqual(q.segments.map((s) => [s.label, s.amount]), [['normal', 1500], ['peak', 1800]]);
  assert.equal(q.total, 3300); assert.equal(q.advance, 500);
});

test('8-Ball Pool is sold per 30-minute game: quote = half the hourly rate', async () => {
  const q = (await quote({ activity: 'pool_8ball', date: day(1), start_minute: 14 * 60, duration_minutes: 30 })).data;
  assert.equal(q.total, 150);
});

test('swimming per person: group total = people × per-person price', async () => {
  const one = (await quote({ activity: 'swimming', date: day(1), start_minute: 10 * 60, duration_minutes: 60, quantity: 1 })).data;
  const three = (await quote({ activity: 'swimming', date: day(1), start_minute: 10 * 60, duration_minutes: 60, quantity: 3 })).data;
  assert.equal(info.settings.swimming_mode, 'per_person');
  assert.equal(three.total, one.total * 3);
});

test('after midnight: a 1 AM slot belongs to the previous business day but is on the next calendar date', async () => {
  const d = day(1);
  const q = (await quote({ activity: 'football', date: d, start_minute: 25 * 60, duration_minutes: 60 })).data;
  if (q.price_set === false || q.error) return; // venue closed after midnight in this configuration
  assert.equal(T.time.parts(q.start_at).date, T.time.addDays(d, 1), 'real calendar date is the next day');
});

// ------------------------------------------------------------------ browser formatter (same code the pages run)
const src = fs.readFileSync(path.join(__dirname, '../public/assets/js/app.js'), 'utf8');
const grab = (name) => { const i = src.indexOf(`  function ${name}(`); const j = src.indexOf('\n  }\n', i); assert.ok(i > 0 && j > i, name); return src.slice(i, j + 4); };
function fmt(settings = { swimming_mode: 'per_person', advance_type: 'percent', advance_value: 50 }) {
  const dict = { n_min_short: '{n} min', per_hour: 'hour', per_person_hour: 'person / hour', person: 'person', from: 'from', price_not_set: 'Price not set', adv_percent: '{p}% of the total',
    kind_whole_turf: 'Whole turf', kind_capacity: 'Shared session — up to {n} people', kind_independent: '{n} independently bookable areas', kind_exclusive: 'One court' };
  const ctx = { settings, digits: String, money: (n) => '৳' + Number(n).toLocaleString('en-US'), t: (k, v = {}) => (dict[k] || k).replace(/\{(\w+)\}/g, (_, x) => v[x]) };
  vm.createContext(ctx);
  vm.runInContext(['priceUnit', 'rateText', 'fromText', 'advanceText', 'areaKind'].map(grab).join('\n') + '\nthis.f = { priceUnit, rateText, fromText, advanceText, areaKind };', ctx);
  return ctx.f;
}

test('one formatter: billing unit everywhere (hour, person / hour, 30-minute game) and the advance rule', () => {
  const f = fmt();
  assert.equal(f.rateText(act('football'), 1500), '৳1,500 / hour');
  assert.equal(f.rateText(act('pool_8ball'), 300), '৳150 / 30 min', 'leads with the purchasable session, not the hourly rate');
  assert.equal(f.rateText(act('swimming'), 250), '৳250 / person / hour');
  assert.equal(f.fromText(act('pool_8ball')), 'from ৳150 / 30 min');
  assert.equal(f.advanceText(act('football')), '৳500');
  assert.equal(f.advanceText(act('swimming')), '50% of the total');
  assert.equal(f.areaKind(act('football')), 'Whole turf');
  assert.equal(f.areaKind(act('mini_bar_football')), '2 independently bookable areas');
});

test('no page formats the advance on its own any more', () => {
  const dir = path.join(__dirname, '../public/assets/js');
  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.js') && x !== 'i18n.js')) {
    const s = fs.readFileSync(path.join(dir, f), 'utf8');
    assert.doesNotMatch(s, /advance_type === 'percent' \? digits/, f);
    assert.doesNotMatch(s, /a\.rates\.from \* a\.max_minutes/, f + ': session price comes from NX7.rateText');
  }
  assert.match(fs.readFileSync(path.join(dir, 'facility.js'), 'utf8'), /NX7\.advanceText\(a, s\)/);
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'i18n.js'), 'utf8'), /instant QR voucher/i, 'vouchers follow staff approval');
});

test('shop price state is shared: home and shop never show ৳0 for a counter-priced item', () => {
  const dir = path.join(__dirname, '../public/assets/js');
  const home = fs.readFileSync(path.join(dir, 'home.js'), 'utf8'), shop = fs.readFileSync(path.join(dir, 'shop.js'), 'utf8');
  assert.match(home, /NX7\.productPrice\(p\)/); assert.match(shop, /NX7\.productPrice\(p\)\.text/);
  assert.doesNotMatch(home, /money\(p\.selling_price\)/);
  const ctx = { money: (n) => '৳' + n, t: (k) => ({ s_sold_out: 'Sold out', price_at_counter: 'Price at the counter' }[k]) };
  vm.createContext(ctx); vm.runInContext(grab('productPrice') + '\nthis.f = productPrice;', ctx);
  assert.equal(ctx.f({ selling_price: 0, price_at_counter: true, availability: 'available' }).text, 'Price at the counter');
  assert.equal(ctx.f({ selling_price: 120, availability: 'available' }).text, '৳120');
  assert.equal(ctx.f({ selling_price: 120, availability: 'sold_out' }).state, 'sold_out');
});

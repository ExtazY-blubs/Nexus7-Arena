'use strict';
// v8.19 Balanced grids, admin catalog & facilities controls, header clearance and carousel regression checks.
// All products / facilities created here are SAMPLE test data.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('./helpers/setup');
const { db, Client, newStaff, testShot } = T;

let base, admin, viewer, booking;
before(async () => { base = await T.start(); admin = await newStaff('super_admin', 'cat_owner'); viewer = await newStaff('viewer'); booking = await newStaff('staff'); });
after(() => T.stop());

const css = (f) => fs.readFileSync(path.join(__dirname, '../public/assets/css', f), 'utf8');
const js = (f) => fs.readFileSync(path.join(__dirname, '../public/assets/js', f), 'utf8');
const rawPost = (c, url, buf) => fetch(base + url, { method: 'POST', headers: { cookie: c.cookieHeader(), 'x-csrf-token': decodeURIComponent(c.jar.nx7_csrf), 'content-type': 'application/octet-stream' }, body: buf })
  .then(async (r) => ({ status: r.status, data: await r.json().catch(() => null) }));
const catId = (name) => db.get().prepare('SELECT id FROM item_categories WHERE name_en = ?').get(name).id;
const pub = async () => (await new Client().get('/api/public/products')).data.products;

test('seeded catalog: every active food and gear subcategory has an even, balanced count', async () => {
  const products = await pub();
  const cats = db.get().prepare('SELECT id, name_en FROM item_categories WHERE active = 1').all();
  for (const c of cats) {
    const n = products.filter((p) => p.category_id === c.id).length;
    assert.ok(n >= 2 && n % 2 === 0, `${c.name_en}: ${n} items`);
  }
  // seed is idempotent and never brings back what the owner deleted
  const m = require('../db/migrations/039_shop_catalog_balance.js');
  const before = db.get().prepare('SELECT COUNT(*) n FROM products').get().n;
  m(db.get()); assert.equal(db.get().prepare('SELECT COUNT(*) n FROM products').get().n, before, 'second run adds nothing');
  const w = db.get().prepare(`SELECT id FROM products WHERE name_en = 'Potato Chips'`).get();
  assert.equal((await admin.req('DELETE', `/api/admin/items/products/${w.id}`)).status, 200);
  m(db.get());
  assert.equal(db.get().prepare(`SELECT COUNT(*) n FROM products WHERE name_en = 'Potato Chips'`).get().n, 1, 'deleted item is not re-added');
  db.get().prepare('UPDATE products SET deleted_at = NULL, status = ? WHERE id = ?').run('available', w.id); // restore for later tests
});

test('home "Refuel between games" is always a balanced 2 / 4 / 8 items, featured first', async () => {
  const home = async () => (await new Client().get('/api/public/home')).data.products;
  let list = await home();
  assert.ok([2, 4, 8].includes(list.length), `got ${list.length}`);
  const feat = db.get().prepare('SELECT id FROM products WHERE featured = 1 AND deleted_at IS NULL').all().map((x) => x.id);
  assert.deepEqual(list.slice(0, feat.length).map((p) => p.id).sort(), feat.slice(0, 8).sort(), 'featured items lead');
  // 3 featured items only -> still 4 or 8 cards (topped up), never 3
  assert.equal(list.length % 2, 0);
  const shop = require('../src/shop');
  // only 3 items left on the website -> 2 shown (never a 3-card row with a hole)
  const keep = db.get().prepare('SELECT id FROM products WHERE deleted_at IS NULL ORDER BY id LIMIT 3').all().map((x) => x.id);
  const hidden = db.get().prepare(`SELECT id FROM products WHERE deleted_at IS NULL AND status <> 'hidden' AND id NOT IN (${keep.join(',')})`).all().map((x) => x.id);
  db.get().prepare(`UPDATE products SET status = 'hidden' WHERE id IN (${hidden.join(',')})`).run();
  assert.equal(shop.homeFeatured().length, 2);
  db.get().prepare(`UPDATE products SET status = 'available' WHERE id IN (${hidden.join(',')})`).run();
  list = await home();
  assert.equal(shop.homeFeatured().length, list.length);
});

test('admin CRUD: food + gear items, counter price, featured / new / sold-out toggles, reorder, new subcategory', async () => {
  const food = await admin.post('/api/admin/items/products', { name_en: 'SAMPLE Mango Lassi', name_bn: 'SAMPLE ম্যাঙ্গো লাচ্ছি', category_id: catId('Drinks'), selling_price: 120, featured: true, is_new: true, specs_en: '250 ml · 180 kcal', specs_bn: '২৫০ মিলি', track_stock: false });
  assert.equal(food.status, 201, JSON.stringify(food.data));
  assert.equal(food.data.product.is_new, true); assert.equal(food.data.product.featured, true); assert.equal(food.data.product.selling_price, 120);
  const gear = await admin.post('/api/admin/items/products', { name_en: 'SAMPLE Shin Guards', name_bn: 'SAMPLE শিন গার্ড', new_category_en: 'SAMPLE Protection', new_category_bn: 'SAMPLE সুরক্ষা', new_category_section: 'gear', selling_price: 999, price_at_counter: true, track_stock: false });
  assert.equal(gear.status, 201, JSON.stringify(gear.data));
  assert.equal(gear.data.product.selling_price, 0); assert.equal(gear.data.product.price_at_counter, true);
  assert.equal(gear.data.product.section, 'gear', 'new subcategory created under Gear & Stationery');
  const id = food.data.product.id;
  // edit keeps "new" unless changed; counter price toggle
  const ed = await admin.patch(`/api/admin/items/products/${id}`, { ...food.data.product, name_en: 'SAMPLE Mango Lassi (Large)', price_at_counter: true });
  assert.equal(ed.status, 200); assert.equal(ed.data.product.is_new, true); assert.equal(ed.data.product.price_at_counter, true);
  // sold out -> public shows it as unavailable, then back
  assert.equal((await admin.post(`/api/admin/items/products/${id}/sold-out`, { sold_out: true })).status, 200);
  assert.equal((await pub()).find((p) => p.id === id).availability, 'unavailable');
  await admin.post(`/api/admin/items/products/${id}/sold-out`, { sold_out: false });
  assert.equal((await pub()).find((p) => p.id === id).availability, 'available');
  // reorder inside the subcategory
  const inCat = () => db.get().prepare('SELECT id FROM products WHERE category_id = ? AND deleted_at IS NULL ORDER BY sort_order, name_en').all(catId('Drinks')).map((x) => x.id);
  const i0 = inCat().indexOf(id);
  await admin.post(`/api/admin/items/products/${id}/move`, { dir: 'up' });
  assert.equal(inCat().indexOf(id), Math.max(0, i0 - 1));
  // layout balance badge
  const bal = await admin.get('/api/admin/items/balance');
  assert.equal(bal.status, 200);
  const drinks = bal.data.categories.find((c) => c.label === 'Drinks');
  assert.equal(drinks.count, 5); assert.equal(drinks.balanced, false); assert.match(drinks.text, /^5 items · Odd row — add 1 item or auto-span active$/);
  assert.match(bal.data.home.text, /^\d items · Balanced$/);
  // audit + delete
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'product.availability' AND entity_id = ?`).get(String(id)));
  assert.equal((await admin.req('DELETE', `/api/admin/items/products/${gear.data.product.id}`)).status, 200);
  assert.ok(!(await pub()).some((p) => p.id === gear.data.product.id));
  // RBAC
  assert.equal((await viewer.post(`/api/admin/items/products/${id}/sold-out`, { sold_out: true })).status, 403);
  assert.equal((await booking.post('/api/admin/items/products', { name_en: 'x', selling_price: 1 })).status, 403);
  await admin.req('DELETE', `/api/admin/items/products/${id}`);
});

test('product photo upload checks the real file type (magic bytes)', async () => {
  const id = db.get().prepare('SELECT id FROM products WHERE deleted_at IS NULL LIMIT 1').get().id;
  const gif = Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(500, 7)]);
  assert.equal((await rawPost(admin, `/api/admin/items/products/${id}/image`, gif)).status, 400);
  const svgFile = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"></svg>'.padEnd(300, ' '));
  assert.equal((await rawPost(admin, `/api/admin/items/products/${id}/image`, svgFile)).status, 400);
  const ok = await rawPost(admin, `/api/admin/items/products/${id}/image`, await testShot(400, 400));
  assert.equal(ok.status, 200, JSON.stringify(ok.data)); assert.match(ok.data.image, /\.webp$/);
});

test('facilities: create, edit, show-on-home, reorder, cover photo; public order follows', async () => {
  const r = await admin.post('/api/admin/activities', { name_en: 'SAMPLE Table Tennis', name_bn: 'SAMPLE টেবিল টেনিস', unit_mode: 'one_unit', units: 2, unit_label: 'Table' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const code = r.data.code;
  assert.equal((await admin.patch(`/api/admin/activities/${code}`, { description_bn: 'SAMPLE বিবরণ', show_home: false })).status, 200);
  let info = (await new Client().get('/api/public/info')).data;
  const act = () => info.activities.find((a) => a.code === code);
  assert.equal(act().show_home, false); assert.equal(act().description_bn, 'SAMPLE বিবরণ');
  await admin.patch(`/api/admin/activities/${code}`, { show_home: true, status: 'available' });
  const order = () => info.activities.map((a) => a.code);
  info = (await new Client().get('/api/public/info')).data;
  const i0 = order().indexOf(code);
  assert.equal((await admin.post(`/api/admin/activities/${code}/move`, { dir: 'up' })).status, 200);
  info = (await new Client().get('/api/public/info')).data;
  assert.equal(order().indexOf(code), i0 - 1, 'moved up one place everywhere (home, facilities, booking, live filters)');
  assert.equal(act().show_home, true); assert.equal(act().active, true);
  // cover photo: magic bytes, then stored as WebP in the facility's media slot
  assert.equal((await rawPost(admin, `/api/admin/activities/${code}/cover`, Buffer.concat([Buffer.from('GIF89a'), Buffer.alloc(400)]))).status, 400);
  const cov = await rawPost(admin, `/api/admin/activities/${code}/cover`, await testShot(800, 600));
  assert.equal(cov.status, 200, JSON.stringify(cov.data)); assert.match(cov.data.slot.image.src, /\.webp$/);
  assert.ok(db.get().prepare(`SELECT 1 FROM audit_logs WHERE action = 'activity.cover' AND entity_id = ?`).get(code));
  // RBAC
  assert.equal((await viewer.post(`/api/admin/activities/${code}/move`, { dir: 'down' })).status, 403);
  // the live-snapshot filter accepts the new facility as a tag
  assert.equal(require('../src/livePhotos').cleanTag(code), code);
});

test('facility grid sizes never leave a hole (rows add up to 12 columns; odd last card spans on tablets)', () => {
  const src = js('app.js');
  const f = eval(/const facSizes = (\(n\) => \{[\s\S]*?\n {2}\});/.exec(src)[1]); // eslint-disable-line no-eval
  const span = { lg: 6, md: 4, sm: 3 };
  for (let n = 1; n <= 14; n++) {
    const s = f(n);
    assert.equal(s.length, n);
    if (n === 1) { assert.match(s[0], /fac-full/); continue; }
    let row = 0;
    for (const x of s) { row += span[x.split(' ')[0]]; if (row === 12) row = 0; assert.ok(row < 12, `n=${n}`); }
    assert.equal(row, 0, `n=${n}: desktop rows add up to 12`);
    assert.equal(s.filter((x) => /fac-odd/.test(x)).length, n % 2, `n=${n}: odd last card spans on tablets`);
  }
  const app = css('app.css');
  assert.match(app, /\.fac-grid > \.fac-card\.fac-full \{ grid-column: 1 \/ -1; \}/);
  assert.match(app, /\.fac-grid > \.fac-card\.fac-odd \{ grid-column: 1 \/ -1; \}/);
});

test('shop grid CSS handles 1 and odd item counts (featured horizontal card, balanced last row)', () => {
  const s = css('shop.css');
  assert.match(s, /\.sx-grid > \.sx-card:only-child \{ grid-column: 1 \/ -1; grid-template-columns: minmax\(96px, 34%\) minmax\(0, 1fr\)/, 'single item = full-width horizontal card');
  assert.match(s, /\.sx-grid > \.sx-card:nth-child\(odd\):last-child \{ grid-column: 1 \/ -1;/, 'phones: odd last card spans');
  assert.match(s, /\.sx-grid \{ grid-template-columns: repeat\(12, minmax\(0, 1fr\)\)/, 'desktop 4-per-row on a 12-column track');
  assert.match(s, /nth-child\(4n\+1\):nth-last-child\(3\)[^{]*\{ grid-column: span 4; \}/);
  assert.match(s, /nth-child\(4n\+1\):nth-last-child\(2\)[^{]*\{ grid-column: span 6; \}/);
  assert.match(css('app.css'), /\.bal-grid > \.card:nth-child\(odd\):last-child \{ grid-column: 1 \/ -1; \}/);
  assert.match(js('home.js'), /class="bal-grid" id="prodList"/);
});

test('header clearance: one --navbar-height drives scroll offsets and the photo-hero overlap', () => {
  const a = css('app.css');
  assert.match(a, /:root \{ --navbar-height: var\(--header-h\); \}/);
  assert.match(a, /html \{ scroll-padding-top: calc\(var\(--navbar-height\) \+ 16px\); \}/);
  assert.match(a, /scroll-margin-top: calc\(var\(--navbar-height\) \+ 16px\)/);
  assert.match(a, /\.site-head \{ margin-bottom: calc\(-1 \* var\(--navbar-height\)\);/, 'no hard-coded 72px overlap');
  assert.match(a, /#main > \.hero:first-child \{ padding-top: var\(--navbar-height\); \}/);
  assert.doesNotMatch(a, /margin-bottom: -72px/);
  assert.match(a, /:root:has\(body:not\(\.admin\):not\(\.no-bnav\)[^{]*\.bnav\)::after \{[^}]*position: fixed; left: 0; right: 0; bottom: 0;/, 'full-width mask under the bottom bar');
});

test('arc carousel: no unguarded overflow hidden, width-based geometry, desktop controls', () => {
  const s = css('shop.css');
  const last = [...s.matchAll(/\.sx-arc \{([^}]*)\}/g)].map((m) => m[1]).pop();
  assert.match(last, /overflow-x: clip; overflow-y: visible/, 'top of the lifted centre item is never clipped');
  assert.match(s, /\.sx-arc-it \{ top: 72px; \}/);
  assert.match(s, /\.sx-arc-nav\.prev/); assert.match(s, /\.sx-arc-nav\.next/);
  const shop = js('shop.js');
  assert.match(shop, /const arcGap = \(W\) => Math\.min\(W >= 760 \? 260 : 170, W \* \(W >= 760 \? 0\.27 : 0\.34\)\)/);
  assert.match(shop, /class="sx-arc-nav prev" data-arc="-1"/); assert.match(shop, /class="sx-arc-nav next" data-arc="1"/);
  assert.match(shop, /e\.key === 'ArrowRight'[\s\S]*e\.key === 'ArrowLeft'/, 'keyboard arrows');
  assert.match(shop, /pointerdown[\s\S]*pointermove/, 'pointer drag');
  assert.doesNotMatch(shop, /Math\.min\(170, W \* 0\.34\)/, 'no mobile-only constants left');
  // reveal: gentle observer + in-view fallback
  const app = js('app.js');
  assert.match(app, /threshold: 0\.05, rootMargin: '0px 0px -40px 0px'/);
  assert.match(app, /getBoundingClientRect\(\)\.top < innerHeight - 40\) requestAnimationFrame/);
  // lamp stays inside the header and animates with transforms only
  assert.match(app, /const MAX = 20, SNAP = 12;/);
  assert.match(app, /line\.style\.transform = `scaleY/); assert.match(app, /pull\.style\.transform = `translate3d/);
  // magnetic cards stay out of the shop
  assert.match(app, /document\.body\.dataset\.page === 'shop'\) return;/);
});

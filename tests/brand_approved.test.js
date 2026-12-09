'use strict';
// v8.20 Approved static N7 logo: default style, pixels never recoloured, header derivatives present with transparent
// margins, app icons from the monogram, old installs on the default style switch once (migration 044), other choices stay.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const T = require('./helpers/setup');
const { db } = T;

const DIR = path.join(__dirname, '..', 'public', 'brand');
let owner;
before(async () => { await T.start(); owner = await T.newStaff('super_admin', 'brand_owner'); });
after(() => T.stop());

test('approved artwork is the default style and the public info tells the header which PNGs to use', async () => {
  const info = (await new T.Client().get('/api/public/info')).data;
  assert.equal(info.brand.variant, 'approved');
  assert.deepEqual(info.brand.header, { w: 1967, h: 478, widths: [180, 360, 540, 720], base: '/brand/approved/header-on-' });
  assert.equal(info.brand.variants[0].code, 'approved');
  assert.equal(require('../src/settings').get('brand_logo_variant'), 'approved');
});

test('header derivatives exist for both surfaces at 1x–4x, keep the aspect ratio and a transparent margin', async () => {
  const sharp = require('sharp');
  for (const k of ['dark', 'light']) for (const w of [180, 360, 540, 720]) {
    const f = path.join(DIR, 'approved', `header-on-${k}-${w}.png`);
    const m = await sharp(f).metadata();
    assert.equal(m.width, w); assert.equal(m.height, Math.round(w * 478 / 1967));
    assert.equal(m.channels, 4, 'transparent PNG');
    const px = await sharp(f).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
    assert.equal(px[3], 0, 'corner is transparent');
    assert.ok(fs.statSync(f).size < 90 * 1024, 'header file stays small');
  }
  for (const f of ['N7_Dark_Header.png', 'N7_Light_Header.png', 'N7_Instagram.png']) assert.ok(fs.existsSync(path.join(__dirname, '..', 'brand-source', f)), 'master kept: ' + f);
});

test('brand colour changes never recolour the approved artwork; icons come from the monogram', async () => {
  const lock = fs.readFileSync(path.join(DIR, 'logo-lockup-dark.svg'), 'utf8');
  assert.ok(lock.includes('data:image/png;base64,'), 'SVG copy wraps the supplied pixels');
  const r = await owner.patch('/api/admin/brand/colors', { accent: '#FF6A2B' });
  assert.equal(r.status, 200);
  assert.equal(fs.readFileSync(path.join(DIR, 'logo-lockup-dark.svg'), 'utf8'), lock, 'unchanged after a colour save');
  const sharp = require('sharp');
  const ic = await sharp(path.join(DIR, 'icon-192.png')).metadata();
  assert.equal(ic.width, 192); assert.equal(ic.height, 192);
  const mask = await sharp(path.join(DIR, 'maskable-512.png')).extract({ left: 0, top: 0, width: 1, height: 1 }).raw().toBuffer();
  assert.deepEqual([...mask.slice(0, 3)], [0, 0, 0], 'maskable icon keeps the artwork\'s own black, no glow tile');
});

test('migration 044: the default traced style switches to approved; a style chosen on purpose stays', () => {
  const mig = require('../db/migrations/044_approved_logo.js');
  const Database = require('better-sqlite3');
  const mem = new Database(':memory:');
  mem.exec('CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL, updated_by INTEGER)');
  mem.prepare("INSERT INTO settings VALUES ('brand_logo_variant', ?, 0, NULL)").run(JSON.stringify('shield'));
  mig(mem);
  assert.equal(JSON.parse(mem.prepare("SELECT value FROM settings WHERE key = 'brand_logo_variant'").get().value), 'approved');
  mem.prepare("UPDATE settings SET value = ? WHERE key = 'brand_logo_variant'").run(JSON.stringify('hex'));
  mig(mem);
  assert.equal(JSON.parse(mem.prepare("SELECT value FROM settings WHERE key = 'brand_logo_variant'").get().value), 'hex');
});

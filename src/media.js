'use strict';
// Media manager. Every photo on the site is a named slot. Admin > Media (permission media.manage) can upload,
// crop and replace any slot, edit alt text in English and Bangla, and restore the bundled stock photo.
// Uploads are converted to WebP in up to three widths so pages can use srcset and fixed width/height.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const db = require('./db');
const { fail } = require('./util');

const PUB = path.join(config.root, 'public');
const UPLOAD_DIR = path.join(PUB, 'images', 'uploads');
const WIDTHS = [480, 960, 1600];

// [slot, group, label, usage, aspect]
const SLOT_DEFS = [
  ['hero-1', 'Home hero slideshow', 'Hero slide 1', 'Home page slideshow', '16:9'],
  ['hero-2', 'Home hero slideshow', 'Hero slide 2', 'Home page slideshow', '16:9'],
  ['hero-3', 'Home hero slideshow', 'Hero slide 3', 'Home page slideshow', '16:9'],
  ['hero-4', 'Home hero slideshow', 'Hero slide 4', 'Home page slideshow', '16:9'],
  ['hero-5', 'Home hero slideshow', 'Hero slide 5', 'Home page slideshow', '16:9'],
  ['activity-football', 'Facility cards', 'Football', 'Facility card, facility page, booking', '4:3'],
  ['activity-cricket', 'Facility cards', 'Cricket', 'Facility card, facility page, booking', '4:3'],
  ['activity-mini_bar_football', 'Facility cards', 'Mini Bar Football', 'Facility card, facility page, booking', '4:3'],
  ['activity-badminton', 'Facility cards', 'Badminton', 'Facility card, facility page, booking', '4:3'],
  ['activity-pool_8ball', 'Facility cards', '8-Ball Pool', 'Facility card, facility page, booking', '4:3'],
  ['activity-swimming', 'Facility cards', 'Swimming Pool', 'Facility card, facility page, booking', '4:3'],
  ['gallery-football-1', 'Facility galleries', 'Football gallery 1', 'Football page gallery', '16:9'],
  ['gallery-football-2', 'Facility galleries', 'Football gallery 2', 'Football page gallery', '16:9'],
  ['gallery-cricket-1', 'Facility galleries', 'Cricket gallery 1', 'Cricket page gallery', '16:9'],
  ['gallery-cricket-2', 'Facility galleries', 'Cricket gallery 2', 'Cricket page gallery', '16:9'],
  ['gallery-mini_bar_football-1', 'Facility galleries', 'Mini Bar gallery 1', 'Mini Bar page gallery', '16:9'],
  ['gallery-mini_bar_football-2', 'Facility galleries', 'Mini Bar gallery 2', 'Mini Bar page gallery', '16:9'],
  ['gallery-badminton-1', 'Facility galleries', 'Badminton gallery 1', 'Badminton page gallery', '16:9'],
  ['gallery-badminton-2', 'Facility galleries', 'Badminton gallery 2', 'Badminton page gallery', '16:9'],
  ['gallery-pool_8ball-1', 'Facility galleries', '8-Ball Pool gallery 1', '8-Ball Pool page gallery', '16:9'],
  ['gallery-pool_8ball-2', 'Facility galleries', '8-Ball Pool gallery 2', '8-Ball Pool page gallery', '16:9'],
  ['gallery-swimming-1', 'Facility galleries', 'Swimming gallery 1', 'Swimming page gallery', '16:9'],
  ['gallery-swimming-2', 'Facility galleries', 'Swimming gallery 2', 'Swimming page gallery', '16:9'],
  ['onboard-1', 'Onboarding', 'Onboarding 1', 'First-visit intro', '4:5'],
  ['onboard-2', 'Onboarding', 'Onboarding 2', 'First-visit intro', '4:5'],
  ['onboard-3', 'Onboarding', 'Onboarding 3', 'First-visit intro', '4:5'],
  ['section-booking', 'Page sections', 'Booking banner', 'Home "Book now" band and booking page header', '21:9'],
  ['section-shop', 'Page sections', 'Shop & refreshments', 'Home shop band and shop page header', '21:9'],
  ['section-community', 'Page sections', 'Player community', 'Home community band and community page header', '21:9'],
  ['section-tournaments', 'Page sections', 'Tournaments', 'Tournament page header and default tournament banner', '21:9'],
  ['section-location', 'Page sections', 'Venue / location', 'Location band and about page', '21:9'],
  ['auth-bg', 'Page sections', 'Login background', 'Login, register and admin login', '4:5'],
];

const now = () => db.now();

function seedSlots(d, t) {
  const ins = d.prepare(`INSERT OR IGNORE INTO media_slots(slot, group_name, label, usage, aspect, is_placeholder, updated_at) VALUES (?, ?, ?, ?, ?, 1, ?)`);
  for (const [slot, g, label, usage, aspect] of SLOT_DEFS) ins.run(slot, g, label, usage, aspect, t);
}

/** Register a bundled stock image as the default for a slot (used by scripts/import-stock.js). */
function setDefault(slot, { src, width, height, sizes, alt_en, alt_bn, credit }) {
  db.get().prepare(`UPDATE media_slots SET default_src = ?, default_width = ?, default_height = ?, default_sizes = ?, default_alt_en = ?, default_alt_bn = ?, credit = COALESCE(?, credit),
      src = CASE WHEN src IS NULL OR is_placeholder = 1 THEN ? ELSE src END,
      width = CASE WHEN src IS NULL OR is_placeholder = 1 THEN ? ELSE width END,
      height = CASE WHEN src IS NULL OR is_placeholder = 1 THEN ? ELSE height END,
      sizes = CASE WHEN src IS NULL OR is_placeholder = 1 THEN ? ELSE sizes END,
      alt_en = CASE WHEN alt_en IS NULL OR is_placeholder = 1 THEN ? ELSE alt_en END,
      alt_bn = CASE WHEN alt_bn IS NULL OR is_placeholder = 1 THEN ? ELSE alt_bn END,
      updated_at = ? WHERE slot = ?`)
    .run(src, width, height, JSON.stringify(sizes), alt_en, alt_bn, credit || null, src, width, height, JSON.stringify(sizes), alt_en, alt_bn, now(), slot);
}

let cache = null, cacheAt = 0;
const invalidate = () => { cache = null; };

function shape(r) {
  if (!r.src) return null;
  const sizes = JSON.parse(r.sizes || '[]');
  const big = sizes[sizes.length - 1];
  return {
    src: `${r.src}-${big}.webp`,
    srcset: sizes.map((w) => `${r.src}-${w}.webp ${w}w`).join(', '),
    width: r.width, height: r.height, alt_en: r.alt_en || '', alt_bn: r.alt_bn || r.alt_en || '',
    placeholder: !!r.is_placeholder, v: r.updated_at,
    // Default pictures made with an AI image tool are labelled "AI image" on the site (real stock photos: "Stock photo").
    ai: !!r.is_placeholder && /gemini|ai-generated/i.test(r.credit || ''),
  };
}

/** Public map slot -> image info (null slots are drawn as gradient + pitch-line illustrations by the client). */
function publicList() {
  if (cache && Date.now() - cacheAt < 15000) return cache;
  const out = {};
  for (const r of db.get().prepare('SELECT * FROM media_slots').all()) { const s = shape(r); if (s) out[r.slot] = s; }
  cache = out; cacheAt = Date.now();
  return out;
}

function adminList() {
  return db.get().prepare('SELECT m.*, s.full_name AS updated_by_name FROM media_slots m LEFT JOIN staff s ON s.id = m.updated_by ORDER BY m.rowid').all()
    .map((r) => ({ slot: r.slot, group: r.group_name, label: r.label, usage: r.usage, aspect: r.aspect, image: shape(r), placeholder: !!r.is_placeholder,
      has_default: !!r.default_src, credit: r.credit, alt_en: r.alt_en, alt_bn: r.alt_bn, updated_at: r.updated_at, updated_by_name: r.updated_by_name }));
}

const ASPECTS = { '16:9': 16 / 9, '4:3': 4 / 3, '4:5': 4 / 5, '21:9': 21 / 9, '1:1': 1 };

/**
 * Convert an uploaded image buffer into WebP sizes. crop = { x, y, w, h } as fractions (0..1) of the source.
 * Returns { base, width, height, sizes } where files are `${base}-${w}.webp` under /public.
 */
async function processImage(buf, { crop = null, aspect = null, maxWidth = 1600, prefix = 'img' } = {}) {
  const sharp = require('sharp');
  if (!buf || buf.length < 100) fail(400, 'no_file', 'Choose an image file.');
  if (buf.length > 15 * 1024 * 1024) fail(413, 'too_large', 'Images must be 15 MB or smaller.');
  let img;
  let meta;
  try { img = sharp(buf, { failOn: 'error', limitInputPixels: 80e6 }).rotate(); meta = await img.metadata(); } catch { fail(400, 'bad_image', 'That file is not a supported image (JPG, PNG, WebP, AVIF or SVG).'); }
  if (!['jpeg', 'png', 'webp', 'avif', 'heif', 'svg', 'gif', 'tiff'].includes(meta.format)) fail(400, 'bad_image', 'Unsupported image type.');
  // EXIF orientation: swap for 90° rotations.
  let W = meta.width, H = meta.height;
  if (meta.orientation && meta.orientation >= 5) [W, H] = [H, W];
  let x = 0, y = 0, w = W, h = H;
  if (crop && [crop.x, crop.y, crop.w, crop.h].every((v) => typeof v === 'number' && v >= 0 && v <= 1) && crop.w > 0.02 && crop.h > 0.02) {
    x = Math.round(crop.x * W); y = Math.round(crop.y * H); w = Math.round(crop.w * W); h = Math.round(crop.h * H);
  } else if (aspect && ASPECTS[aspect]) {
    const r = ASPECTS[aspect];
    if (W / H > r) { w = Math.round(H * r); x = Math.round((W - w) / 2); } else { h = Math.round(W / r); y = Math.round((H - h) / 2); }
  }
  w = Math.max(1, Math.min(w, W - x)); h = Math.max(1, Math.min(h, H - y));
  const cropped = await sharp(buf).rotate().extract({ left: x, top: y, width: w, height: h }).toBuffer();
  const id = `${prefix}-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
  const sizes = [];
  const targets = WIDTHS.filter((tw) => tw < Math.min(w, maxWidth));
  targets.push(Math.min(w, maxWidth));
  for (const tw of [...new Set(targets)].slice(-3)) {
    await sharp(cropped).resize({ width: tw, withoutEnlargement: true }).webp({ quality: 78 }).toFile(path.join(UPLOAD_DIR, `${id}-${tw}.webp`));
    sizes.push(tw);
  }
  const outW = sizes[sizes.length - 1];
  return { base: `/images/uploads/${id}`, width: outW, height: Math.round((h / w) * outW), sizes };
}

async function replaceSlot(slot, buf, { crop, alt_en, alt_bn, staffId, originalName }) {
  const row = db.get().prepare('SELECT * FROM media_slots WHERE slot = ?').get(slot);
  if (!row) fail(404, 'not_found', 'Unknown image slot.');
  const out = await processImage(buf, { crop, aspect: row.aspect, prefix: slot });
  db.get().prepare(`UPDATE media_slots SET src = ?, width = ?, height = ?, sizes = ?, alt_en = COALESCE(?, alt_en), alt_bn = COALESCE(?, alt_bn),
      is_placeholder = 0, credit = 'Uploaded by the venue', updated_by = ?, updated_at = ? WHERE slot = ?`)
    .run(out.base, out.width, out.height, JSON.stringify(out.sizes), alt_en || null, alt_bn || null, staffId, now(), slot);
  db.get().prepare('INSERT INTO media_uploads(path, original_name, width, height, sizes, purpose, uploaded_by, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(out.base, String(originalName || '').slice(0, 120), out.width, out.height, JSON.stringify(out.sizes), 'slot:' + slot, staffId, now());
  invalidate();
  return adminList().find((s) => s.slot === slot);
}

function updateAlt(slot, { alt_en, alt_bn }, staffId) {
  const r = db.get().prepare('UPDATE media_slots SET alt_en = ?, alt_bn = ?, updated_by = ?, updated_at = ? WHERE slot = ?').run(alt_en, alt_bn, staffId, now(), slot);
  if (!r.changes) fail(404, 'not_found', 'Unknown image slot.');
  invalidate();
}

function restoreDefault(slot, staffId) {
  const r = db.get().prepare('SELECT * FROM media_slots WHERE slot = ?').get(slot);
  if (!r) fail(404, 'not_found', 'Unknown image slot.');
  db.get().prepare(`UPDATE media_slots SET src = default_src, width = default_width, height = default_height, sizes = default_sizes,
      alt_en = default_alt_en, alt_bn = default_alt_bn, is_placeholder = 1, updated_by = ?, updated_at = ? WHERE slot = ?`).run(staffId, now(), slot);
  invalidate();
}

/** Remove the photo from a slot: the page then draws the built-in illustration. */
function clearSlot(slot, staffId) {
  const r = db.get().prepare('UPDATE media_slots SET src = NULL, is_placeholder = 1, updated_by = ?, updated_at = ? WHERE slot = ?').run(staffId, now(), slot);
  if (!r.changes) fail(404, 'not_found', 'Unknown image slot.');
  invalidate();
}

module.exports = { SLOT_DEFS, WIDTHS, seedSlots, setDefault, publicList, adminList, processImage, replaceSlot, updateAlt, restoreDefault, clearSlot, invalidate, UPLOAD_DIR };

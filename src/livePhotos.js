'use strict';
// v8.18 Live Facility Snapshots: real-time photos of the venue, uploaded by staff (Admin > Live snapshots).
// Only real JPG / JPEG / PNG / WEBP files are accepted (checked by their magic bytes, not the file name); each upload
// is resized and re-encoded to WebP. Deleting a photo removes its image files from disk and its database row.
const fs = require('fs');
const path = require('path');
const db = require('./db');
const time = require('./time');
const media = require('./media');
const { sniff } = require('./paymentShots');
const { fail, str } = require('./util');

const MAX_BYTES = 15 * 1024 * 1024;
const PUB = path.join(media.UPLOAD_DIR, '..', '..');

/** Facility tag: 'general' or an activity code (football, cricket, ...). */
function cleanTag(v) {
  const t = String(v || 'general').trim().toLowerCase();
  if (t === 'general') return t;
  if (!/^[a-z0-9_-]{1,30}$/.test(t) || !db.get().prepare('SELECT 1 FROM activities WHERE code = ?').get(t)) fail(400, 'bad_tag', 'Choose a facility from the list.');
  return t;
}

function shape(r) {
  const sizes = JSON.parse(r.sizes || '[]');
  const big = sizes[sizes.length - 1], small = sizes.find((w) => w >= 320) || big;
  return {
    id: r.id, facility_tag: r.facility_tag, image_path: r.image_path,
    url: `${r.image_path}-${big}.webp`, thumb_url: `${r.image_path}-${small}.webp`, width: r.width, height: r.height,
    caption_en: r.caption_en || '', caption_bn: r.caption_bn || '',
    created_at: r.created_at, updated_at: r.updated_at, date_label: time.fmtDate(r.created_at),
    is_active: !!r.is_active, sort_order: r.sort_order,
  };
}

const ORDER = 'ORDER BY sort_order ASC, created_at DESC, id DESC';
/** Public: active photos, newest first (unless staff moved one). */
const publicList = () => db.get().prepare(`SELECT * FROM live_facility_photos WHERE is_active = 1 ${ORDER} LIMIT 48`).all().map(shape);
const adminList = () => db.get().prepare(`SELECT * FROM live_facility_photos ${ORDER}`).all().map(shape);
const byId = (id) => db.get().prepare('SELECT * FROM live_facility_photos WHERE id = ?').get(id) || fail(404, 'not_found', 'Photo not found.');

/** Validate (magic bytes) + compress to WebP + store. */
async function create(buf, { facility_tag, caption_en, caption_bn }, staffId) {
  if (!Buffer.isBuffer(buf) || buf.length < 12) fail(400, 'no_file', 'Choose an image file.');
  if (buf.length > MAX_BYTES) fail(413, 'too_large', 'Images must be 15 MB or smaller.');
  if (!sniff(buf)) fail(400, 'bad_type', 'Only JPG, JPEG, PNG or WEBP photos can be uploaded.');
  const tag = cleanTag(facility_tag);
  const out = await media.processImage(buf, { prefix: 'live', maxWidth: 1600 });
  const d = db.get(), now = db.now();
  const top = d.prepare('SELECT MIN(sort_order) m FROM live_facility_photos').get().m;
  const id = d.prepare(`INSERT INTO live_facility_photos(facility_tag, image_path, sizes, width, height, caption_en, caption_bn, uploaded_by_admin_id, created_at, updated_at, is_active, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?)`).run(tag, out.base, JSON.stringify(out.sizes), out.width, out.height, str(caption_en, 200) || null, str(caption_bn, 200) || null, staffId, now, now, top == null ? 0 : top - 1).lastInsertRowid;
  return shape(byId(id));
}

/** Edit captions / tag / visibility, or move one place up / down. */
function update(id, body = {}) {
  const r = byId(id), d = db.get(), now = db.now();
  if (body.move === 'up' || body.move === 'down') {
    const all = d.prepare(`SELECT id FROM live_facility_photos ${ORDER}`).all().map((x) => x.id);
    const i = all.indexOf(r.id), j = body.move === 'up' ? i - 1 : i + 1;
    if (j >= 0 && j < all.length) {
      [all[i], all[j]] = [all[j], all[i]];
      const set = d.prepare('UPDATE live_facility_photos SET sort_order = ?, updated_at = ? WHERE id = ?');
      db.immediate(() => all.forEach((pid, k) => set.run(k, now, pid)));
    }
  }
  const f = {};
  if ('caption_en' in body) f.caption_en = str(body.caption_en, 200) || null;
  if ('caption_bn' in body) f.caption_bn = str(body.caption_bn, 200) || null;
  if ('facility_tag' in body) f.facility_tag = cleanTag(body.facility_tag);
  if ('is_active' in body) f.is_active = body.is_active ? 1 : 0;
  if ('sort_order' in body && Number.isInteger(body.sort_order)) f.sort_order = body.sort_order;
  const keys = Object.keys(f);
  if (keys.length) d.prepare(`UPDATE live_facility_photos SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`).run(...keys.map((k) => f[k]), now, r.id);
  return shape(byId(r.id));
}

/** Physical delete: every stored size of the image file, then the row. Returns the removed file paths. */
function remove(id) {
  const r = byId(id);
  const files = JSON.parse(r.sizes || '[]').map((w) => path.join(PUB, `${r.image_path}-${w}.webp`));
  for (const f of files) { try { fs.unlinkSync(f); } catch (e) { if (e.code !== 'ENOENT') throw e; } }
  db.get().prepare('DELETE FROM live_facility_photos WHERE id = ?').run(r.id);
  return { photo: shape(r), files };
}

module.exports = { publicList, adminList, create, update, remove, cleanTag, MAX_BYTES };

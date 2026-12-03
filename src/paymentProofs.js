'use strict';
// Payment screenshots (v8.2). The customer may attach up to MAX screenshots to a payment they submitted while it is still
// waiting for verification. Staff with payments.view can look at them. A screenshot never verifies a payment.
const db = require('./db');
const audit = require('./audit');
const { fail } = require('./util');

const MAX = 3;

/** Re-encode to WebP (strips EXIF/location), max 1600 px wide. */
async function encode(buf) {
  if (!buf || !buf.length) fail(400, 'no_file', 'Choose a screenshot first.');
  if (buf.length > 12 * 1024 * 1024) fail(413, 'too_big', 'That image is too large (max 12 MB).');
  const sharp = require('sharp');
  let meta;
  try { meta = await sharp(buf, { failOn: 'error', limitInputPixels: 60e6 }).metadata(); } catch { fail(400, 'bad_image', 'That file is not a supported image (JPG, PNG, WebP or HEIC).'); }
  if (!meta || !meta.width || meta.format === 'svg') fail(400, 'bad_image', 'That file is not a supported image (JPG, PNG or WebP).');
  const out = await sharp(buf).rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 80 }).toBuffer({ resolveWithObject: true });
  return { data: out.data, width: out.info.width, height: out.info.height };
}

/** payment must belong to the given payable (already ownership-checked by the route). */
async function attach(paymentId, { col, id }, buf, { actor, ip }) {
  const p = db.get().prepare(`SELECT * FROM payments WHERE id = ? AND ${col} = ?`).get(paymentId, id);
  if (!p) fail(404, 'not_found', 'Payment not found.');
  if (p.status !== 'pending_verification') fail(409, 'payment_decided', 'This payment has already been checked by staff.');
  if (actor.type === 'customer' && p.submitted_by_type === 'customer' && p.submitted_by_id !== actor.id) fail(404, 'not_found', 'Payment not found.');
  if (count(p.id) >= MAX) fail(409, 'too_many', `Up to ${MAX} screenshots per payment.`);
  const img = await encode(buf);
  const pid = db.get().prepare(`INSERT INTO payment_proofs(payment_id, mime, width, height, bytes, data, uploaded_by_type, uploaded_by_id, created_at)
    VALUES (?, 'image/webp', ?, ?, ?, ?, ?, ?, ?)`).run(p.id, img.width, img.height, img.data.length, img.data, actor.type, actor.id, db.now()).lastInsertRowid;
  audit.log(actor, 'payment.screenshot', 'payment', p.id, null, { proof_id: Number(pid), bytes: img.data.length }, null, ip);
  return { id: Number(pid), screenshots: count(p.id) };
}

function count(paymentId) { return db.get().prepare('SELECT COUNT(*) n FROM payment_proofs WHERE payment_id = ? AND purged_at IS NULL').get(paymentId).n; }
function listFor(paymentId) { return db.get().prepare('SELECT id, width, height, bytes, uploaded_by_type, created_at, purged_at FROM payment_proofs WHERE payment_id = ? ORDER BY id').all(paymentId); }
function counts(ids) {
  if (!ids.length) return {};
  const rows = db.get().prepare(`SELECT payment_id, COUNT(*) n FROM payment_proofs WHERE purged_at IS NULL AND payment_id IN (${ids.map(() => '?').join(',')}) GROUP BY payment_id`).all(...ids);
  return Object.fromEntries(rows.map((r) => [r.payment_id, r.n]));
}
function image(paymentId, proofId) { return db.get().prepare('SELECT mime, data FROM payment_proofs WHERE id = ? AND payment_id = ?').get(proofId, paymentId); }

module.exports = { MAX, attach, count, counts, listFor, image };

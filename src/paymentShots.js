'use strict';
// v8.3 Payment screenshots: one mandatory screenshot per online payment submission.
// - Accepts JPG / JPEG / PNG / WEBP only: checked by magic bytes AND by fully decoding the image (a renamed or spoofed file
//   is refused), max 10 MB, sensible pixel size.
// - Optimised to save space without cropping or blurring: same pixel size, metadata stripped; lossless WebP when that is
//   smaller, otherwise high-quality WebP; if neither is smaller (or the result does not decode) the original is kept.
// - Only the optimised file is kept, in a PRIVATE folder next to the database (never under public/). Temp files are removed.
// - original_sha256 + optimized_sha256 flag a screenshot that was submitted before (for staff review — never auto-reject).
// - Files are deleted 30 days after submission by the daily job (cleanup); the payment record and TrxID always stay.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const config = require('./config');
const { fail } = require('./util');

const MAX_BYTES = 10 * 1024 * 1024;
const KEEP_DAYS = 30;
const MSG = {
  missing: 'Please upload your payment screenshot.',
  failed: 'Screenshot upload failed. Please try again.',
  duplicate: 'This payment screenshot appears to have been submitted before.',
  expired: 'Screenshot expired and was automatically deleted after 30 days.',
};

const dir = () => process.env.PAYMENT_SHOT_DIR ? path.resolve(process.env.PAYMENT_SHOT_DIR) : path.join(path.dirname(config.dbPath), 'payment-screenshots');
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Format from the first bytes. null = not an accepted image type. */
function sniff(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.slice(0, 4).toString('latin1') === 'RIFF' && buf.slice(8, 12).toString('latin1') === 'WEBP') return 'webp';
  return null;
}

/** Validate an uploaded screenshot. Throws 400 with the customer-facing message. Returns { format, width, height }. */
async function validate(file) {
  if (!file || !file.data || !file.data.length) fail(400, 'screenshot_required', MSG.missing, { fields: { screenshot: MSG.missing } });
  const bad = (why) => fail(400, 'bad_screenshot', MSG.failed, { fields: { screenshot: MSG.failed }, why });
  if (file.data.length > MAX_BYTES) bad('too_large');
  const kind = sniff(file.data);
  if (!kind) bad('not_jpg_png_webp');
  const ext = String(file.filename || '').toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  if (ext && !['jpg', 'jpeg', 'png', 'webp'].includes(ext)) bad('bad_extension');
  const declared = String(file.type || '').toLowerCase();
  if (declared && !['image/jpeg', 'image/jpg', 'image/png', 'image/webp', 'application/octet-stream'].includes(declared)) bad('bad_mime');
  const sharp = require('sharp');
  let meta;
  try {
    meta = await sharp(file.data, { failOn: 'error', limitInputPixels: 50e6 }).metadata();
    // full decode: a truncated / corrupt file fails here even when the header looks right
    await sharp(file.data, { failOn: 'error', limitInputPixels: 50e6 }).raw().toBuffer({ resolveWithObject: false });
  } catch { bad('undecodable'); }
  if (!meta || meta.format !== kind) bad('type_mismatch');
  if (!meta.width || !meta.height || meta.width < 50 || meta.height < 50 || meta.width > 10000 || meta.height > 10000) bad('bad_dimensions');
  return { format: kind, width: meta.width, height: meta.height };
}

/** Optimise without cropping, resizing or blurring. Returns { data, mime, ext, optimized } (optimized false = original kept). */
async function optimize(buf, info) {
  const sharp = require('sharp');
  const tries = [];
  const base = () => sharp(buf, { failOn: 'error', limitInputPixels: 50e6 }).rotate(); // apply EXIF orientation, metadata dropped
  try { tries.push(await base().webp({ lossless: true, effort: 5 }).toBuffer()); } catch { /* skip */ }
  if (info.format !== 'png' || !tries.length || tries[0].length > buf.length * 0.5) {
    try { tries.push(await base().webp({ quality: 88, smartSubsample: true, effort: 5 }).toBuffer()); } catch { /* skip */ }
  }
  const best = tries.filter((b) => b.length < buf.length).sort((a, b) => a.length - b.length)[0];
  if (best) {
    try {
      const m = await sharp(best, { failOn: 'error' }).metadata();
      const w = info.width, h = info.height, rot = m.width === h && m.height === w;
      if (m.format === 'webp' && ((m.width === w && m.height === h) || rot)) return { data: best, mime: 'image/webp', ext: 'webp', optimized: true, width: m.width, height: m.height };
    } catch { /* fall back to the original */ }
  }
  const mime = { jpeg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }[info.format];
  return { data: buf, mime, ext: info.format === 'jpeg' ? 'jpg' : info.format, optimized: false, width: info.width, height: info.height };
}

/** Validate + optimise + write to the private folder (atomic: temp file then rename). Returns the row facts. */
async function prepare(file) {
  const info = await validate(file);
  const out = await optimize(file.data, info);
  const now = new Date();
  const rel = path.join(String(now.getUTCFullYear()), String(now.getUTCMonth() + 1).padStart(2, '0'), `${crypto.randomBytes(16).toString('hex')}.${out.ext}`);
  const full = path.join(dir(), rel);
  const tmp = `${full}.${process.pid}.tmp`;
  try {
    fs.mkdirSync(path.dirname(full), { recursive: true, mode: 0o700 });
    fs.writeFileSync(tmp, out.data, { mode: 0o600 });
    fs.renameSync(tmp, full);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch { /* none */ }
    fail(500, 'screenshot_store_failed', MSG.failed);
  }
  return {
    path: rel.split(path.sep).join('/'), mime: out.mime, bytes: out.data.length, original_bytes: file.data.length,
    width: out.width, height: out.height, original_sha256: sha256(file.data), optimized_sha256: sha256(out.data), optimized: out.optimized,
  };
}

/** Remove a file written by prepare() when the database insert did not happen. */
function discard(rel) { try { if (rel) fs.unlinkSync(resolve(rel)); } catch { /* already gone */ } }

/** Absolute path of a stored screenshot; refuses anything outside the private folder. */
function resolve(rel) {
  const root = path.resolve(dir());
  const full = path.resolve(root, String(rel || ''));
  if (!full.startsWith(root + path.sep)) throw new Error('bad screenshot path');
  return full;
}

/** Earlier payment that used the same screenshot (either hash), or null. */
function duplicateOf(d, shot, excludeId = 0) {
  return d.prepare(`SELECT id FROM payments WHERE id <> ? AND (original_sha256 IN (?, ?) OR optimized_sha256 IN (?, ?)) ORDER BY id LIMIT 1`)
    .get(excludeId, shot.original_sha256, shot.optimized_sha256, shot.original_sha256, shot.optimized_sha256)?.id || null;
}

/**
 * Daily job: physically delete every screenshot past screenshot_expires_at, verify it is gone, then set
 * screenshot_deleted_at. Idempotent (already-deleted rows are skipped; a missing file counts as deleted). Failures are
 * counted per row with the error text and retried on the next run. Payment rows and TrxIDs are never deleted.
 * Also purges legacy v8.2 database screenshots older than 30 days.
 */
function cleanup({ now } = {}) {
  const db = require('./db');
  const d = db.get();
  const t = now || db.now();
  const run = Number(d.prepare('INSERT INTO payment_cleanup_runs(started_at) VALUES (?)').run(t).lastInsertRowid);
  let deleted = 0, failed = 0;
  const errors = [];
  const due = d.prepare(`SELECT id, screenshot_path FROM payments WHERE screenshot_path IS NOT NULL AND screenshot_deleted_at IS NULL AND screenshot_expires_at <= ? ORDER BY id LIMIT 5000`).all(t);
  for (const p of due) {
    try {
      const full = resolve(p.screenshot_path);
      let lastErr = null;
      for (let attempt = 1; attempt <= 3; attempt++) {
        try { fs.unlinkSync(full); } catch (e) { if (e.code !== 'ENOENT') { lastErr = e; continue; } }
        if (!fs.existsSync(full)) { lastErr = null; break; }
        lastErr = new Error('file still present after delete');
      }
      if (lastErr) throw lastErr;
      d.prepare('UPDATE payments SET screenshot_deleted_at = ?, screenshot_cleanup_error = NULL WHERE id = ? AND screenshot_deleted_at IS NULL').run(t, p.id);
      deleted++;
    } catch (e) {
      failed++;
      errors.push(`#${p.id}: ${e.message}`);
      d.prepare('UPDATE payments SET screenshot_cleanup_attempts = screenshot_cleanup_attempts + 1, screenshot_cleanup_error = ? WHERE id = ?').run(String(e.message).slice(0, 200), p.id);
    }
  }
  let legacy = 0;
  try {
    legacy = d.prepare(`UPDATE payment_proofs SET data = X'', purged_at = ? WHERE purged_at IS NULL AND created_at <= ?`).run(t, t - KEEP_DAYS * 86400).changes;
  } catch (e) { errors.push(`legacy: ${e.message}`); }
  const detail = `${deleted} deleted, ${failed} failed${legacy ? `, ${legacy} legacy purged` : ''}${errors.length ? ` — ${errors.slice(0, 5).join('; ')}` : ''}`;
  d.prepare('UPDATE payment_cleanup_runs SET finished_at = ?, deleted = ?, failed = ?, detail = ? WHERE id = ?').run(db.now(), deleted, failed, detail, run);
  if (deleted || failed || legacy) require('./audit').log({ type: 'system', id: null }, 'payment.screenshot_cleanup', 'payment_cleanup_run', run, null, { deleted, failed, legacy }, errors.slice(0, 5).join('; ') || null, null);
  return { deleted, failed, legacy, detail };
}

module.exports = { MSG, MAX_BYTES, KEEP_DAYS, dir, sniff, validate, optimize, prepare, discard, resolve, duplicateOf, cleanup, sha256 };

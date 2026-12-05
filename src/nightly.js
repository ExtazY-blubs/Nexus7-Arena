'use strict';
// Nightly self-check: runs once per night just after 02:00 Asia/Dhaka (the quiet end of the 06:00–03:00 business day is
// close, but bookings until 03:00 are never touched). It only checks, backs up and tidies — it never changes bookings,
// payments or prices. The result is stored (settings.nightly_last) and posted to staff notifications.
//   1. SQLite integrity + foreign-key check      2. consistent backup (VACUUM INTO, verified) + old-backup pruning
//   3. PRAGMA optimize, expired sessions / rate limits / OTP codes cleaned
//   4. self-test: brand files, every media slot's image files, key pages present; stuck "temporary hold" bookings expired
const fs = require('fs');
const path = require('path');
const db = require('./db');
const time = require('./time');
const config = require('./config');
const settings = require('./settings');
const audit = require('./audit');

const RUN_AT_MIN = 2 * 60 + 5; // 02:05 local

function check(name, fn, results) {
  const t0 = Date.now();
  try { const detail = fn(); results.push({ name, ok: true, detail: detail || 'OK', ms: Date.now() - t0 }); }
  catch (e) { results.push({ name, ok: false, detail: e.message, ms: Date.now() - t0 }); }
}

function run({ reason = 'nightly' } = {}) {
  const d = db.get();
  const results = [];
  check('Database integrity', () => {
    const ok = d.pragma('integrity_check', { simple: true });
    if (ok !== 'ok') throw new Error(String(ok));
    const fk = d.pragma('foreign_key_check');
    if (fk.length) throw new Error(`${fk.length} foreign-key problem(s)`);
    return 'integrity ok, foreign keys ok';
  }, results);
  check('Backup', () => {
    if (!config.backupDaily && reason === 'nightly') return 'skipped (BACKUP_DAILY is off in .env)';
    const f = require('../scripts/backup').run();
    const c = require('../scripts/backup').lastCopy();
    if (c && !c.ok) throw new Error(`backup ${path.basename(f)} is fine, but the second copy failed: ${c.error}`);
    return `${path.basename(f)} (${(fs.statSync(f).size / 1024 / 1024).toFixed(2)} MB, verified)${c ? ' + second copy' : ''}`;
  }, results);
  check('Tidy up', () => {
    const t = db.now();
    const s = d.prepare('DELETE FROM sessions WHERE expires_at < ?').run(t).changes;
    let otp = 0; try { otp = d.prepare('DELETE FROM otp_codes WHERE expires_at < ?').run(t - 86400).changes; } catch { otp = 0; }
    require('./ratelimit').sweep();
    require('./bookings').expireStale();
    d.pragma('optimize');
    return `${s} expired session(s) and ${otp} old code(s) removed; rate limits swept; database optimised`;
  }, results);
  // v8.3 (2.4): payment screenshots are deleted 30 days after submission. Idempotent; failures are logged per payment
  // and retried on the next run. The payment record and its TrxID are never deleted.
  check('Payment screenshots (30-day deletion)', () => {
    const r = require('./paymentShots').cleanup();
    if (r.failed) throw new Error(r.detail);
    return r.detail;
  }, results);
  check('Brand files', () => {
    const dir = path.join(config.root, 'public', 'brand');
    const need = ['logo-mark.svg', 'logo-lockup-dark.svg', 'logo-lockup-light.svg', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'maskable-512.png', 'apple-touch-icon.png', 'share.png'];
    const missing = need.filter((f) => !fs.existsSync(path.join(dir, f)));
    if (missing.length) { require('./brand').ensure().catch(() => {}); throw new Error('missing: ' + missing.join(', ') + ' (regenerating)'); }
    return `${need.length} files present`;
  }, results);
  check('Photos', () => {
    let n = 0; const missing = [];
    for (const r of d.prepare('SELECT slot, src, sizes FROM media_slots WHERE src IS NOT NULL').all()) {
      for (const w of JSON.parse(r.sizes || '[]')) {
        n++;
        if (!fs.existsSync(path.join(config.root, 'public', `${r.src}-${w}.webp`))) missing.push(`${r.slot} (${w}px)`);
      }
    }
    if (missing.length) throw new Error(`${missing.length} image file(s) missing: ${missing.slice(0, 5).join(', ')}${missing.length > 5 ? '…' : ''} — re-upload in Admin > Media`);
    return `${n} image files present`;
  }, results);
  check('Pages', () => {
    const pub = path.join(config.root, 'public');
    const need = ['index.html', 'book.html', 'booking.html', 'facilities.html', 'login.html', 'voucher.html', 'account/index.html', 'admin/index.html', 'admin/login.html', 'sw.js', 'assets/js/app.js', 'assets/css/app.css'];
    const missing = need.filter((f) => !fs.existsSync(path.join(pub, f)));
    if (missing.length) throw new Error('missing: ' + missing.join(', '));
    return `${need.length} core files present`;
  }, results);
  check('Disk space', () => {
    if (typeof fs.statfsSync !== 'function') return 'not measurable on this system';
    const st = fs.statfsSync(path.dirname(config.dbPath));
    const freeMb = Math.round((st.bavail * st.bsize) / 1024 / 1024);
    if (freeMb < 500) throw new Error(`only ${freeMb} MB free — delete old files or backups`);
    return `${freeMb.toLocaleString('en-US')} MB free`;
  }, results);

  const ok = results.every((r) => r.ok);
  const summary = { ran_at: db.now(), business_date: time.businessDate(), reason, ok, results };
  settings.set('nightly_last', summary);
  audit.log({ type: 'system', id: null }, 'system.nightly_check', 'system', 'nightly', null, { ok, failed: results.filter((r) => !r.ok).map((r) => r.name) }, null, null);
  const failed = results.filter((r) => !r.ok);
  require('./notify').staffAlert('system', ok ? 'Nightly check passed' : `Nightly check: ${failed.length} problem(s)`,
    ok ? results.map((r) => `${r.name}: ${r.detail}`).join(' · ') : failed.map((r) => `${r.name}: ${r.detail}`).join(' · '), '/admin/#/backups');
  if (!ok) console.error('[nightly] problems:', failed.map((r) => `${r.name}: ${r.detail}`).join(' | '));
  else console.log('[nightly] all checks passed');
  return summary;
}

/** Run once per business night at/after 02:05 local (also catches up if the PC was asleep at that time). */
/** Runs the nightly check when it is due (after 02:05 and not yet done today). Returns true when it ran. */
function runIfDue() {
  try {
    const now = db.now();
    const p = time.parts(now);
    const minute = p.minute;
    const last = settings.get('nightly_last');
    const lp = last ? time.parts(last.ran_at) : null;
    const ranToday = !!lp && lp.ymd === p.ymd && lp.minute >= RUN_AT_MIN;
    if (minute >= RUN_AT_MIN && !ranToday) { run(); return true; }
  } catch (e) { console.error('[nightly] failed to run', e); }
  return false;
}
function schedule() {
  setInterval(runIfDue, 5 * 60 * 1000).unref();
  setTimeout(runIfDue, 30 * 1000).unref();
}

module.exports = { run, runIfDue, schedule, RUN_AT_MIN };

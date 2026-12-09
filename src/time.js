'use strict';
// Asia/Dhaka is UTC+6 all year (no daylight saving since 2009), so a fixed offset is exact.
const OFFSET = 6 * 3600;

const pad = (n, w = 2) => String(n).padStart(w, '0');

/** Local business date + minute-of-day -> Unix seconds. minute may exceed 1440 (next day). */
function toEpoch(dateStr, minute) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) throw new Error('bad date');
  const base = Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000;
  return base + minute * 60 - OFFSET;
}

/** Unix seconds -> local parts. */
function parts(epoch) {
  const d = new Date((epoch + OFFSET) * 1000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    ymd: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`,
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
    dow: d.getUTCDay(), // 0 = Sunday
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

function today(nowSec = Math.floor(Date.now() / 1000)) { return parts(nowSec).date; }

function addDays(dateStr, n) {
  return parts(toEpoch(dateStr, 0) + n * 86400).date;
}

function isValidDate(s) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  return parts(toEpoch(s, 0)).date === s;
}

function fmtTime(epoch) {
  const p = parts(epoch);
  const h12 = ((p.hh + 11) % 12) + 1;
  return `${h12}:${pad(p.mm)} ${p.hh < 12 ? 'AM' : 'PM'}`;
}

/** v8.2 The ONE date format of the platform: dd/mm/yy in Asia/Dhaka (e.g. 03/12/26). */
function fmtDate(epoch) {
  const d = new Date((epoch + OFFSET) * 1000);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCFullYear() % 100)}`;
}
/** 'YYYY-MM-DD' business date -> dd/mm/yy. */
function fmtYmd(s) { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : (s || ''); }
/** dd/mm/yy h:mm AM */
function fmtDateTime(epoch) { return `${fmtDate(epoch)} ${fmtTime(epoch)}`; }
/** '7:00 PM – 8:00 PM', or '11:00 PM – 1:00 AM (11/12/26)' when the end is on the next calendar day (v8.20). */
function rangeLabel(s, e) { const a = `${fmtTime(s)} – ${fmtTime(e)}`; return fmtDate(s) === fmtDate(e - 1) ? a : `${a} (${fmtDate(e)})`; }

/**
 * Blueprint §32.2 "Business Day": 06:00 to 02:59 next morning counts as one day. A 01:00 slot, a 02:30 POS sale or
 * payment belongs to the previous calendar date for bookings, daily revenue and reports.
 */
const BUSINESS_DAY_START_MIN = 6 * 60;
function businessDate(epoch = Math.floor(Date.now() / 1000)) { return parts(epoch - BUSINESS_DAY_START_MIN * 60).date; }
/** [start, end) epochs of a business date. */
function businessRange(dateStr) { const s = toEpoch(dateStr, BUSINESS_DAY_START_MIN); return [s, s + 86400]; }
function fmtMinute(m) { return fmtTime(toEpoch('2026-01-01', m)); }

module.exports = { BUSINESS_DAY_START_MIN, businessDate, businessRange, fmtMinute, OFFSET, toEpoch, parts, today, addDays, isValidDate, fmtTime, fmtDate, fmtYmd, fmtDateTime, rangeLabel, pad };

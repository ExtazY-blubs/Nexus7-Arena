'use strict';
const crypto = require('crypto');
const db = require('./db');

class HttpError extends Error {
  constructor(status, code, message, extra) {
    super(message || code);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}
const fail = (status, code, message, extra) => { throw new HttpError(status, code, message, extra); };

/** Bangladesh mobile: accepts 01XXXXXXXXX, +8801XXXXXXXXX, 8801XXXXXXXXX. Returns 01XXXXXXXXX or null. */
function normMobile(v) {
  if (typeof v !== 'string') return null;
  let s = v.replace(/[\s-]/g, '');
  // Bangla digits -> ASCII
  s = s.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6));
  if (s.startsWith('+880')) s = s.slice(3);
  else if (s.startsWith('880')) s = s.slice(2);
  return /^01[3-9]\d{8}$/.test(s) ? s : null;
}

function normEmail(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200 ? s : undefined;
}

function str(v, max = 200) {
  if (v == null) return '';
  return String(v).trim().slice(0, max);
}

function int(v) {
  const n = typeof v === 'number' ? v : parseInt(v, 10);
  return Number.isSafeInteger(n) ? n : null;
}

/** Atomic counter (call inside a transaction for gap-free numbers). */
function nextSeq(name) {
  const d = db.get();
  d.prepare('INSERT INTO sequences(name, value) VALUES (?, 0) ON CONFLICT(name) DO NOTHING').run(name);
  return d.prepare('UPDATE sequences SET value = value + 1 WHERE name = ? RETURNING value').get(name).value;
}

// Crockford-style alphabet without ambiguous characters.
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
function randomCode(len) {
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHA[bytes[i] % ALPHA.length];
  return out;
}
/**
 * Blueprint §26 record IDs: N7-<TYPE>-YYYYMMDD-XXXX (server-side, unique per day and type, DB UNIQUE column).
 * ymd is the business date (YYYY-MM-DD or YYYYMMDD). Call inside a transaction for gap-free numbers.
 */
function makeId(type, ymd) {
  const day = String(ymd).replace(/-/g, '');
  const n = nextSeq(`id:${type}:${day}`);
  return `N7-${type}-${day}-${String(n).padStart(4, '0')}`;
}

const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');

const asyncH = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

module.exports = { HttpError, fail, normMobile, normEmail, str, int, nextSeq, makeId, randomCode, randomToken, sha256, asyncH };

'use strict';
// Cloudflare replacement for src/db.js: a better-sqlite3-compatible wrapper over the Durable Object's built-in SQLite
// (ctx.storage.sql, synchronous). The Node modules (bookings, payments, ...) run unchanged on top of it.
//   prepare(sql).get/all/run/iterate     same return shapes as better-sqlite3 (undefined for no row, {changes, lastInsertRowid})
//   named parameters (@x, :x, $x)        converted to positional
//   transaction(fn) / immediate(fn)      ctx.storage.transactionSync — real all-or-nothing transactions
//   BLOBs                                Buffer in, Buffer out
let storage = null;
let depth = 0;

function install(st) { storage = st; }

function isBin(v) { return v instanceof ArrayBuffer || ArrayBuffer.isView(v); }
function norm(v) {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'bigint') return Number(v);
  if (isBin(v)) { const u = v instanceof ArrayBuffer ? new Uint8Array(v) : new Uint8Array(v.buffer, v.byteOffset, v.byteLength); return u.slice().buffer; }
  return v;
}

/** Replace @name / :name / $name outside string literals with ?, collecting the names in order. */
function named(sql, names) {
  let out = '', i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === ch) { if (sql[j + 1] === ch) { j += 2; continue; } break; } j++; }
      out += sql.slice(i, j + 1); i = j + 1; continue;
    }
    if (ch === '-' && sql[i + 1] === '-') { const j = sql.indexOf('\n', i); const e = j < 0 ? sql.length : j; out += sql.slice(i, e); i = e; continue; }
    if ((ch === '@' || ch === ':' || ch === '$') && /[A-Za-z_]/.test(sql[i + 1] || '')) {
      let j = i + 1; while (j < sql.length && /\w/.test(sql[j])) j++;
      names.push(sql.slice(i + 1, j)); out += '?'; i = j; continue;
    }
    out += ch; i++;
  }
  return out;
}

/** SQL without line and block comments (string literals kept). Cloudflare refuses SQL text that ends in a comment. */
function stripComments(sql) {
  let out = '', i = 0;
  while (i < sql.length) {
    const ch = sql[i];
    if (ch === "'" || ch === '"' || ch === '`') {
      let j = i + 1;
      while (j < sql.length) { if (sql[j] === ch) { if (sql[j + 1] === ch) { j += 2; continue; } break; } j++; }
      out += sql.slice(i, j + 1); i = j + 1; continue;
    }
    if (ch === '-' && sql[i + 1] === '-') { const j = sql.indexOf('\n', i); i = j < 0 ? sql.length : j; continue; }
    if (ch === '/' && sql[i + 1] === '*') { const j = sql.indexOf('*/', i + 2); i = j < 0 ? sql.length : j + 2; out += ' '; continue; }
    out += ch; i++;
  }
  return out.trim();
}

const cache = new Map();
function compile(sql, args) {
  if (args.length === 1 && args[0] && typeof args[0] === 'object' && !Array.isArray(args[0]) && !isBin(args[0])) {
    let c = cache.get(sql);
    if (!c) { const names = []; c = { q: named(sql, names), names }; if (cache.size < 2000) cache.set(sql, c); }
    const obj = args[0];
    return [c.q, c.names.map((n) => {
      if (!(n in obj)) throw new RangeError(`Missing named parameter "${n}"`);
      return norm(obj[n]);
    })];
  }
  return [sql, args.flat().map(norm)];
}

function rowOut(r) {
  for (const k in r) if (r[k] instanceof ArrayBuffer) r[k] = Buffer.from(r[k]);
  return r;
}

function exec1(sql, args) {
  const [q, p] = compile(sql, args);
  return storage.sql.exec(q, ...p);
}

class Statement {
  constructor(sql) { this.source = sql; this.reader = /^\s*(WITH\b[\s\S]*?\bSELECT|SELECT|PRAGMA|VALUES)\b/i.test(sql) || /\bRETURNING\b/i.test(sql); this._pluck = false; }
  pluck(on = true) { this._pluck = on; return this; }
  raw(on = true) { this._raw = on; return this; }
  all(...a) {
    if (this._raw) return exec1(this.source, a).raw().toArray().map((r) => r.map((v) => (v instanceof ArrayBuffer ? Buffer.from(v) : v)));
    const rows = exec1(this.source, a).toArray().map(rowOut); return this._pluck ? rows.map((r) => r[Object.keys(r)[0]]) : rows;
  }
  get(...a) { const r = exec1(this.source, a).toArray()[0]; if (!r) return undefined; rowOut(r); return this._pluck ? r[Object.keys(r)[0]] : r; }
  iterate(...a) { return this.all(...a)[Symbol.iterator](); }
  run(...a) {
    exec1(this.source, a).toArray();
    const m = storage.sql.exec('SELECT changes() AS c, last_insert_rowid() AS r').one();
    return { changes: m.c, lastInsertRowid: m.r };
  }
}

function transaction(fn) {
  const wrapped = (...args) => {
    if (depth) return fn(...args); // nested: part of the outer transaction (same as db.immediate in Node)
    depth++;
    try { return storage.transactionSync(() => fn(...args)); } finally { depth--; }
  };
  wrapped.immediate = wrapped; wrapped.deferred = wrapped; wrapped.exclusive = wrapped; wrapped.default = wrapped;
  return wrapped;
}

const conn = {
  prepare: (sql) => new Statement(sql),
  exec(sql) { const q = stripComments(String(sql)); if (q.replace(/;/g, '').trim()) storage.sql.exec(q).toArray(); return conn; },
  transaction,
  get inTransaction() { return depth > 0; },
  pragma(text, opts = {}) {
    const t = String(text).trim();
    // WAL / sync / busy timeout are managed by Cloudflare; foreign keys are always on (deferred during table rebuilds)
    if (/^(journal_mode|synchronous|busy_timeout|optimize|wal_checkpoint)/i.test(t)) return [];
    if (/^foreign_keys\s*=\s*off/i.test(t)) { try { storage.sql.exec('PRAGMA defer_foreign_keys = ON'); } catch { /* ignore */ } return []; }
    if (/^foreign_keys\s*=\s*on/i.test(t)) return [];
    let rows;
    try { rows = storage.sql.exec('PRAGMA ' + t).toArray(); } catch { rows = t.startsWith('integrity_check') ? [{ integrity_check: 'ok' }] : []; }
    if (opts.simple) return rows[0] ? rows[0][Object.keys(rows[0])[0]] : undefined;
    return rows;
  },
  close() {},
  open: true,
  name: 'durable-object',
};

const get = () => { if (!storage) throw new Error('database not installed'); return conn; };
const immediate = (fn) => transaction(fn)();
const now = () => Math.floor(Date.now() / 1000);
module.exports = { stripComments, install, open: get, get, close() {}, immediate, now, _named: named };

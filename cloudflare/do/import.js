'use strict';
// One-time move of the PC database and files into the Durable Object (scripts/move-to-cloudflare.js on the PC sends them).
// Off unless the Worker secret IMPORT_TOKEN is set (32+ characters); every call needs "Authorization: Bearer <token>".
// Set it for the move, delete it afterwards:  npx wrangler secret put IMPORT_TOKEN -c wrangler.api.toml  /  secret delete
//   GET  /api/_import/status        schema version, row counts, whether the database is still fresh
//   POST /api/_import/begin         refuses unless the database is still fresh (no customers, bookings or payments)
//   POST /api/_import/rows          { table, columns, rows }: insert, or update the row with the same key (a resumed move
//                                   can resend a chunk); append-only tables: insert only (INSERT OR IGNORE)
//   PUT  /api/_import/file?path=…   raw bytes of one stored file (screenshots, chat files, uploads, brand files)
//   POST /api/_import/finish        { keep: { table: [[key…]…] } } removes the sample rows the PC does not have (where nothing
//                                   append-only points at them), checks foreign keys, restarts the object (caches reload)
// The other way (scripts/back-to-pc.js: an exact copy of the Cloudflare data for the PC; read only, nothing changes here):
//   GET  /api/_import/export/schema         tables, indexes and triggers (their SQL) + migrations
//   GET  /api/_import/export/rows?table=&after=&limit=   rows in rowid order: { columns, rows, last }
//   GET  /api/_import/export/files          stored files (screenshots, chat files, uploads, brand files): path + size
//   GET  /api/_import/export/file?path=     the bytes of one stored file
// Append-only tables (payments, audit, refunds…) are never emptied: the seed rows a fresh database already has (same ids,
// made by the same migrations) stay, and nothing in them is ever deleted or changed.
const crypto = require('node:crypto');
const db = require('./shim/db.js');
const fs = require('./shim/fs.js');

const SKIP = new Set(['schema_migrations', 'rate_limits', 'cf_files', 'cf_file_chunks']); // bookkeeping / short-lived
const FILE_PREFIXES = ['/data/payment-screenshots/', '/data/chat-blobs/', '/public/images/uploads/', '/public/brand/'];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store' } });

function authorised(request, env) {
  const want = String(env.IMPORT_TOKEN || '');
  if (want.length < 32) return false;
  const got = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const a = crypto.createHash('sha256').update(got).digest(), b = crypto.createHash('sha256').update(want).digest();
  return crypto.timingSafeEqual(a, b);
}

const tables = () => db.get().prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY name`).all().map((r) => r.name);
const appendOnly = () => new Set(db.get().prepare(`SELECT DISTINCT tbl_name FROM sqlite_master WHERE type = 'trigger' AND sql LIKE '%BEFORE DELETE%' AND sql LIKE '%RAISE%'`).all().map((r) => r.tbl_name));
const count = (t) => db.get().prepare(`SELECT COUNT(*) n FROM "${t}"`).get().n;
const decode = (v) => (v && typeof v === 'object' && typeof v.$b64 === 'string' ? Buffer.from(v.$b64, 'base64') : v);

function status() {
  const c = db.get();
  const counts = {};
  for (const t of tables()) counts[t] = count(t);
  return {
    migrations: c.prepare('SELECT name FROM schema_migrations ORDER BY name').all().map((r) => r.name),
    tables: counts, append_only: [...appendOnly()].sort(),
    fresh: counts.customers === 0 && counts.bookings === 0 && counts.payments === 0,
  };
}

function prepareBatch({ table, columns, rows: list }) {
  if (!tables().includes(table) || SKIP.has(table)) throw Object.assign(new Error(`bad table ${table}`), { status: 400 });
  const known = new Set(db.get().prepare(`PRAGMA table_info("${table}")`).all().map((r) => r.name));
  if (!Array.isArray(columns) || !columns.length || columns.some((c) => !known.has(c))) throw Object.assign(new Error(`bad columns for ${table}: ${(columns || []).filter((c) => !known.has(c)).join(', ')}`), { status: 400 });
  if (!Array.isArray(list) || list.some((r) => !Array.isArray(r) || r.length !== columns.length)) throw Object.assign(new Error(`bad rows for ${table}`), { status: 400 });
  const cols = columns.map((x) => `"${x}"`).join(', '), qs = columns.map(() => '?').join(', ');
  const sql = appendOnly().has(table)
    ? `INSERT OR IGNORE INTO "${table}" (${cols}) VALUES (${qs})`
    : `INSERT INTO "${table}" (${cols}) VALUES (${qs}) ON CONFLICT DO UPDATE SET ${columns.map((x) => `"${x}" = excluded."${x}"`).join(', ')}`;
  return { table, list, sql };
}

/** One chunk of one table, or { batches: [...] } — tables that point at each other go in together (one transaction). */
function rows(body) {
  const batches = (Array.isArray(body && body.batches) ? body.batches : [body]).map(prepareBatch);
  const c = db.get();
  const out = {};
  c.transaction(() => {
    c.exec('PRAGMA defer_foreign_keys = ON');
    for (const b of batches) {
      const st = c.prepare(b.sql);
      let added = 0;
      for (const r of b.list) added += st.run(...r.map(decode)).changes;
      out[b.table] = { added };
    }
  })();
  for (const t of Object.keys(out)) out[t].total = count(t);
  return json(200, { ok: true, tables: out });
}

function begin(url) {
  const st = status();
  if (!st.fresh && url.searchParams.get('overwrite') !== 'yes') return json(409, { error: 'not_fresh', message: 'This database already has customers, bookings or payments.' });
  return json(200, { ok: true, ...st });
}

async function file(request, url) {
  const p = String(url.searchParams.get('path') || '');
  if (!FILE_PREFIXES.some((x) => p.startsWith(x)) || p.includes('..') || p.length > 300) return json(400, { error: 'bad_path' });
  const buf = Buffer.from(await request.arrayBuffer());
  if (buf.length > 25 * 1024 * 1024) return json(413, { error: 'too_large' });
  fs.writeFileSync(p, buf);
  return json(200, { ok: true, path: p, bytes: buf.length });
}

function finish(ctx, body) {
  const c = db.get();
  const removed = {}, kept = {};
  const locked = appendOnly();
  for (const [table, keys] of Object.entries((body && body.keep) || {})) {
    if (!tables().includes(table) || locked.has(table) || SKIP.has(table) || !Array.isArray(keys)) continue;
    const pk = c.prepare(`PRAGMA table_info("${table}")`).all().filter((x) => x.pk > 0).sort((x, y) => x.pk - y.pk).map((x) => x.name);
    if (!pk.length) continue;
    const want = new Set(keys.map((k) => JSON.stringify(Array.isArray(k) ? k : [k])));
    const del = c.prepare(`DELETE FROM "${table}" WHERE ${pk.map((x) => `"${x}" = ?`).join(' AND ')}`);
    for (const r of c.prepare(`SELECT ${pk.map((x) => `"${x}"`).join(', ')} FROM "${table}"`).raw().all()) {
      if (want.has(JSON.stringify(r))) continue;
      // foreign keys are checked per statement here: a sample row something append-only still points at stays
      try { del.run(...r); removed[table] = (removed[table] || 0) + 1; } catch { kept[table] = (kept[table] || 0) + 1; }
    }
  }
  const bad = c.prepare('PRAGMA foreign_key_check').all();
  if (bad.length) return json(409, { error: 'foreign_keys', problems: bad.slice(0, 20), count: bad.length, removed, kept });
  // restart the object after this answer: the app keeps settings, prices and permissions in memory
  setTimeout(() => { try { ctx.abort('import finished: reload'); } catch { /* already restarting */ } }, 50);
  return json(200, { ok: true, removed, kept_sample_rows: kept, ...status() });
}

// ---- export (read only)
const INTERNAL = (name) => name.startsWith('__') || SKIP.has(name) && name !== 'schema_migrations' && name !== 'rate_limits';
const enc = (v) => (v instanceof ArrayBuffer || ArrayBuffer.isView(v) ? { $b64: Buffer.from(v.buffer ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : v).toString('base64') } : v);

function exportSchema() {
  const c = db.get();
  const objects = c.prepare(`SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' ORDER BY CASE type WHEN 'table' THEN 0 WHEN 'index' THEN 1 WHEN 'view' THEN 2 ELSE 3 END, rowid`).all()
    .filter((o) => !INTERNAL(o.tbl_name));
  let sequence = [];
  try { sequence = c.prepare('SELECT name, seq FROM sqlite_sequence').all().filter((r) => !INTERNAL(r.name)); } catch { /* no AUTOINCREMENT tables */ }
  const counts = {};
  for (const o of objects) if (o.type === 'table') counts[o.name] = count(o.name);
  return json(200, { objects, sequence, counts, migrations: status().migrations });
}

function exportRows(url) {
  const table = String(url.searchParams.get('table') || '');
  if (!tables().includes(table) || INTERNAL(table)) return json(400, { error: 'bad_table' });
  const after = Number(url.searchParams.get('after') || 0) || 0;
  const limit = Math.min(Math.max(Number(url.searchParams.get('limit') || 500) || 500, 1), 2000);
  const c = db.get();
  const columns = c.prepare(`PRAGMA table_info("${table}")`).all().map((r) => r.name);
  const list = c.prepare(`SELECT rowid, ${columns.map((x) => `"${x}"`).join(', ')} FROM "${table}" WHERE rowid > ? ORDER BY rowid LIMIT ?`).raw().all(after, limit);
  return json(200, { table, columns, rows: list.map((r) => r.slice(1).map(enc)), last: list.length ? list[list.length - 1][0] : null });
}

function exportFiles() {
  const list = db.get().prepare('SELECT path, size FROM cf_files WHERE chunks >= 0 ORDER BY path').all();
  return json(200, { files: list.filter((f) => FILE_PREFIXES.some((x) => f.path.startsWith(x))) });
}

function exportFile(url) {
  const p = String(url.searchParams.get('path') || '');
  if (!FILE_PREFIXES.some((x) => p.startsWith(x)) || p.includes('..') || !fs._stored(p)) return json(404, { error: 'not_found' });
  return new Response(fs.readFileSync(p), { headers: { 'content-type': 'application/octet-stream', 'cache-control': 'no-store' } });
}

/** Returns a Response for /api/_import/*, or null for every other path. */
async function handle(request, env, ctx) {
  const url = new URL(request.url);
  if (!url.pathname.startsWith('/api/_import/')) return null;
  if (!authorised(request, env)) return json(404, { error: 'not_found', message: 'Not found.' }); // looks like it does not exist
  try {
    const route = `${request.method} ${url.pathname.slice('/api/_import/'.length)}`;
    if (route === 'GET status') return json(200, status());
    if (route === 'POST begin') return begin(url);
    if (route === 'POST rows') return rows(await request.json());
    if (route === 'PUT file') return file(request, url);
    if (route === 'GET export/schema') return exportSchema();
    if (route === 'GET export/rows') return exportRows(url);
    if (route === 'GET export/files') return exportFiles();
    if (route === 'GET export/file') return exportFile(url);
    if (route === 'POST finish') return finish(ctx, await request.json().catch(() => ({})));
    return json(404, { error: 'not_found' });
  } catch (e) {
    return json(e.status || 500, { error: 'import_failed', message: String(e && e.message).slice(0, 300) });
  }
}

module.exports = { handle };

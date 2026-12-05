'use strict';
// Cloudflare replacement for `fs` as used by ../../src. A Durable Object has no disk, so:
//  - files the app WRITES (payment screenshots, chat files, uploaded images, brand files) are stored in the Durable
//    Object's own SQLite database (tables cf_files + cf_file_chunks, 1.5 MB per chunk; SQLite rows max out at 8 MB);
//  - files the app only READS (brand SVGs, the voucher font, SMS parser rules) are embedded at build time (files.gen.js);
//  - stored files win over embedded ones (an uploaded logo replaces the default one).
// Only the synchronous calls ../../src uses are implemented; anything else throws a clear error.
const path = require('node:path');
const { Readable } = require('node:stream');
const embedded = require('../files.gen.js');
const site = embedded.__meta.listing; // files of the static site (on Pages): visible to existsSync/statSync/readdirSync only

const CHUNK = 1.5 * 1024 * 1024;
const norm = (p) => path.posix.resolve('/', String(p instanceof URL ? p.pathname : p).replace(/\\/g, '/')).replace(/^\/bundle(?=\/)/, '');
const err = (code, p, syscall) => Object.assign(new Error(`${code}: no such file or directory, ${syscall} '${p}'`), { code, errno: -2, syscall, path: p });

let ready = false;
function conn() {
  const c = require('./db.js').get();
  if (!ready) {
    c.exec(`CREATE TABLE IF NOT EXISTS cf_files (path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime INTEGER NOT NULL, chunks INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS cf_file_chunks (path TEXT NOT NULL, n INTEGER NOT NULL, data BLOB NOT NULL, PRIMARY KEY (path, n));`);
    ready = true;
  }
  return c;
}
const rowAny = (p) => conn().prepare('SELECT path, size, mtime, chunks FROM cf_files WHERE path = ?').get(p);
// A row with chunks = -1 marks a built-in file (embedded / static site) the app deleted: it no longer exists here.
const row = (p) => { const r = rowAny(p); return r && r.chunks >= 0 ? r : null; };
const hidden = (p) => { const r = rowAny(p); return !!r && r.chunks < 0; };
const emb = (p) => (Object.prototype.hasOwnProperty.call(embedded, p) && !hidden(p) ? embedded[p] : null);
const siteSize = (p) => (site[p] != null && !hidden(p) ? site[p] : null);
const embBuf = new Map();
function embeddedBuffer(p) {
  if (!embBuf.has(p)) embBuf.set(p, Buffer.from(emb(p), 'base64'));
  return embBuf.get(p);
}
const isDirPath = (p) => {
  const pre = p.endsWith('/') ? p : p + '/';
  if (Object.keys(embedded).some((k) => k.startsWith(pre)) || Object.keys(site).some((k) => k.startsWith(pre))) return true;
  return !!conn().prepare('SELECT 1 FROM cf_files WHERE chunks >= 0 AND substr(path, 1, ?) = ? LIMIT 1').get(pre.length, pre);
};

function readBuffer(p) {
  const r = row(p);
  if (r) {
    const parts = conn().prepare('SELECT data FROM cf_file_chunks WHERE path = ? ORDER BY n').all(p).map((x) => x.data);
    return Buffer.concat(parts, r.size);
  }
  if (emb(p) != null) return embeddedBuffer(p);
  throw err('ENOENT', p, 'open');
}
function toBuffer(data, enc) {
  if (Buffer.isBuffer(data)) return data;
  if (data instanceof Uint8Array) return Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  return Buffer.from(String(data), typeof enc === 'string' ? enc : enc?.encoding || 'utf8');
}
function write(p, buf) {
  const c = conn();
  c.transaction(() => {
    c.prepare('DELETE FROM cf_file_chunks WHERE path = ?').run(p);
    let n = 0;
    for (let i = 0; i < buf.length || n === 0; i += CHUNK) c.prepare('INSERT INTO cf_file_chunks(path, n, data) VALUES (?, ?, ?)').run(p, n++, buf.subarray(i, i + CHUNK));
    c.prepare('INSERT INTO cf_files(path, size, mtime, chunks) VALUES (?, ?, ?, ?) ON CONFLICT(path) DO UPDATE SET size = excluded.size, mtime = excluded.mtime, chunks = excluded.chunks')
      .run(p, buf.length, Date.now(), n);
  })();
}
function remove(p) {
  const c = conn();
  const builtIn = emb(p) != null || siteSize(p) != null;
  let gone = 0;
  c.transaction(() => {
    c.prepare('DELETE FROM cf_file_chunks WHERE path = ?').run(p);
    gone = c.prepare('DELETE FROM cf_files WHERE path = ? AND chunks >= 0').run(p).changes;
    if (builtIn) { c.prepare('INSERT INTO cf_files(path, size, mtime, chunks) VALUES (?, 0, ?, -1) ON CONFLICT(path) DO UPDATE SET size = 0, mtime = excluded.mtime, chunks = -1').run(p, Date.now()); gone = 1; }
  })();
  return gone;
}
const stat = (size, mtimeMs, dir) => ({
  size, mtimeMs, mtime: new Date(mtimeMs), ctimeMs: mtimeMs, birthtimeMs: mtimeMs, mode: dir ? 0o40700 : 0o100600,
  isFile: () => !dir, isDirectory: () => dir, isSymbolicLink: () => false,
});

const fs = {
  existsSync(p) { p = norm(p); return !!row(p) || emb(p) != null || siteSize(p) != null || isDirPath(p); },
  readFileSync(p, opt) { const b = readBuffer(norm(p)); const enc = typeof opt === 'string' ? opt : opt?.encoding; return enc ? b.toString(enc) : b; },
  writeFileSync(p, data, opt) { write(norm(p), toBuffer(data, opt)); },
  appendFileSync(p, data, opt) { p = norm(p); const prev = fs.existsSync(p) ? readBuffer(p) : Buffer.alloc(0); write(p, Buffer.concat([prev, toBuffer(data, opt)])); },
  copyFileSync(a, b) { write(norm(b), readBuffer(norm(a))); },
  renameSync(a, b) { a = norm(a); b = norm(b); const buf = readBuffer(a); write(b, buf); remove(a); },
  unlinkSync(p) { p = norm(p); if (!remove(p)) throw err('ENOENT', p, 'unlink'); },
  rmSync(p, o = {}) { p = norm(p); if (!remove(p) && !o.force) throw err('ENOENT', p, 'rm'); },
  mkdirSync() { return undefined; }, // folders are implicit
  statSync(p, o = {}) {
    p = norm(p);
    const r = row(p);
    if (r) return stat(r.size, r.mtime, false);
    if (emb(p) != null) return stat(embeddedBuffer(p).length, 0, false);
    if (siteSize(p) != null) return stat(siteSize(p), 0, false);
    if (isDirPath(p)) return stat(0, 0, true);
    if (o.throwIfNoEntry === false) return undefined;
    throw err('ENOENT', p, 'stat');
  },
  readdirSync(p, o = {}) {
    p = norm(p); const pre = p.endsWith('/') ? p : p + '/';
    const names = new Map();
    const add = (full) => { const rest = full.slice(pre.length); const i = rest.indexOf('/'); names.set(i < 0 ? rest : rest.slice(0, i), i >= 0 || names.get(rest) === true); };
    for (const k of Object.keys(embedded)) if (k.startsWith(pre) && !hidden(k)) add(k);
    for (const k of Object.keys(site)) if (k.startsWith(pre) && !hidden(k)) add(k);
    for (const { path: k } of conn().prepare('SELECT path FROM cf_files WHERE chunks >= 0 AND substr(path, 1, ?) = ?').all(pre.length, pre)) add(k);
    const list = [...names.keys()].sort();
    return o.withFileTypes ? list.map((name) => ({ name, isDirectory: () => names.get(name), isFile: () => !names.get(name) })) : list;
  },
  createReadStream(p) { return Readable.from([readBuffer(norm(p))]); },
  // used by sendFile in ../app.js
  _stored: (p) => !!row(norm(p)) || emb(norm(p)) != null,
};
fs.lstatSync = fs.statSync;
fs.promises = {
  readFile: async (p, o) => fs.readFileSync(p, o), writeFile: async (p, d, o) => fs.writeFileSync(p, d, o), unlink: async (p) => fs.unlinkSync(p),
  stat: async (p) => fs.statSync(p), mkdir: async () => undefined, readdir: async (p, o) => fs.readdirSync(p, o), rm: async (p, o) => fs.rmSync(p, o),
};
fs.constants = { F_OK: 0, R_OK: 4, W_OK: 2, X_OK: 1 };

module.exports = new Proxy(fs, {
  get(t, k) {
    if (k in t) return t[k];
    if (typeof k === 'symbol' || k === '__esModule' || k === 'default') return k === 'default' ? t : undefined;
    return () => { throw new Error(`fs.${String(k)} is not available on Cloudflare`); };
  },
});

'use strict';
// Compressed text files (CSS, JS, SVG, JSON, web manifest, HTML) using Node's built-in zlib — no packages.
// Brotli when the browser accepts it, else gzip. Each file is compressed once and kept in memory until it changes
// on disk (checked by size + modified time). Anything unusual (ranges, missing files, other types) falls through to
// the normal static handler, so behaviour stays the same — just 4–5× fewer bytes over the network.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.html': 'text/html; charset=utf-8', '.txt': 'text/plain; charset=utf-8' };
const MIN = 1024;          // smaller files are not worth it
const cache = new Map();   // file -> { key, br, gz }

function encodingFor(req) {
  const a = String(req.headers['accept-encoding'] || '');
  return /\bbr\b/.test(a) ? 'br' : /\bgzip\b/.test(a) ? 'gzip' : null;
}

const REVALIDATE = ['.js', '.css', '.html', '.webmanifest', '.json'];
/** compressed(root, { maxAge, immutable, html }) → express middleware for files under `root`. */
function compressed(root, { maxAge = 0, immutable = false, html = false } = {}) {
  const base = path.resolve(root);
  return (req, res, next) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    if (req.headers.range) return next();
    const enc = encodingFor(req);
    if (!enc) return next();
    let rel;
    try { rel = decodeURIComponent(req.path); } catch { return next(); }
    if (html && rel.endsWith('/')) rel += 'index.html';
    let ext = path.extname(rel).toLowerCase();
    if (html && !ext) { rel += '.html'; ext = '.html'; }
    if (!TYPES[ext]) return next();
    const file = path.join(base, path.normalize(rel));
    if (!file.startsWith(base + path.sep)) return next();
    let st;
    try { st = fs.statSync(file); } catch { return next(); }
    if (!st.isFile() || st.size < MIN) return next();
    const key = `${st.size}-${st.mtimeMs}`;
    let c = cache.get(file);
    if (!c || c.key !== key) {
      const buf = fs.readFileSync(file);
      c = { key, etag: `W/"${st.size.toString(16)}-${Math.floor(st.mtimeMs).toString(16)}"`, mtime: st.mtime.toUTCString() };
      c.br = zlib.brotliCompressSync(buf, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 9, [zlib.constants.BROTLI_PARAM_SIZE_HINT]: buf.length } });
      c.gz = zlib.gzipSync(buf, { level: 9 });
      cache.set(file, c);
    }
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('ETag', c.etag);
    res.setHeader('Last-Modified', c.mtime);
    // v8.4.1 pages, scripts and styles keep the same name in every version: browsers and Cloudflare must check for a newer
    // copy each time (a cheap 304 when nothing changed), so an update is visible at once. Images keep their max-age.
    res.setHeader('Cache-Control', REVALIDATE.includes(ext) ? 'no-cache' : `public, max-age=${Math.floor(maxAge / 1000)}${immutable ? ', immutable' : ''}`);
    if (req.headers['if-none-match'] === c.etag) return res.status(304).end();
    const body = enc === 'br' ? c.br : c.gz;
    res.setHeader('Content-Type', TYPES[ext]);
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Content-Length', body.length);
    if (req.method === 'HEAD') return res.end();
    res.end(body);
  };
}

/** jsonCompress: API answers larger than 2 KB are sent compressed (same JSON, fewer bytes). */
function jsonCompress(req, res, next) {
  const enc = encodingFor(req);
  if (!enc) return next();
  const json = res.json.bind(res);
  res.json = (obj) => {
    const body = Buffer.from(JSON.stringify(obj));
    if (body.length < 2048 || res.getHeader('Content-Encoding')) return json(obj);
    const out = enc === 'br' ? zlib.brotliCompressSync(body, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 5 } }) : zlib.gzipSync(body, { level: 6 });
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Content-Encoding', enc);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Content-Length', out.length);
    return res.end(out);
  };
  next();
}

module.exports = { REVALIDATE, compressed, jsonCompress };

'use strict';
// The Express app of ../../server.js (createApp), used as is inside the Durable Object (index.js). Only file serving is
// adapted: Cloudflare Pages holds the static site, the Durable Object holds the files the app stores itself.
const path = require('node:path');
const express = require('express');
const fs = require('./shim/fs.js');

// res.sendFile(path):
//  - a file the app stored (uploads, brand files, chat files) or an embedded one -> sent from here;
//  - another file of the static site -> X-NX7-Asset header: the Pages Function sends that static file with this
//    response's status and headers (used for /admin pages behind the hidden-admin gate and the 404 page);
//  - anything else -> 404.
express.response.sendFile = function sendFile(p, opts, cb) {
  const done = typeof opts === 'function' ? opts : cb;
  // server.js builds paths from its own folder (/bundle/src/public/…): everything after /public/ is the site file
  const file = path.posix.resolve('/', String(p).replace(/\\/g, '/')).replace(/^.*?\/public\//, '/public/');
  try {
    if (fs._stored(file)) {
      if (!this.get('Content-Type')) this.type(path.extname(file) || 'application/octet-stream');
      this.send(fs.readFileSync(file));
    } else if (file.startsWith('/public/')) {
      this.setHeader('X-NX7-Asset', file.slice('/public'.length));
      this.end();
    } else {
      this.status(404).json({ error: 'not_found', message: 'Not found.' });
    }
    if (done) done();
  } catch (e) {
    if (done) done(e); else throw e;
  }
  return this;
};

// express.static(root under public/): the static site lives on Cloudflare Pages, so a file found there is handed over
// with the same X-NX7-Asset header (via res.sendFile above). This is how the admin pages are served once the hidden-admin
// gate let the visitor in. Index pages, "/admin" -> "/admin/" and the extensions option work as in express.static.
// Other roots (node_modules fonts / vendor files) keep the normal handler.
const nodeStatic = express.static;
express.static = function staticFromPages(root, opts = {}) {
  const base = path.posix.resolve('/', String(root).replace(/\\/g, '/')).replace(/^.*?\/public(?=\/|$)/, '/public');
  if (base !== '/public' && !base.startsWith('/public/')) return nodeStatic.call(this, root, opts);
  const isFile = (f) => { try { return fs.statSync(f).isFile(); } catch { return false; } };
  return function servePagesFile(req, res, next) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return next();
    let rel;
    try { rel = decodeURIComponent(req.path); } catch { return next(); }
    if (rel.includes('\0')) return next();
    const file = path.posix.join(base, rel);
    if (file !== base && !file.startsWith(base + '/')) return next();
    let hit = null;
    if (rel.endsWith('/')) { if (opts.index !== false && isFile(file + 'index.html')) hit = file + 'index.html'; }
    else if (isFile(file)) hit = file;
    else if (opts.index !== false && isFile(file + '/index.html')) {
      const u = req.originalUrl, q = u.indexOf('?');
      return res.redirect(301, q < 0 ? u + '/' : u.slice(0, q) + '/' + u.slice(q));
    } else for (const e of opts.extensions || []) if (isFile(`${file}.${e}`)) { hit = `${file}.${e}`; break; }
    if (!hit) return opts.fallthrough === false ? res.status(404).end() : next();
    if (opts.setHeaders) opts.setHeaders(res, hit, null);
    return res.sendFile(hit);
  };
};

const server = require('../../server.js');

/** Uploaded images and brand files the app stored: served from here (the static site only has the defaults). */
function storedFiles(req, res, next) {
  if ((req.method !== 'GET' && req.method !== 'HEAD') || !/^\/(images\/uploads|brand)\//.test(req.path)) return next();
  let file;
  try { file = '/public' + decodeURIComponent(req.path); } catch { return next(); }
  if (file.includes('..') || !fs._stored(file)) return next();
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'");
  // upload names are unique (never change); brand files keep their names, so browsers re-check them
  res.setHeader('Cache-Control', req.path.startsWith('/images/uploads/') ? 'public, max-age=31536000, immutable' : 'public, max-age=300');
  res.sendFile(file);
}

function createApp() {
  const outer = express();
  outer.disable('x-powered-by');
  outer.use(storedFiles);
  outer.use(server.createApp());
  return outer;
}

let lastPoints = 0;
/** Housekeeping of server.js (runMaintenance every minute, points expiry every 6 h) — run by the Durable Object alarm. */
function runMaintenance(now = Date.now()) {
  const drive = server.runMaintenance();
  if (now - lastPoints >= 6 * 3600e3) {
    lastPoints = now;
    try { require('../../src/discounts').expirePoints(); } catch (e) { console.error('points expiry failed', e); }
  }
  return drive; // the alarm waits for a Google Drive backup run so the Worker is not stopped half-way
}

module.exports = { createApp, runMaintenance };

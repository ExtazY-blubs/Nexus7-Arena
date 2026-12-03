'use strict';
// Minimal multipart/form-data reader for the payment submission (one form = text fields + one screenshot file).
// No temp files: the body is held in memory (capped) and the file goes straight to src/paymentShots.js.
const express = require('express');

const LIMIT = 11 * 1024 * 1024;
const rawMultipart = express.raw({ type: (req) => /^multipart\/form-data/i.test(req.headers['content-type'] || ''), limit: LIMIT });

function parse(buf, contentType) {
  const m = /boundary=(?:"([^"]+)"|([^;]+))/i.exec(contentType || '');
  if (!m) return null;
  const boundary = Buffer.from(`--${(m[1] || m[2]).trim()}`);
  const fields = {}, files = {};
  let pos = buf.indexOf(boundary);
  if (pos < 0) return null;
  while (true) {
    pos += boundary.length;
    if (buf[pos] === 0x2d && buf[pos + 1] === 0x2d) break; // closing "--"
    if (buf[pos] === 0x0d && buf[pos + 1] === 0x0a) pos += 2;
    const headEnd = buf.indexOf('\r\n\r\n', pos);
    if (headEnd < 0) return null;
    const head = buf.slice(pos, headEnd).toString('utf8');
    const next = buf.indexOf(boundary, headEnd + 4);
    if (next < 0) return null;
    const body = buf.slice(headEnd + 4, next - 2); // strip the CRLF before the boundary
    const name = /name="([^"]*)"/i.exec(head)?.[1];
    const filename = /filename="([^"]*)"/i.exec(head)?.[1];
    const type = /content-type:\s*([^\r\n]+)/i.exec(head)?.[1]?.trim() || '';
    if (name && name.length <= 64) {
      if (filename !== undefined) { if (!files[name]) files[name] = { filename: filename.slice(0, 200), type, data: body }; }
      else if (Object.keys(fields).length < 40) fields[name] = body.toString('utf8').slice(0, 2000);
    }
    pos = next;
  }
  return { fields, files };
}

/** Express middleware: JSON bodies pass through untouched; multipart bodies become req.body (fields) + req.files. */
function multipart(req, res, next) {
  rawMultipart(req, res, (err) => {
    if (err) {
      if (err.type === 'entity.too.large') return res.status(413).json({ error: 'bad_screenshot', message: 'Screenshot upload failed. Please try again.', fields: { screenshot: 'Screenshot upload failed. Please try again.' } });
      return next(err);
    }
    if (Buffer.isBuffer(req.body) && /^multipart\/form-data/i.test(req.headers['content-type'] || '')) {
      const out = parse(req.body, req.headers['content-type']);
      if (!out) return res.status(400).json({ error: 'bad_form', message: 'Something went wrong. Please try again.' });
      req.body = out.fields; req.files = out.files;
    } else req.files = req.files || {};
    next();
  });
}

module.exports = { multipart, parse, LIMIT };

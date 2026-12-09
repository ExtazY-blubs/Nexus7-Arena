'use strict';
// Cloudflare replacement for `sharp` (native libvips) with the WebAssembly libraries Photon (raster images) and resvg (SVG).
// Implements the subset of the sharp API ../../src uses: metadata, rotate (EXIF), resize (cover/inside/contain/fill),
// extract, blur, modulate(saturation), tint, flatten, grayscale, normalise, negate, threshold, composite, stats,
// png/webp/jpeg/raw output, toBuffer, toFile. Differences from sharp (documented in cloudflare/README.md):
//  - WebP output is lossless (Photon has no lossy WebP encoder); callers that keep the smaller file still do so;
//  - images over 16 megapixels are refused (the Durable Object has 128 MB of memory);
//  - SVG text uses no fonts (resvg in a Worker has no system fonts), shapes and embedded images render normally.
const photon = require('@cf-wasm/photon');
const resvg = require('@resvg/resvg-wasm');

const MAX_PIXELS = 16e6;
let svgReady = false;
/** Called once by the Durable Object before the first request (resvg needs async initialisation). */
async function init(wasm) { if (!svgReady) { await resvg.initWasm(wasm); svgReady = true; } }

function sniff(b) {
  if (!b || b.length < 4) return null;
  if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'jpeg';
  if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return 'png';
  if (b.length >= 12 && b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  if (b.toString('latin1', 0, 4) === 'GIF8') return 'gif';
  const head = b.toString('utf8', 0, Math.min(b.length, 1024)).replace(/^﻿/, '').trimStart();
  if (head.startsWith('<') && /<svg[\s>]/i.test(b.toString('utf8', 0, Math.min(b.length, 65536)))) return 'svg';
  return null;
}

/** EXIF orientation (1-8) of a JPEG, 1 when absent. */
function orientation(b) {
  let i = 2;
  while (i + 4 < b.length && b[i] === 0xff) {
    const marker = b[i + 1], len = b.readUInt16BE(i + 2);
    if (marker === 0xe1 && b.toString('latin1', i + 4, i + 10) === 'Exif\0\0') {
      const t = i + 10, le = b.toString('latin1', t, t + 2) === 'II';
      const u16 = (o) => (le ? b.readUInt16LE(o) : b.readUInt16BE(o)), u32 = (o) => (le ? b.readUInt32LE(o) : b.readUInt32BE(o));
      const ifd = t + u32(t + 4), n = u16(ifd);
      for (let e = 0; e < n; e++) { const o = ifd + 2 + e * 12; if (o + 10 > b.length) break; if (u16(o) === 0x0112) { const v = u16(o + 8); return v >= 1 && v <= 8 ? v : 1; } }
      return 1;
    }
    if (marker === 0xda) break;
    i += 2 + len;
  }
  return 1;
}

const toBuf = (u8) => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);
function parseColor(c, fallback = [0, 0, 0, 255]) {
  if (!c) return fallback;
  if (typeof c === 'object') return [c.r ?? 0, c.g ?? 0, c.b ?? 0, c.alpha == null ? 255 : Math.round(c.alpha * 255)];
  const m = String(c).trim().match(/^#?([0-9a-f]{6})$/i);
  if (m) return [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16)).concat(255);
  return fallback;
}

// The same upload is usually read several times in one request (check, then optimise): decoded images and encoded
// results are kept per input buffer, so each is computed once. WeakMap: freed with the request's buffers.
const decoded = new WeakMap(); // Buffer -> { opts key -> source }
const encoded = new WeakMap(); // Buffer -> Map(ops+format key -> { data, info })

class Pipeline {
  constructor(input, opts = {}) {
    this.input = input; this.opts = opts; this.ops = []; this.out = null; this.outOpts = {};
  }
  _source() {
    if (this._src) return this._src;
    // sharp({ create: { width, height, channels, background } }): a plain canvas (e.g. the maskable icon's black tile)
    const cr = this.input && !Buffer.isBuffer(this.input) && typeof this.input === 'object' && !(this.input instanceof Uint8Array) ? this.input.create : null;
    if (cr) {
      const [r, g, b, a] = parseColor(cr.background, [0, 0, 0, 255]);
      const px = new Uint8Array(cr.width * cr.height * 4);
      for (let i = 0; i < px.length; i += 4) { px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = cr.channels === 3 ? 255 : a; }
      const img = new photon.PhotonImage(px, cr.width, cr.height);
      this._src = { buf: Buffer.alloc(0), format: 'raw', img, width: cr.width, height: cr.height, orientation: 1 }; // fresh key: never shares a cache entry
      return this._src;
    }
    let buf = this.input;
    if (typeof buf === 'string') buf = require('./fs.js').readFileSync(buf);
    if (!Buffer.isBuffer(buf)) buf = Buffer.from(buf);
    const dk = String(this.opts.density || 72);
    const hit = decoded.get(buf)?.[dk];
    if (hit) { this._src = hit; return hit; }
    const format = sniff(buf);
    if (!format) throw new Error('Input buffer contains unsupported image format');
    let img;
    if (format === 'svg') {
      if (!svgReady) throw new Error('SVG renderer not initialised');
      const svg = buf.toString('utf8'), font = { loadSystemFonts: false, fontBuffers: [] };
      // density as in sharp, capped so the raster stays under ~6 megapixels (a resize usually follows anyway)
      const probe = new resvg.Resvg(svg, { font });
      const zoom = Math.min((this.opts.density || 72) / 72, Math.sqrt(6e6 / Math.max(1, probe.width * probe.height)));
      probe.free();
      const r = new resvg.Resvg(svg, { fitTo: { mode: 'zoom', value: zoom }, font });
      const png = r.render().asPng();
      r.free();
      img = photon.PhotonImage.new_from_byteslice(png);
    } else {
      img = photon.PhotonImage.new_from_byteslice(new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength));
    }
    const width = img.get_width(), height = img.get_height();
    const limit = Math.min(this.opts.limitInputPixels || MAX_PIXELS, MAX_PIXELS);
    if (width * height > limit) { img.free(); throw new Error('Input image exceeds pixel limit'); }
    this._src = { buf, format, img, width, height, orientation: format === 'jpeg' ? orientation(buf) : 1 };
    if (typeof this.input !== 'string') decoded.set(buf, { ...(decoded.get(buf) || {}), [dk]: this._src });
    return this._src;
  }

  // ---- chainable operations
  rotate(angle) { this.ops.push(['rotate', angle]); return this; }
  resize(w, h, o) {
    if (w && typeof w === 'object') o = w; else o = { ...(o || {}), width: w ?? o?.width, height: h ?? o?.height };
    this.ops.push(['resize', o]); return this;
  }
  extract(r) { this.ops.push(['extract', r]); return this; }
  blur(s) { this.ops.push(['blur', s]); return this; }
  modulate(o) { this.ops.push(['modulate', o]); return this; }
  tint(c) { this.ops.push(['tint', c]); return this; }
  flatten(o) { this.ops.push(['flatten', o]); return this; }
  grayscale() { this.ops.push(['grayscale']); return this; }
  greyscale() { return this.grayscale(); }
  normalise() { this.ops.push(['normalise']); return this; }
  normalize() { return this.normalise(); }
  negate() { this.ops.push(['negate']); return this; }
  threshold(n = 128) { this.ops.push(['threshold', n]); return this; }
  composite(list) { this.ops.push(['composite', list]); return this; }
  png(o) { this.out = 'png'; this.outOpts = o || {}; return this; }
  webp(o) { this.out = 'webp'; this.outOpts = o || {}; return this; }
  jpeg(o) { this.out = 'jpeg'; this.outOpts = o || {}; return this; }
  raw() { this.out = 'raw'; return this; }
  toFormat(f, o) { return this[f === 'jpg' ? 'jpeg' : f](o); }

  // ---- terminal calls
  async metadata() {
    const s = this._source();
    return { format: s.format, width: s.width, height: s.height, orientation: s.orientation, hasAlpha: s.format !== 'jpeg', size: s.buf.length };
  }
  async stats() {
    const img = this._run();
    const px = img.get_raw_pixels(), n = px.length / 4;
    const sums = [0, 0, 0, 0];
    for (let i = 0; i < px.length; i += 4) { sums[0] += px[i]; sums[1] += px[i + 1]; sums[2] += px[i + 2]; sums[3] += px[i + 3]; }
    img.free();
    return { channels: sums.map((v) => ({ mean: v / n })) };
  }
  async toBuffer(o = {}) {
    const src = this._source();
    // WebP is always lossless here, so webp() with any options gives the same bytes: one key for all of them
    const key = JSON.stringify([this.opts.density || 72, this.ops, this.out, this.out === 'jpeg' ? this.outOpts.quality || 80 : 0]);
    const cache = typeof this.input === 'string' ? null : encoded.get(src.buf) || encoded.set(src.buf, new Map()).get(src.buf);
    if (cache && !this.ops.some(([op]) => op === 'composite') && cache.has(key)) {
      const c = cache.get(key);
      return o.resolveWithObject ? { data: c.data, info: { ...c.info } } : c.data;
    }
    const r = await this._encode();
    if (cache) cache.set(key, r);
    return o.resolveWithObject ? { data: r.data, info: { ...r.info } } : r.data;
  }
  async _encode() {
    const img = this._run();
    const width = img.get_width(), height = img.get_height();
    const format = this.out || (this._src.format === 'svg' || this._src.format === 'gif' ? 'png' : this._src.format);
    let data;
    if (format === 'raw') data = toBuf(img.get_raw_pixels());
    else if (format === 'jpeg') data = toBuf(img.get_bytes_jpeg(this.outOpts.quality || 80));
    else if (format === 'webp') data = toBuf(img.get_bytes_webp());
    else data = toBuf(img.get_bytes());
    img.free();
    return { data, info: { format, width, height, channels: 4, size: data.length } };
  }
  async toFile(p) {
    const r = await this.toBuffer({ resolveWithObject: true });
    require('./fs.js').writeFileSync(p, r.data);
    return r.info;
  }

  _run() {
    const s = this._source();
    // each run works on a copy, so a pipeline can be read more than once
    let img = new photon.PhotonImage(s.img.get_raw_pixels(), s.width, s.height);
    const swap = (next) => { if (next !== img) img.free(); img = next; };
    for (const [op, a] of this.ops) {
      if (op === 'rotate') {
        if (a == null) {
          const o = s.orientation;
          if ([2, 4, 5, 7].includes(o)) photon.fliph(img);
          if ([3, 4].includes(o)) swap(photon.rotate(img, 180));
          if ([5, 6].includes(o)) swap(photon.rotate(img, 90));
          if ([7, 8].includes(o)) swap(photon.rotate(img, 270));
        } else if (a % 360) swap(photon.rotate(img, a % 360));
      } else if (op === 'resize') swap(resize(img, a));
      else if (op === 'extract') swap(photon.crop(img, a.left, a.top, a.left + a.width, a.top + a.height));
      else if (op === 'blur') photon.gaussian_blur(img, Math.max(1, Math.round((a || 1) * 1.5)));
      else if (op === 'modulate') { if (a && a.saturation != null && a.saturation < 1) photon.desaturate_hsl(img, Math.min(1, 1 - a.saturation)); }
      else if (op === 'tint') swap(tint(img, parseColor(a)));
      else if (op === 'flatten') swap(flatten(img, parseColor(a?.background, [0, 0, 0, 255])));
      else if (op === 'grayscale') photon.grayscale(img);
      else if (op === 'normalise') photon.normalize(img);
      else if (op === 'negate') photon.invert(img);
      else if (op === 'threshold') photon.threshold(img, a);
      else if (op === 'composite') {
        for (const c of a) {
          const over = new Pipeline(c.input)._run();
          const W = img.get_width(), H = img.get_height(), w = over.get_width(), h = over.get_height();
          const x = c.left ?? (c.gravity === 'center' || c.gravity === 'centre' || !c.gravity ? Math.round((W - w) / 2) : 0);
          const y = c.top ?? (c.gravity === 'center' || c.gravity === 'centre' || !c.gravity ? Math.round((H - h) / 2) : 0);
          photon.watermark(img, over, BigInt(x), BigInt(y));
          over.free();
        }
      }
    }
    return img;
  }
}

function resize(img, o) {
  const W = img.get_width(), H = img.get_height();
  let w = o.width || null, h = o.height || null;
  const fit = o.fit || 'cover';
  if (!w && !h) return img;
  if (w && !h) h = Math.max(1, Math.round((H * w) / W));
  else if (h && !w) w = Math.max(1, Math.round((W * h) / H));
  else if (fit === 'inside' || fit === 'contain') {
    const s = Math.min(w / W, h / H);
    if (fit === 'inside') { w = Math.max(1, Math.round(W * s)); h = Math.max(1, Math.round(H * s)); }
  }
  if (o.withoutEnlargement && w >= W && h >= H && fit !== 'contain') return img;
  const filter = o.kernel === 'nearest' ? photon.SamplingFilter.Nearest : photon.SamplingFilter.Lanczos3;
  if (fit === 'cover' && o.width && o.height) {
    const s = Math.max(w / W, h / H);
    const rw = Math.max(w, Math.round(W * s)), rh = Math.max(h, Math.round(H * s));
    const big = photon.resize(img, rw, rh, filter);
    const x = Math.floor((rw - w) / 2), y = Math.floor((rh - h) / 2);
    const out = photon.crop(big, x, y, x + w, y + h);
    big.free();
    return out;
  }
  if (fit === 'contain' && o.width && o.height) {
    const s = Math.min(w / W, h / H);
    const rw = Math.max(1, Math.round(W * s)), rh = Math.max(1, Math.round(H * s));
    const inner = photon.resize(img, rw, rh, filter);
    const bg = parseColor(o.background, [0, 0, 0, 0]);
    const px = new Uint8Array(w * h * 4);
    for (let i = 0; i < px.length; i += 4) px.set(bg, i);
    const canvas = new photon.PhotonImage(px, w, h);
    photon.watermark(canvas, inner, BigInt(Math.floor((w - rw) / 2)), BigInt(Math.floor((h - rh) / 2)));
    inner.free();
    return canvas;
  }
  return photon.resize(img, w, h, filter);
}

function flatten(img, [r, g, b]) {
  const px = img.get_raw_pixels();
  for (let i = 0; i < px.length; i += 4) {
    const a = px[i + 3] / 255;
    px[i] = Math.round(px[i] * a + r * (1 - a)); px[i + 1] = Math.round(px[i + 1] * a + g * (1 - a)); px[i + 2] = Math.round(px[i + 2] * a + b * (1 - a)); px[i + 3] = 255;
  }
  return new photon.PhotonImage(px, img.get_width(), img.get_height());
}

/** Like sharp.tint: keep each pixel's lightness, take the colour's hue. */
function tint(img, [r, g, b]) {
  const px = img.get_raw_pixels();
  const lc = 0.299 * r + 0.587 * g + 0.114 * b || 1;
  for (let i = 0; i < px.length; i += 4) {
    const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
    const k = l / lc;
    px[i] = Math.min(255, Math.round(r * k)); px[i + 1] = Math.min(255, Math.round(g * k)); px[i + 2] = Math.min(255, Math.round(b * k));
  }
  return new photon.PhotonImage(px, img.get_width(), img.get_height());
}

function sharp(input, opts) { return new Pipeline(input, opts); }
sharp.init = init;
sharp.cache = () => undefined;
sharp.concurrency = () => 1;
module.exports = sharp;

'use strict';
// Soft page backgrounds: GET /bg/<slot>.webp returns a heavily blurred, small copy of the photo currently in that
// media slot (stock or uploaded in Admin > Media), so the page background follows photo changes automatically.
// The blur is baked into the image (cheap for phones: no live CSS blur on a full-screen layer).
const path = require('path');
const media = require('./media');

const PUB = path.join(__dirname, '..', 'public');
const ALLOWED = new Set(['hero-1', 'hero-2', 'section-booking', 'section-shop', 'section-tournaments', 'section-community', 'section-location', 'activity-football', 'activity-swimming']);
const cache = new Map(); // slot -> { v, buf }

async function render(slot) {
  if (!ALLOWED.has(slot)) return null;
  const info = media.publicList()[slot];
  if (!info) return null;
  const hit = cache.get(slot);
  if (hit && hit.v === info.v) return hit.buf;
  // The smallest stored width is plenty: it is blurred anyway.
  const first = String(info.srcset || info.src).split(',')[0].trim().split(' ')[0];
  const file = path.join(PUB, path.normalize(first).replace(/^([/\\])+/, ''));
  if (!file.startsWith(PUB)) return null;
  const sharp = require('sharp');
  // ~50 % blur (sports-brand look): the venue stays recognisable, fine detail softens so text reads over it.
  const small = await sharp(file).resize(240, 150, { fit: 'cover' }).blur(1).toBuffer();
  // Warm cinematic grade (floodlight look): colour reduced to a warm amber tone, luminance kept.
  const buf = await sharp(small).resize(1600, 1000, { kernel: 'cubic' }).blur(7).modulate({ saturation: 0.55 }).tint({ r: 200, g: 150, b: 104 }).webp({ quality: 62 }).toBuffer();
  cache.set(slot, { v: info.v, buf });
  return buf;
}

function route(app) {
  app.get('/bg/:slot.webp', async (req, res, next) => {
    try {
      const buf = await render(String(req.params.slot));
      if (!buf) return res.status(404).end();
      res.type('image/webp'); res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(buf);
    } catch (e) { next(e); }
  });
}

module.exports = { route, render, ALLOWED };

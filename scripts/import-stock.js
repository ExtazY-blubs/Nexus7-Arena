#!/usr/bin/env node
'use strict';
// Registers the bundled stock photos (public/images/stock/manifest.json) as the DEFAULT image of each media slot.
// Stock photos are placeholders, not the venue: Admin > Media shows them as "Placeholder" until replaced.
//   node scripts/import-stock.js            register / refresh defaults (does not overwrite photos you uploaded)
const fs = require('fs');
const path = require('path');
const config = require('../src/config');

const MANIFEST = path.join(config.root, 'public', 'images', 'stock', 'manifest.json');

function load() {
  if (!fs.existsSync(MANIFEST)) return [];
  return JSON.parse(fs.readFileSync(MANIFEST, 'utf8')).images || [];
}

/** Called at server start: registers defaults for slots that have none yet (cheap, idempotent). */
function ensureRegistered({ force = false } = {}) {
  const db = require('../src/db');
  const media = require('../src/media');
  let n = 0;
  for (const img of load()) {
    const row = db.get().prepare('SELECT default_src, src FROM media_slots WHERE slot = ?').get(img.slot);
    if (!row) continue;
    if (!force && row.default_src === img.base && row.src) continue;
    media.setDefault(img.slot, { src: img.base, width: img.width, height: img.height, sizes: img.sizes, alt_en: img.alt_en, alt_bn: img.alt_bn, credit: `${img.author} / ${img.source} (${img.license})` });
    n++;
  }
  if (n) media.invalidate();
  return n;
}

if (require.main === module) {
  require('./migrate')({ quiet: true });
  console.log(`Registered ${ensureRegistered({ force: true })} stock image default(s).`);
}
module.exports = { ensureRegistered, load, MANIFEST };

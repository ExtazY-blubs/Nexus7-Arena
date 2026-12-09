#!/usr/bin/env node
'use strict';
// Rebuilds public/brand/approved/* from the approved masters in brand-source/ (N7 Final Logo Kit).
// The artwork is never redrawn or recoloured: one shared crop of the transparent margin (so swapping the ivory and
// charcoal versions never moves the lettering), then lossless PNG resizes at 1x–4x of the ~180 CSS px header width.
// The square monogram is cropped from the Instagram art (its black ground is part of the artwork).
// usage: node scripts/build-approved-logo.js   (then restart the server or pick "Approved N7 logo" in Admin > Brand)
const path = require('path');
const fs = require('fs');
const sharp = require('sharp');

const ROOT = path.join(__dirname, '..');
const SRC = path.join(ROOT, 'brand-source');
const OUT = path.join(ROOT, 'public', 'brand', 'approved');
const WIDTHS = [180, 360, 540, 720];

async function bbox(file, test) {
  const { data, info } = await sharp(file).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  let x0 = info.width, y0 = info.height, x1 = 0, y1 = 0;
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) {
    const p = (y * info.width + x) * 4;
    if (test(data, p)) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  return { x0, y0, x1, y1, W: info.width, H: info.height };
}

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const opaque = (d, p) => d[p + 3] > 8;
  const a = await bbox(path.join(SRC, 'N7_Dark_Header.png'), opaque);
  const b = await bbox(path.join(SRC, 'N7_Light_Header.png'), opaque);
  const x0 = Math.min(a.x0, b.x0), y0 = Math.min(a.y0, b.y0), x1 = Math.max(a.x1, b.x1), y1 = Math.max(a.y1, b.y1);
  const pad = Math.round((y1 - y0) * 0.04);
  const left = Math.max(0, x0 - pad), top = Math.max(0, y0 - pad);
  const crop = { left, top, width: Math.min(a.W, x1 + pad + 1) - left, height: Math.min(a.H, y1 + pad + 1) - top };
  for (const [v, k] of [['Dark', 'on-dark'], ['Light', 'on-light']]) {
    const buf = await sharp(path.join(SRC, `N7_${v}_Header.png`)).extract(crop).png().toBuffer();
    for (const w of WIDTHS) {
      await sharp(buf).resize({ width: w, kernel: 'lanczos3' }).png({ compressionLevel: 9, adaptiveFiltering: true, palette: false })
        .toFile(path.join(OUT, `header-${k}-${w}.png`));
    }
  }
  // v8.23 icon-only N7 mark (boxed N7, transparent, no backing) for the round Book button in the phone bottom bar.
  // Cut from the same transparent header masters (the mark is the first opaque column run, before "NEXUS7"), trimmed
  // tight so it centres optically. Served as plain static files from /images/brand/ (no Worker request on Cloudflare).
  const MARK = path.join(ROOT, 'public', 'images', 'brand');
  fs.mkdirSync(MARK, { recursive: true });
  for (const [v, k] of [['Dark', 'dark'], ['Light', 'light']]) {
    const f = path.join(SRC, `N7_${v}_Header.png`);
    const { data, info } = await sharp(f).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
    let x = 0; const col = (cx) => { for (let y = 0; y < info.height; y++) if (data[(y * info.width + cx) * 4 + 3] > 8) return true; return false; };
    while (x < info.width && !col(x)) x++;
    const mx0 = x; while (x < info.width && col(x)) x++;
    const mb = await bbox(f, (d, p) => d[p + 3] > 8 && ((p / 4) % info.width) >= mx0 && ((p / 4) % info.width) < x);
    const mc = { left: mb.x0, top: mb.y0, width: mb.x1 - mb.x0 + 1, height: mb.y1 - mb.y0 + 1 };
    const buf = await sharp(f).extract(mc).png().toBuffer();
    for (const w of [32, 64, 96]) await sharp(buf).resize({ width: w, kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toFile(path.join(MARK, `n7-mark-${k}-${w}.png`));
    console.log('mark', k, mc);
  }
  const ig = path.join(SRC, 'N7_Instagram.png');
  const m = await bbox(ig, (d, p) => d[p] + d[p + 1] + d[p + 2] > 90);
  const side = Math.round(Math.max(m.x1 - m.x0, m.y1 - m.y0) * 1.12);
  const sq = { left: Math.round((m.x0 + m.x1) / 2 - side / 2), top: Math.round((m.y0 + m.y1) / 2 - side / 2), width: side, height: side };
  await sharp(ig).extract(sq).resize(1024).png({ compressionLevel: 9 }).toFile(path.join(OUT, 'monogram-1024.png'));
  console.log('header crop', crop, '→', WIDTHS.join('/'), 'px; monogram crop', sq);
  console.log('If the crop size changed, update APPROVED in src/brand.js (w, h).');
})().catch((e) => { console.error(e); process.exit(1); });

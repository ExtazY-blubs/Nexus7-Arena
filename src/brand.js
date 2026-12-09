'use strict';
// Brand assets live in ONE place: /public/brand. Every page, the voucher PDF, invoices, emails and the PWA manifest
// read these files, so replacing them (here or in Admin > Settings > Brand) updates the whole site.
//   logo-mark.svg            square mark (placeholder: rounded square with "N7")
//   logo-lockup-dark.svg     mark + name for dark backgrounds
//   logo-lockup-light.svg    mark + name for light backgrounds
//   favicon.svg, favicon-32.png, apple-touch-icon.png, icon-192.png, icon-512.png, maskable-512.png
//   logo-mark.png            raster copy used inside PDFs
//   share.png                1200x630 social share image
// Uploads are rasterised and wrapped in SVG (no uploaded SVG code is ever served), so they are safe to show.
// /public/brand/variants holds the owner's Nexus7 logo traced to vectors in four styles (shield, circle, hex, frame);
// Admin > Brand switches between them with one click.
// v8.20 'approved' = the owner's approved static N7 artwork (masters in /brand-source, PNG derivatives in
// /public/brand/approved). It is the default. Its pixels are used as supplied: never recoloured, wrapped or redrawn
// for the site header (the client shows the PNGs directly); SVG wrappers exist only for PDFs, share image and admin.
const fs = require('fs');
const path = require('path');
const config = require('./config');
const settings = require('./settings');
const audit = require('./audit');
const { fail } = require('./util');

const DIR = path.join(config.root, 'public', 'brand');
const VDIR = path.join(DIR, 'variants');
const VARIANTS = { approved: 'Approved N7 logo', shield: 'Shield', circle: 'Circle', hex: 'Hexagon', frame: 'Open frame' };
const ADIR = path.join(DIR, 'approved');
// Header derivatives (trimmed, lossless): width -> file. Intrinsic size of the trimmed artwork for aspect ratio.
const APPROVED = { w: 1967, h: 478, widths: [180, 360, 540, 720] };
const hasApproved = () => fs.existsSync(path.join(ADIR, 'monogram-1024.png')) && fs.existsSync(path.join(ADIR, 'header-on-dark-720.png'));
const variantOk = (name) => (name === 'approved' ? hasApproved() : !!VARIANTS[name] && hasVariants());
const hasVariants = () => fs.existsSync(path.join(VDIR, 'shield-mark.svg'));
const file = (n) => path.join(DIR, n);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function colors() {
  const s = settings.getAll();
  return { primary: s.brand_primary, accent: s.brand_accent, dark: s.brand_dark, light: s.brand_light };
}

// ------------------------------------------------------------ placeholder artwork (no logo design: "N7" in a rounded square)
function markSvg(c = colors()) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" role="img" aria-label="Nexus7">
  <rect width="512" height="512" rx="112" fill="${c.primary}"/>
  <text x="256" y="330" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="230" fill="${c.accent}">N7</text>
</svg>\n`;
}
function lockupSvg(onDark, c = colors(), name = 'Nexus7') {
  const w = 120 + name.length * 46;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} 112" role="img" aria-label="${esc(name)}">
  <rect x="4" y="4" width="104" height="104" rx="24" fill="${c.primary}"${onDark ? ` stroke="${c.accent}" stroke-opacity=".35" stroke-width="3"` : ''}/>
  <text x="56" y="73" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="46" fill="${c.accent}">N7</text>
  <text x="128" y="74" font-family="Arial, Helvetica, sans-serif" font-weight="800" font-size="56" fill="${onDark ? c.light : c.dark}">${esc(name)}</text>
</svg>\n`;
}
function wrapPng(buf, w, h, label = 'Nexus7') {
  return `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 ${w} ${h}" role="img" aria-label="${esc(label)}"><image width="${w}" height="${h}" href="data:image/png;base64,${buf.toString('base64')}"/></svg>\n`;
}

async function renderRasters() {
  const sharp = require('sharp');
  if (currentVariant() === 'approved' && hasApproved()) return renderApprovedRasters();
  const mark = fs.readFileSync(file('logo-mark.svg'));
  const fav = fs.existsSync(file('favicon.svg')) ? fs.readFileSync(file('favicon.svg')) : mark;
  const png = (src, size) => sharp(src, { density: 300 }).resize(size, size, { fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).png().toBuffer();
  fs.writeFileSync(file('logo-mark.png'), await png(mark, 512));
  // App icons: the mark on a dark rounded tile with a soft accent glow (reads well on any home screen).
  const cc = colors();
  const tile = async (size, radius, inner) => {
    const bg = Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><defs><radialGradient id="g" cx=".3" cy=".2" r=".9"><stop offset="0" stop-color="${cc.primary}"/><stop offset="1" stop-color="${cc.dark}"/></radialGradient>
      <radialGradient id="l" cx=".85" cy=".1" r=".5"><stop offset="0" stop-color="${cc.accent}" stop-opacity=".28"/><stop offset="1" stop-color="${cc.accent}" stop-opacity="0"/></radialGradient></defs>
      <rect width="${size}" height="${size}" rx="${radius}" fill="url(#g)"/><rect width="${size}" height="${size}" rx="${radius}" fill="url(#l)"/></svg>`);
    return sharp(bg).composite([{ input: await png(mark, Math.round(size * inner)), gravity: 'center' }]).png().toBuffer();
  };
  fs.writeFileSync(file('icon-512.png'), await tile(512, 112, 0.72));
  fs.writeFileSync(file('icon-192.png'), await tile(192, 42, 0.72));
  fs.writeFileSync(file('apple-touch-icon.png'), await sharp(await tile(180, 0, 0.7)).flatten({ background: cc.dark }).png().toBuffer());
  fs.writeFileSync(file('favicon-32.png'), await png(fav, 32));
  // Maskable: mark centred in the safe zone on a solid background.
  const c = colors();
  fs.writeFileSync(file('maskable-512.png'), await sharp(await tile(512, 0, 0.56)).flatten({ background: c.dark }).png().toBuffer());
  // Share image 1200x630.
  const name = esc(settings.get('business_name') || 'Nexus7');
  const tag = esc(settings.get('tagline_en') || '');
  const bg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="${c.dark}"/><stop offset=".6" stop-color="${c.primary}"/><stop offset="1" stop-color="${c.dark}"/></linearGradient>
    <radialGradient id="r" cx=".82" cy=".2" r=".6"><stop offset="0" stop-color="${c.accent}" stop-opacity=".35"/><stop offset="1" stop-color="${c.accent}" stop-opacity="0"/></radialGradient></defs>
    <rect width="1200" height="630" fill="url(#g)"/><rect width="1200" height="630" fill="url(#r)"/>
    <g fill="none" stroke="${c.light}" stroke-opacity=".12" stroke-width="4"><rect x="600" y="80" width="560" height="470" rx="8"/><line x1="880" y1="80" x2="880" y2="550"/><circle cx="880" cy="315" r="80"/></g>
    <text x="84" y="470" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="36" fill="${c.accent}">${tag}</text>
    <text x="84" y="520" font-family="Arial, Helvetica, sans-serif" font-weight="600" font-size="26" fill="${c.light}" fill-opacity=".7">${name}</text></svg>`;
  const lock = await sharp(fs.readFileSync(file('logo-lockup-dark.svg')), { density: 200 }).resize({ width: 640, height: 150, fit: 'inside' }).png().toBuffer();
  fs.writeFileSync(file('share.png'), await sharp(Buffer.from(bg)).composite([{ input: lock, left: 80, top: 230 }]).png().toBuffer());
}

/** v8.20 app icons, favicon and share image from the approved artwork (pixels as supplied, only resized). */
async function renderApprovedRasters() {
  const sharp = require('sharp');
  const mono = path.join(ADIR, 'monogram-1024.png');
  const sq = (size) => sharp(mono).resize(size, size, { kernel: 'lanczos3' }).png({ compressionLevel: 9 }).toBuffer();
  fs.writeFileSync(file('logo-mark.png'), await sq(512));
  fs.writeFileSync(file('icon-512.png'), await sq(512));
  fs.writeFileSync(file('icon-192.png'), await sq(192));
  fs.writeFileSync(file('apple-touch-icon.png'), await sq(180));
  fs.writeFileSync(file('favicon-32.png'), await sq(32));
  // Maskable: the monogram inside the 80% safe zone on the artwork's own black.
  fs.writeFileSync(file('maskable-512.png'), await sharp({ create: { width: 512, height: 512, channels: 3, background: '#000000' } }).composite([{ input: await sq(368), gravity: 'center' }]).png().toBuffer());
  const c = colors();
  const name = esc(settings.get('business_name') || 'Nexus7');
  const tag = esc(settings.get('tagline_en') || '');
  const bg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630"><rect width="1200" height="630" fill="${c.dark}"/>
    <text x="84" y="470" font-family="Arial, Helvetica, sans-serif" font-weight="700" font-size="36" fill="${c.accent}">${tag}</text>
    <text x="84" y="520" font-family="Arial, Helvetica, sans-serif" font-weight="600" font-size="26" fill="${c.light}" fill-opacity=".7">${name}</text></svg>`;
  const lock = await sharp(path.join(ADIR, 'header-on-dark-720.png')).resize({ width: 640 }).png().toBuffer();
  fs.writeFileSync(file('share.png'), await sharp(Buffer.from(bg)).composite([{ input: lock, left: 80, top: 200 }]).png().toBuffer());
}

/**
 * Logo colours follow the brand (v4): the lime parts of the owner's logo become the brand accent, its darker shade a deeper
 * accent and the deep greens the brand dark — so the logo always matches the site. Admin > Brand can keep the original colours.
 */
const shade = (hex, f) => '#' + [1, 3, 5].map((i) => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, '0')).join('').toUpperCase();
const tintKey = () => { const c = colors(); return settings.get('brand_logo_tint') === 'original' ? 'original' : `${c.accent}|${c.dark}`.toUpperCase(); };
function tintLogo(buf) {
  if (settings.get('brand_logo_tint') === 'original') return buf;
  const c = colors();
  return Buffer.from(String(buf).replace(/#B9F13E/gi, c.accent).replace(/#5C9410/gi, shade(c.accent, 0.58)).replace(/#0B1610|#101713/gi, c.dark));
}

/** Use one of the owner's logo styles (files in /public/brand/variants). */
async function applyVariant(name) {
  if (!variantOk(name)) return false;
  fs.mkdirSync(DIR, { recursive: true });
  if (name === 'approved') {
    // SVG copies for PDFs, the share image and Admin previews: the supplied PNG pixels wrapped, never recoloured.
    const sharp = require('sharp');
    const label = settings.get('business_name') || 'Nexus7';
    const mono = await sharp(path.join(ADIR, 'monogram-1024.png')).resize(256).png().toBuffer();
    fs.writeFileSync(file('logo-mark.svg'), wrapPng(mono, 256, 256, label));
    fs.writeFileSync(file('favicon.svg'), wrapPng(await sharp(path.join(ADIR, 'monogram-1024.png')).resize(64).png().toBuffer(), 64, 64, label));
    for (const k of ['dark', 'light']) {
      const p = await sharp(path.join(ADIR, `header-on-${k}-360.png`)).png().toBuffer(); const m = await sharp(p).metadata();
      fs.writeFileSync(file(`logo-lockup-${k}.svg`), wrapPng(p, m.width, m.height, label));
    }
  } else {
    const v = (k) => tintLogo(fs.readFileSync(path.join(VDIR, `${name}-${k}.svg`)));
    fs.writeFileSync(file('logo-mark.svg'), v('mark'));
    fs.writeFileSync(file('favicon.svg'), v('mark'));
    fs.writeFileSync(file('logo-lockup-dark.svg'), v('lockup-dark'));
    fs.writeFileSync(file('logo-lockup-light.svg'), v('lockup-light'));
  }
  if (fs.existsSync(file('.placeholder'))) fs.unlinkSync(file('.placeholder'));
  fs.writeFileSync(file('.variant'), name);
  fs.writeFileSync(file('.tint'), tintKey());
  settings.set('brand_logo_variant', name);
  await renderRasters();
  return true;
}
const currentVariant = () => (fs.existsSync(file('.variant')) ? fs.readFileSync(file('.variant'), 'utf8').trim() : null);

async function selectVariant(name, staff, ip) {
  if (!VARIANTS[name]) fail(400, 'bad_variant', 'Unknown logo style.');
  if (!variantOk(name)) fail(409, 'no_variants', 'The logo style files are missing from /public/brand.');
  await applyVariant(name);
  bump(staff);
  audit.log({ type: 'staff', id: staff.id }, 'brand.variant', 'brand', 'logo', null, { variant: name }, null, ip);
  return status();
}

/** Default brand files: the owner's Nexus7 logo (shield style) when available, otherwise the "N7" placeholder. */
async function writePlaceholders() {
  if (await applyVariant(settings.get('brand_logo_variant') || 'approved')) return;
  if (await applyVariant('shield')) return;
  if (fs.existsSync(file('.variant'))) fs.unlinkSync(file('.variant'));
  fs.mkdirSync(DIR, { recursive: true });
  const c = colors();
  fs.writeFileSync(file('logo-mark.svg'), markSvg(c));
  fs.writeFileSync(file('favicon.svg'), markSvg(c));
  fs.writeFileSync(file('logo-lockup-dark.svg'), lockupSvg(true, c));
  fs.writeFileSync(file('logo-lockup-light.svg'), lockupSvg(false, c));
  fs.writeFileSync(file('.placeholder'), 'The logo in this folder is a temporary placeholder. Replace it in Admin > Settings > Brand.\n');
  await renderRasters();
}

async function ensure() {
  // First run, or an install still showing the old "N7" placeholder: switch to the owner's logo. Uploaded logos are never touched.
  if (!fs.existsSync(file('logo-mark.svg')) || !fs.existsSync(file('icon-512.png')) || (fs.existsSync(file('.placeholder')) && hasVariants())) {
    await writePlaceholders();
    bump(null);
    return;
  }
  // Logo colours out of date with the brand colours (e.g. after the v4 palette change): recolour the current style once.
  const cur = currentVariant();
  // v8.20 the approved artwork is the chosen style but the files still show an older traced style: switch once.
  // An uploaded logo (no style file) is never replaced automatically; staff can pick the approved logo in Admin > Brand.
  const want = settings.get('brand_logo_variant');
  if (want === 'approved' && cur && cur !== 'approved' && hasApproved()) { await applyVariant('approved'); bump(null); return; }
  const done = fs.existsSync(file('.tint')) ? fs.readFileSync(file('.tint'), 'utf8').trim() : '';
  if (cur && cur !== 'approved' && hasVariants() && done !== tintKey()) { await applyVariant(cur); bump(null); }
}

const KINDS = { mark: 'logo-mark.svg', lockup_dark: 'logo-lockup-dark.svg', lockup_light: 'logo-lockup-light.svg', favicon: 'favicon.svg' };

async function upload(kind, buf, staff, ip) {
  if (!KINDS[kind]) fail(400, 'bad_kind', 'Unknown brand file.');
  const sharp = require('sharp');
  if (!buf || buf.length < 50) fail(400, 'no_file', 'Choose an image file.');
  if (buf.length > 5 * 1024 * 1024) fail(413, 'too_large', 'Logo files must be 5 MB or smaller.');
  let meta;
  try { meta = await sharp(buf, { density: 300 }).metadata(); } catch { fail(400, 'bad_image', 'That file is not a supported image (PNG, JPG, WebP or SVG).'); }
  const square = kind === 'mark' || kind === 'favicon';
  const maxW = square ? 512 : 1200;
  const pngBuf = await sharp(buf, { density: 300 }).resize({ width: maxW, height: square ? maxW : 400, fit: 'inside', withoutEnlargement: meta.format !== 'svg' }).png().toBuffer();
  const m2 = await sharp(pngBuf).metadata();
  fs.writeFileSync(file(KINDS[kind]), wrapPng(pngBuf, m2.width, m2.height, settings.get('business_name') || 'Nexus7'));
  if (fs.existsSync(file('.placeholder'))) fs.unlinkSync(file('.placeholder'));
  if (fs.existsSync(file('.variant'))) fs.unlinkSync(file('.variant'));
  if (kind === 'mark' || kind === 'favicon') await renderRasters();
  bump(staff);
  audit.log({ type: 'staff', id: staff.id }, 'brand.upload', 'brand', kind, null, { file: KINDS[kind], width: m2.width, height: m2.height }, null, ip);
  return status();
}

const HEX = /^#[0-9a-fA-F]{6}$/;
async function setColors(b, staff, ip) {
  const next = {};
  for (const [k, key] of [['primary', 'brand_primary'], ['accent', 'brand_accent'], ['dark', 'brand_dark'], ['light', 'brand_light']]) {
    if (b[k] !== undefined) { if (!HEX.test(b[k])) fail(400, 'validation', `Colour "${k}" must look like #102D25.`); next[key] = b[k].toUpperCase(); }
  }
  const old = colors();
  for (const [k, v] of Object.entries(next)) settings.set(k, v, staff.id);
  // The N7 placeholder follows the colours; the owner's logo styles and uploaded logos keep their own colours (icons re-render).
  if (b.logo_tint !== undefined) settings.set('brand_logo_tint', b.logo_tint === 'original' ? 'original' : 'accent', staff.id);
  if (fs.existsSync(file('.placeholder')) && !hasVariants()) await writePlaceholders();
  else if (currentVariant() && variantOk(currentVariant())) await applyVariant(currentVariant()); // traced styles recolour with the brand; the approved artwork never does
  else await renderRasters();
  bump(staff);
  audit.log({ type: 'staff', id: staff.id }, 'brand.colors', 'brand', 'colors', old, colors(), null, ip);
  return status();
}

async function resetPlaceholder(staff, ip) {
  settings.set('brand_logo_variant', 'approved', staff.id);
  await writePlaceholders();
  bump(staff);
  audit.log({ type: 'staff', id: staff.id }, 'brand.reset', 'brand', 'all', null, null, 'Reset to the default Nexus7 logo', ip);
  return status();
}

function bump(staff) { settings.set('brand_version', (settings.get('brand_version') || 1) + 1, staff ? staff.id : null); }

function status() {
  const v = settings.get('brand_version') || 1;
  const url = (n) => `/brand/${n}?v=${v}`;
  return { placeholder: fs.existsSync(file('.placeholder')), variant: currentVariant(), uploaded: !fs.existsSync(file('.placeholder')) && !currentVariant(),
    variants: Object.entries(VARIANTS).filter(([code]) => variantOk(code)).map(([code, label]) => (code === 'approved'
      ? { code, label, mark: '/brand/approved/monogram-1024.png', lockup_dark: '/brand/approved/header-on-dark-360.png', lockup_light: '/brand/approved/header-on-light-360.png' }
      : { code, label, mark: `/brand/variants/${code}-mark.svg`, lockup_dark: `/brand/variants/${code}-lockup-dark.svg`, lockup_light: `/brand/variants/${code}-lockup-light.svg` })),
    // v8.20 the site header shows the approved PNGs directly (srcset), chosen by the surface behind the logo
    header: currentVariant() === 'approved' && hasApproved() ? { w: APPROVED.w, h: APPROVED.h, widths: APPROVED.widths, base: '/brand/approved/header-on-' } : null,
    version: v, colors: colors(), logo_tint: settings.get('brand_logo_tint') === 'original' ? 'original' : 'accent',
    files: { mark: url('logo-mark.svg'), lockup_dark: url('logo-lockup-dark.svg'), lockup_light: url('logo-lockup-light.svg'), favicon: url('favicon.svg'),
      icon_192: url('icon-192.png'), icon_512: url('icon-512.png'), share: url('share.png'), apple: url('apple-touch-icon.png') } };
}

/** CSS variables generated from the brand colours. Linked by every page after tokens.css. */
function themeCss() {
  const c = colors();
  const rgb = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)).join(' ');
  return `/* Generated from Admin > Settings > Brand. */
:root{--brand-primary:${c.primary};--brand-accent:${c.accent};--brand-dark:${c.dark};--brand-light:${c.light};--brand-primary-rgb:${rgb(c.primary)};--brand-accent-rgb:${rgb(c.accent)};--brand-dark-rgb:${rgb(c.dark)};--brand-light-rgb:${rgb(c.light)}}
`;
}

function manifest() {
  const s = settings.getAll();
  const v = s.brand_version || 1;
  const icon = (n, size, purpose = 'any') => ({ src: `/brand/${n}?v=${v}`, sizes: `${size}x${size}`, type: 'image/png', purpose });
  const shots = path.join(DIR, 'screenshots');
  const screenshots = [];
  for (const [f, w, h, form, label] of [['home-narrow.webp', 780, 1688, 'narrow', 'Home — six sports, live booking'], ['book-narrow.webp', 780, 1688, 'narrow', 'Book a slot in seconds'],
    ['availability-narrow.webp', 780, 1688, 'narrow', 'Live availability'], ['home-wide.webp', 1440, 900, 'wide', 'Nexus7 Arena on a big screen']]) {
    if (fs.existsSync(path.join(shots, f))) screenshots.push({ src: `/brand/screenshots/${f}?v=${v}`, sizes: `${w}x${h}`, type: 'image/webp', form_factor: form, label });
  }
  return {
    id: '/',
    name: `${s.business_name || 'Nexus7'} – ${s.tagline_en || 'Book. Play.'}`.slice(0, 60),
    short_name: s.business_name || 'Nexus7',
    description: 'Book football, box cricket, mini bar, badminton, 8-ball pool and swimming. Live availability, instant QR vouchers, tournaments and loyalty points.',
    start_url: '/?source=pwa', scope: '/', display: 'standalone', display_override: ['standalone', 'minimal-ui'], orientation: 'portrait',
    background_color: s.brand_dark, theme_color: s.brand_dark, lang: 'en', dir: 'ltr', categories: ['sports', 'lifestyle', 'entertainment'],
    launch_handler: { client_mode: ['navigate-existing', 'auto'] }, prefer_related_applications: false,
    icons: [icon('icon-192.png', 192), icon('icon-512.png', 512), icon('maskable-512.png', 512, 'maskable')],
    screenshots,
    shortcuts: [
      { name: 'Book now', short_name: 'Book', description: 'Pick a facility and a free slot', url: '/book.html?source=shortcut', icons: [icon('icon-192.png', 192)] },
      { name: 'Live availability', short_name: 'Slots', url: '/availability.html?source=shortcut', icons: [icon('icon-192.png', 192)] },
      { name: 'My bookings', short_name: 'Bookings', url: '/account/#/bookings', icons: [icon('icon-192.png', 192)] },
      { name: 'Track a booking', short_name: 'Track', url: '/track.html?source=shortcut', icons: [icon('icon-192.png', 192)] },
    ],
  };
}

module.exports = { DIR, VARIANTS, ensure, writePlaceholders, applyVariant, selectVariant, upload, setColors, resetPlaceholder, status, themeCss, manifest, markSvg, lockupSvg };

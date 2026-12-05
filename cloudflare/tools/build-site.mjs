// Builds the static site for Cloudflare Pages into cloudflare/dist (never edits ../public):
//  - copies ../public
//  - copies the self-hosted fonts and libraries the Node server serves from node_modules (/fonts, /vendor/*)
//  - injects the release version into sw.js (as server.js does at /sw.js)
//  - writes _routes.json: ONLY these paths run code (Worker requests are counted against the free quota);
//    every other file is served as a free static file.
// Run from cloudflare/: npm run build   (needs the root project's node_modules)
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const pub = path.join(root, 'public');
const out = path.resolve(here, '../dist');
const nm = path.join(root, 'node_modules');

rmSync(out, { recursive: true, force: true });
// public/images/uploads holds owner uploads on the PC (not in git) — on Cloudflare uploads live in R2.
cpSync(pub, out, { recursive: true, filter: (src) => !src.startsWith(path.join(pub, 'images', 'uploads')) });

// fonts: copy exactly the files the pages reference (/fonts/<family>/files/<file>.woff2)
const refs = new Set();
const walk = (d) => { for (const f of readdirSync(d)) { const p = path.join(d, f); if (statSync(p).isDirectory()) walk(p); else if (/\.(css|html|js)$/.test(f)) for (const m of readFileSync(p, 'utf8').matchAll(/\/fonts\/([A-Za-z0-9@/._-]+\.woff2)/g)) refs.add(m[1]); } };
walk(pub);
for (const r of refs) {
  const src = path.join(nm, '@fontsource', r);
  if (!existsSync(src)) throw new Error(`font missing in node_modules: ${r}`);
  mkdirSync(path.dirname(path.join(out, 'fonts', r)), { recursive: true });
  cpSync(src, path.join(out, 'fonts', r));
}
// libraries (same folders as server.js /vendor/*)
for (const [name, dir] of [['gsap', 'gsap/dist'], ['lenis', 'lenis/dist'], ['jsqr', 'jsqr/dist']]) cpSync(path.join(nm, dir), path.join(out, 'vendor', name), { recursive: true });

// service worker cache version = release version (server.js /sw.js)
const v = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8')).version;
const sw = path.join(out, 'sw.js');
writeFileSync(sw, readFileSync(sw, 'utf8').replace(/const VERSION = '[^']*';/, `const VERSION = 'nx7-shell-${v}';`));

// security + cache headers of the static files (Pages _headers): the same helmet headers server.js sends
// (src/securityHeaders.js), plus the cache rules of server.js. Pages applies them to static files only; everything the
// Function answers gets its headers from the app itself.
const rootRequire = createRequire(path.join(root, 'package.json'));
const { helmetOptions, PERMISSIONS } = rootRequire('./src/securityHeaders.js');
const sec = {};
rootRequire('helmet')(helmetOptions({ cookieSecure: true }))({}, { setHeader: (k, v) => { sec[k] = v; }, removeHeader: (k) => { delete sec[k]; }, getHeader: (k) => sec[k] }, () => {});
sec['Permissions-Policy'] = PERMISSIONS;
const block = (pattern, h) => `${pattern}\n${Object.entries(h).map(([k, v]) => `  ${k}: ${v}`).join('\n')}\n`;
writeFileSync(path.join(out, '_headers'), [
  block('/*', sec),
  block('/*.html', { 'Cache-Control': 'no-cache' }), block('/*.js', { 'Cache-Control': 'no-cache' }), block('/*.css', { 'Cache-Control': 'no-cache' }),
  block('/sw.js', { 'Cache-Control': 'no-cache', 'Service-Worker-Allowed': '/' }),
  block('/fonts/*', { 'Cache-Control': 'public, max-age=2592000, immutable' }),
  block('/vendor/*', { 'Cache-Control': 'public, max-age=2592000' }),
  block('/images/*', { 'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'public, max-age=3600' }),
].join('\n'));

// only these paths invoke the Function (everything the Node server makes itself; the rest are free static files)
writeFileSync(path.join(out, '_routes.json'), JSON.stringify({ version: 1, include: ['/api/*', '/admin', '/admin/*', '/staff-login', '/staff-login/*', '/manage-*', '/ws', '/v/*', '/verify-email', '/brand/*', '/images/uploads/*', '/manifest.webmanifest', '/bg/*', '/sport/*', '/pricing.html', '/speculation-rules.json', '/styleguide'], exclude: [] }, null, 2));
console.log(`site: ${out} · ${refs.size} font files · sw ${v}`);

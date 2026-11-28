#!/usr/bin/env node
'use strict';
/*
 * Builds the OFFLINE PREVIEW (dist/preview/): static snapshots of the real v2 pages rendered with SAMPLE data, viewable by
 * double-clicking index.html with no server. Nothing in the preview works (no booking, no payment); it only shows the look.
 * Needs Playwright + Chromium (developer machine).   node scripts/build-preview.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const root = path.join(__dirname, '..');
const out = path.join(root, 'dist', 'preview');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-preview-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(tmp, 'none.env'), DB_PATH: path.join(tmp, 'p.db'), BACKUP_DIR: path.join(tmp, 'b'), SESSION_SECRET: 'preview-'.padEnd(64, 'x'), NODE_ENV: 'test' });

(async () => {
  const { chromium } = require('playwright');
  const sample = await require('./sample-data').run({ quiet: true });
  const db = require('../src/db');
  const { createApp } = require('../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const d = db.get();
  const tour = d.prepare('SELECT code FROM tournaments ORDER BY id LIMIT 1').get().code;
  const acts = d.prepare('SELECT code FROM activities ORDER BY sort').all().map((x) => x.code);

  // url -> file name in the preview
  const pages = [['/', 'index.html'], ['/facilities.html', 'facilities.html'], ...acts.map((a) => [`/facility.html?code=${a}`, `facility-${a}.html`]),
    ['/availability.html', 'availability.html'], ['/book.html?activity=football', 'book.html'], ['/shop.html', 'shop.html'], ['/tournaments.html', 'tournaments.html'],
    [`/tournament.html?code=${tour}`, 'tournament.html'], ['/community.html', 'community.html'], ['/about.html', 'about.html'], ['/login.html', 'login.html'],
    ['/track.html', 'track.html'], ['account:/account/', 'account.html'], ['admin:/admin/#/', 'admin.html'], ['admin:/admin/#/calendar', 'admin-calendar.html'],
    ['admin:/admin/#/pos', 'admin-pos.html'], ['admin:/admin/#/brand', 'admin-brand.html'], ['admin:/admin/#/media', 'admin-media.html']];
  const map = new Map(pages.map(([u, f]) => [u.replace(/^(account|admin):/, ''), f]));
  map.set('/book.html', 'book.html'); map.set('/tournament.html', 'tournament.html'); map.set('/admin/', 'admin.html'); map.set('/account/', 'account.html');

  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const assets = new Set();
  const browser = await chromium.launch();
  const ctxFor = async (kind) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { try { localStorage.setItem('nx7_onboarded', '1'); } catch { /* */ } });
    if (kind) {
      await ctx.request.get(base + '/api/csrf');
      if (kind === 'admin') await ctx.request.get(base + require('../src/adminGate').adminPath() + '/', { maxRedirects: 0 });
      const csrf = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
      const url = kind === 'admin' ? '/api/admin/auth/login' : '/api/auth/login';
      const data = kind === 'admin' ? { username: 'sample.owner', password: sample.password } : { identifier: '01900000001', password: sample.password };
      await ctx.request.post(base + url, { data, headers: { 'x-csrf-token': csrf } });
    }
    return ctx;
  };
  const ctxs = { public: await ctxFor(null), account: await ctxFor('customer'), admin: await ctxFor('admin') };

  for (const [u, file] of pages) {
    const kind = u.startsWith('admin:') ? 'admin' : u.startsWith('account:') ? 'account' : 'public';
    const url = u.replace(/^(account|admin):/, '');
    const page = await ctxs[kind].newPage();
    await page.goto(base + url);
    await page.waitForLoadState('networkidle');
    for (let y = 0; y < 15000; y += 600) { await page.evaluate((v) => window.scrollTo(0, v), y); await page.waitForTimeout(40); }
    await page.evaluate(() => window.scrollTo(0, 0));
    await page.waitForTimeout(400);
    let html = await page.evaluate(() => {
      document.querySelectorAll('script, .toast-host, .drawer-back').forEach((e) => e.remove());
      document.querySelectorAll('.reveal').forEach((e) => e.classList.add('in'));
      document.querySelectorAll('[srcset]').forEach((e) => e.removeAttribute('srcset'));
      const bar = document.createElement('div');
      bar.setAttribute('style', 'position:sticky;top:0;z-index:999;background:#F2B84B;color:#101713;font:700 14px/1.4 system-ui,sans-serif;padding:8px 16px;text-align:center');
      bar.textContent = 'OFFLINE PREVIEW — a static snapshot with SAMPLE data. Buttons and forms do nothing here. Run the real app (README) to use it.';
      document.body.prepend(bar);
      return '<!doctype html>\n' + document.documentElement.outerHTML;
    });
    // Collect and relativise asset URLs (admin pages link their stylesheet relative to /admin/).
    if (kind === 'admin') html = html.replace(/href="admin\.css(\?[^"]*)?"/g, 'href="/admin/admin.css"');
    html = html.replace(/(src|href)="(\/(?:assets|images|brand)\/[^"?#]+|\/admin\/[^"?#]+\.css)(?:\?[^"]*)?"/g, (m, attr, p) => { assets.add(p); return `${attr}="${p.slice(1)}"`; });
    html = html.replace(/url\((['"]?)(\/(?:images|brand)\/[^)'"?]+)(?:\?[^)'"]*)?\1\)/g, (m, q, p) => { assets.add(p); return `url(${q}${p.slice(1)}${q})`; });
    html = html.replace(/href="([^"]*)"/g, (m, h) => {
      if (/^(https?:|mailto:|tel:|#|assets\/|images\/|brand\/|admin\/admin\.css)/.test(h)) return m;
      if (h.startsWith('/manifest')) return 'href="#"';
      const clean = h.split('#')[0];
      const hit = map.get(h) || map.get(clean) || map.get(clean.split('?')[0]);
      return `href="${hit || '#'}"`;
    });
    html = html.replace(/<link[^>]+manifest[^>]*>/g, '');
    fs.writeFileSync(path.join(out, file), html);
    await page.close();
    process.stdout.write('.');
  }
  // theme.css is generated by the server; save its current output.
  const themeCss = await (await fetch(base + '/brand/theme.css')).text();
  for (const p of assets) {
    const dst = path.join(out, p);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    if (p === '/brand/theme.css') { fs.writeFileSync(dst, themeCss); continue; }
    const src = path.join(root, 'public', p);
    if (fs.existsSync(src)) fs.copyFileSync(src, dst);
  }
  // Fonts referenced by tokens.css.
  const tokens = path.join(out, 'assets/css/tokens.css');
  if (fs.existsSync(tokens)) {
    let css = fs.readFileSync(tokens, 'utf8');
    css = css.replace(/url\(\/fonts\/([^)]+)\)/g, (m, f) => {
      const src = path.join(root, 'node_modules/@fontsource', f);
      const dst = path.join(out, 'fonts', f);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      if (fs.existsSync(src)) fs.copyFileSync(src, dst);
      return `url(../../fonts/${f})`;
    });
    fs.writeFileSync(tokens, css);
  }
  for (const f of ['app.css']) {
    const p = path.join(out, 'assets/css', f);
    if (fs.existsSync(p)) fs.writeFileSync(p, fs.readFileSync(p, 'utf8').replace(/url\(\/(images|brand)\//g, 'url(../../$1/'));
  }
  fs.copyFileSync(path.join(root, 'CREDITS.md'), path.join(out, 'CREDITS.md'));
  fs.writeFileSync(path.join(out, 'README.txt'), 'Nexus7 Arena v2 — OFFLINE PREVIEW\n\nDouble-click index.html. These are static snapshots of the real pages with SAMPLE data.\nNothing can be booked or paid here. The photos are licensed stock placeholders (see CREDITS.md), not the venue.\nThe full app is in nexus7-v2.zip (see its README).\n');
  await browser.close();
  server.close();
  db.close();
  console.log(`\nPreview written to ${out} (${pages.length} pages, ${assets.size} assets).`);
})().catch((e) => { console.error(e); process.exit(1); });

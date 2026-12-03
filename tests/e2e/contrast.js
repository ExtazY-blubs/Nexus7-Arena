#!/usr/bin/env node
'use strict';
/*
 * Colour-contrast audit against the real rendered pixels (so photos, gradients and glass are included):
 *   1. record every visible text run (position, colour, size, weight);
 *   2. make all text transparent and screenshot what is behind it;
 *   3. contrast = text colour vs. the median background pixel under the text (WCAG 2.1: 4.5:1, or 3:1 for large text).
 *   npm run test:contrast   (Playwright + Chromium). CONTRAST_PAGES / CONTRAST_THEMES to narrow.
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-contrast-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'c.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'contrast-'.padEnd(64, 'x'), NODE_ENV: 'test' });
const { chromium } = require('playwright');
const sharp = require('sharp');

const lum = ([r, g, b]) => { const f = (c) => { c /= 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }; return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b); };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

(async () => {
  const sample = await require('../../scripts/sample-data').run({ quiet: true });
  const db = require('../../src/db');
  const { createApp } = require('../../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tour = db.get().prepare('SELECT code FROM tournaments ORDER BY id LIMIT 1').get().code;
  const ref = db.get().prepare(`SELECT reference FROM bookings WHERE booking_status = 'approved' AND customer_id = (SELECT id FROM customers WHERE mobile = '01900000001') ORDER BY start_at LIMIT 1`).get().reference;
  const pages = (process.env.CONTRAST_PAGES || `/,/facilities.html,/facility.html?code=football,/availability.html,/book.html?activity=football,/shop.html,/tournaments.html,/tournament.html?code=${tour},/community.html,/about.html,/login.html,/track.html,account:/account/,account:/account/#/bookings,account:/account/#/profile,account:/booking.html?ref=${ref},admin:/admin/#/,admin:/admin/#/me,admin:/admin/#/bookings,admin:/admin/#/payments,admin:/admin/#/pos,admin:/admin/#/brand,admin:/admin/#/media,admin:/admin/#/security`).split(',');
  const themes = (process.env.CONTRAST_THEMES || 'dark,light').split(',');
  const browser = await chromium.launch();
  const fails = new Map();
  let checked = 0;
  for (const theme of themes) {
    for (const kind of ['public', 'account', 'admin']) {
      const list = pages.filter((p) => (kind === 'public' ? !p.includes(':') : p.startsWith(kind + ':')));
      if (!list.length) continue;
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce' });
      await ctx.addInitScript((th) => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', th); localStorage.setItem('nx7_admin_theme', th); }, theme);
      if (kind !== 'public') {
        await ctx.request.get(base + '/api/csrf');
        if (kind === 'admin') await ctx.request.get(base + require('../../src/adminGate').adminPath() + '/', { maxRedirects: 0 });
        const csrf = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
        await ctx.request.post(base + (kind === 'admin' ? '/api/admin/auth/login' : '/api/auth/login'), { data: kind === 'admin' ? { username: 'sample.owner', password: sample.password } : { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': csrf } });
      }
      for (const p of list) {
        const url = p.replace(/^(account|admin):/, '');
        const page = await ctx.newPage();
        await page.goto(base + url); await page.waitForLoadState('networkidle'); await page.waitForTimeout(700);
        await page.evaluate(() => { document.documentElement.style.scrollBehavior = 'auto'; window.scrollTo(0, 0); document.querySelectorAll('.reveal').forEach((e) => e.classList.add('in')); document.querySelectorAll('.hero .slide').forEach((e, i) => e.classList.toggle('on', i === 0)); });
        await page.waitForTimeout(200);
        const runs = await page.evaluate(() => {
          const out = [];
          const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT, { acceptNode: (n) => (n.textContent.trim().length > 1 ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT) });
          const sy = scrollY;
          for (let n = walker.nextNode(); n && out.length < 900; n = walker.nextNode()) {
            const el = n.parentElement; if (!el) continue;
            const cs = getComputedStyle(el);
            if (cs.visibility === 'hidden' || +cs.opacity === 0 || el.closest('[hidden], .sr-only, .skip, option, select, svg')) continue;
            if (cs.color.includes('rgba') && /,\s*0\)$/.test(cs.color)) continue;
            const range = document.createRange(); range.selectNodeContents(n);
            const r = range.getBoundingClientRect();
            if (r.width < 4 || r.height < 6 || r.bottom < 0 || r.top > document.documentElement.scrollHeight) continue;
            let o = 1; for (let e = el; e; e = e.parentElement) o *= +getComputedStyle(e).opacity;
            if (o < 0.5) continue; // decorative / disabled
            let fixed = false; for (let e = el; e; e = e.parentElement) { const pos = getComputedStyle(e).position; if (pos === 'fixed' || (pos === 'sticky' && !e.matches('.site-head, .side'))) { fixed = true; break; } }
            if (fixed) continue; // measured in place on pages where they are not overlaid (header/tab bar are sticky/fixed chrome with their own solid tint)
            if (el.closest('button[disabled], .btn[disabled], [aria-disabled="true"], .slot.past, .slot.booked, .day[disabled]')) continue; // WCAG exempts inactive controls
            out.push({ x: r.left, y: r.top + sy, w: r.width, h: r.height, color: cs.color, size: parseFloat(cs.fontSize), weight: +cs.fontWeight || 400, text: n.textContent.trim().slice(0, 40), sel: el.tagName.toLowerCase() + (el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 2).join('.') : '') });
          }
          // Fixed overlays (bottom bars, toasts) would be painted over the page in a full-page screenshot; hide them.
          for (const e of document.querySelectorAll('body *')) { const p = getComputedStyle(e).position; if (p === 'fixed' || (p === 'sticky' && !e.matches('.site-head, .side'))) e.style.setProperty('visibility', 'hidden', 'important'); }
          const st = document.createElement('style'); st.id = 'nx7-hide-text';
          st.textContent = '*, *::before, *::after { color: transparent !important; text-shadow: none !important; -webkit-text-fill-color: transparent !important; caret-color: transparent !important; } input::placeholder, textarea::placeholder { color: transparent !important; }';
          document.head.appendChild(st);
          return out;
        });
        await page.waitForTimeout(100);
        const png = await page.screenshot({ fullPage: true });
        const { data, info } = await sharp(png).raw().toBuffer({ resolveWithObject: true });
        for (const r of runs) {
          const x0 = Math.max(0, Math.floor(r.x)), y0 = Math.max(0, Math.floor(r.y)), x1 = Math.min(info.width - 1, Math.ceil(r.x + r.w)), y1 = Math.min(info.height - 1, Math.ceil(r.y + r.h));
          if (x1 <= x0 || y1 <= y0) continue;
          const px = [];
          const sx = Math.max(1, Math.floor((x1 - x0) / 12)), syy = Math.max(1, Math.floor((y1 - y0) / 4));
          for (let y = y0; y <= y1; y += syy) for (let x = x0; x <= x1; x += sx) { const i = (y * info.width + x) * info.channels; px.push([data[i], data[i + 1], data[i + 2]]); }
          const m = (k) => px.map((p) => p[k]).sort((a, b) => a - b)[Math.floor(px.length / 2)];
          const bg = [m(0), m(1), m(2)];
          const c = r.color.match(/[\d.]+/g).map(Number);
          const a = c[3] == null ? 1 : c[3];
          const fg = [0, 1, 2].map((k) => Math.round(c[k] * a + bg[k] * (1 - a)));
          const large = r.size >= 24 || (r.size >= 18.66 && r.weight >= 700);
          const need = large ? 3 : 4.5;
          const cr = ratio(fg, bg);
          checked++;
          if (cr < need) {
            const key = `${theme} · ${r.sel} · rgb(${fg}) on rgb(${bg})`;
            if (!fails.has(key)) fails.set(key, { theme, page: p, sel: r.sel, cr: cr.toFixed(2), need, text: r.text, fg, bg, at: [Math.round(r.x), Math.round(r.y)] });
          }
        }
        await page.close();
      }
      await ctx.close();
    }
  }
  await browser.close(); server.close(); db.close();
  const list = [...fails.values()].sort((a, b) => a.cr - b.cr);
  console.log(`Checked ${checked} text runs on ${pages.length} pages × ${themes.length} themes.`);
  if (list.length) {
    console.log(`${list.length} low-contrast combination(s):`);
    for (const f of list.slice(0, 80)) console.log(`  ${f.cr}:1 (needs ${f.need}) [${f.theme}] ${f.page}  ${f.sel}  "${f.text}"  text rgb(${f.fg}) on rgb(${f.bg}) at ${f.at}`);
    process.exit(1);
  }
  console.log('Every text colour meets WCAG AA contrast against what is actually behind it.');
})().catch((e) => { console.error(e); process.exit(1); });

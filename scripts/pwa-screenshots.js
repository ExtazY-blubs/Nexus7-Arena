#!/usr/bin/env node
'use strict';
/*
 * Generates the app-store style screenshots used by the install dialog (manifest "screenshots"):
 * public/brand/screenshots/{home,book,availability}-narrow.webp (390x844 @2x) and home-wide.webp (1440x900).
 * Rendered from the real pages in installed-app mode. Needs Playwright + Chromium.   node scripts/pwa-screenshots.js
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-shots-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 's.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'shots-'.padEnd(64, 'x'), NODE_ENV: 'test' });

(async () => {
  const { chromium } = require('playwright');
  const sharp = require('sharp');
  await require('./sample-data').run({ quiet: true });
  const db = require('../src/db');
  // Screenshots should not show the test-mode banner or "Sample" tags of the throw-away database.
  require('../src/settings').set('go_live', true);
  db.get().exec('UPDATE bookings SET is_sample = 0; UPDATE tournaments SET is_sample = 0; UPDATE products SET is_sample = 0; UPDATE player_requests SET is_sample = 0; UPDATE coupons SET is_sample = 0;');
  const { createApp } = require('../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const out = path.join(__dirname, '..', 'public', 'brand', 'screenshots');
  fs.mkdirSync(out, { recursive: true });
  const browser = await chromium.launch();
  const shoot = async (url, file, vp, scale) => {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: scale, serviceWorkers: 'block', reducedMotion: 'reduce', isMobile: vp.width < 500, hasTouch: vp.width < 500 });
    await ctx.addInitScript(() => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', 'dark'); document.documentElement.classList.add('app-mode'); });
    const p = await ctx.newPage();
    await p.goto(base + url); await p.waitForLoadState('networkidle'); await p.waitForTimeout(900);
    await p.evaluate(() => document.querySelectorAll('.reveal').forEach((e) => e.classList.add('in')));
    await p.waitForTimeout(200);
    const png = await p.screenshot();
    await sharp(png).webp({ quality: 82 }).toFile(path.join(out, file));
    await ctx.close();
    console.log('wrote', file);
  };
  await shoot('/', 'home-narrow.webp', { width: 390, height: 844 }, 2);
  await shoot('/book.html', 'book-narrow.webp', { width: 390, height: 844 }, 2);
  await shoot('/availability.html', 'availability-narrow.webp', { width: 390, height: 844 }, 2);
  await shoot('/', 'home-wide.webp', { width: 1440, height: 900 }, 1);
  await browser.close(); server.close(); db.close();
})().catch((e) => { console.error(e); process.exit(1); });

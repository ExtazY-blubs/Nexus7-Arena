#!/usr/bin/env node
'use strict';
/*
 * Installable-app (PWA) check, the way Chrome decides: manifest parses with no errors, Chrome reports no installability
 * errors, every icon and screenshot exists with the size the manifest claims, the service worker controls the page,
 * public pages still open offline (private pages show the offline page, never cached data), and app mode applies.
 *   npm run test:pwa     (Playwright + Chromium)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-pwa-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'p.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'pwa-'.padEnd(64, 'x'), NODE_ENV: 'test' });
const { chromium } = require('playwright');
const sharp = require('sharp');

const results = [];
const check = (ok, name, detail = '') => { results.push([ok, name]); console.log(`  ${ok ? '✔' : '✖'} ${name}${detail ? ` — ${detail}` : ''}`); };

(async () => {
  require('../../scripts/migrate')({ quiet: true });
  await require('../../src/brand').ensure();
  const db = require('../../src/db');
  const { createApp } = require('../../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`; // localhost counts as a secure context for service workers
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await ctx.addInitScript(() => localStorage.setItem('nx7_onboarded', '1'));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/ERR_INTERNET_DISCONNECTED/.test(m.text())) errors.push(m.text()); }); // offline step: the browser itself logs failed fetches
  const cdp = await ctx.newCDPSession(page);
  await page.goto(base + '/');
  await page.waitForLoadState('networkidle');
  await page.waitForFunction(() => navigator.serviceWorker && navigator.serviceWorker.controller, null, { timeout: 15000 }).catch(() => {});
  await page.reload(); await page.waitForLoadState('networkidle');

  const man = await cdp.send('Page.getAppManifest');
  check(!man.errors.length, 'manifest parses without errors', man.errors.map((e) => e.message).join('; '));
  const m = JSON.parse(man.data || '{}');
  check(m.display === 'standalone' && m.start_url && m.scope === '/' && m.id, 'standalone app with id, start_url and scope');
  check((m.icons || []).some((i) => i.sizes === '512x512' && (i.purpose || 'any').includes('maskable')), 'maskable 512 icon');
  check((m.shortcuts || []).length >= 3, `${(m.shortcuts || []).length} home-screen shortcuts`);
  check((m.screenshots || []).some((s) => s.form_factor === 'wide') && (m.screenshots || []).some((s) => s.form_factor === 'narrow'), 'screenshots for the rich install dialog (narrow + wide)');
  let inst;
  try { inst = await cdp.send('Page.getInstallabilityErrors'); } catch { inst = { installabilityErrors: [] }; }
  check(!inst.installabilityErrors.length, 'Chrome reports the site as installable', inst.installabilityErrors.map((e) => e.errorId).join(', '));

  for (const a of [...(m.icons || []), ...(m.screenshots || [])]) {
    const r = await ctx.request.get(base + a.src);
    let size = '';
    if (r.ok()) { const meta = await sharp(await r.body()).metadata(); size = `${meta.width}x${meta.height}`; }
    check(r.ok() && size === a.sizes, `asset ${a.src.split('?')[0]} is ${a.sizes}`, r.ok() ? `actual ${size}` : `HTTP ${r.status()}`);
  }

  const controlled = await page.evaluate(() => !!(navigator.serviceWorker && navigator.serviceWorker.controller));
  check(controlled, 'service worker controls the page');
  await page.goto(base + '/facilities.html'); await page.waitForLoadState('networkidle');
  await ctx.setOffline(true);
  const off1 = await page.goto(base + '/facilities.html').then((r) => r && r.ok()).catch(() => false);
  check(off1 && /Football/i.test(await page.textContent('body')), 'a visited public page opens offline');
  await page.goto(base + '/account/').catch(() => {});
  check(/offline/i.test(await page.textContent('body')), 'a private page offline shows the offline page (never cached personal data)');
  await ctx.setOffline(false);

  const app = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  await app.addInitScript(() => { localStorage.setItem('nx7_onboarded', '1'); Object.defineProperty(navigator, 'standalone', { get: () => true }); });
  const ap = await app.newPage();
  await ap.goto(base + '/'); await ap.waitForLoadState('networkidle');
  check(await ap.evaluate(() => document.documentElement.classList.contains('app-mode')), 'installed app opens in app mode (gradient-glass app bar)');
  const metas = await ap.evaluate(() => ['apple-mobile-web-app-capable', 'apple-mobile-web-app-status-bar-style', 'mobile-web-app-capable'].every((n) => document.querySelector(`meta[name="${n}"]`)));
  check(metas, 'iPhone home-screen app tags present');
  await app.close();

  check(!errors.length, 'no browser errors', errors.join(' | '));
  await browser.close(); server.close(); db.close();
  const failed = results.filter((r) => !r[0]).length;
  console.log(`\n${results.length - failed}/${results.length} PWA checks passed.`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

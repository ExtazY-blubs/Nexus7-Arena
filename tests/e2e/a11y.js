#!/usr/bin/env node
'use strict';
/*
 * Accessibility audit with axe-core (WCAG 2.1 A/AA rules) on public, customer and admin pages.
 * Colour contrast is checked separately and more accurately by contrast.js (real pixels), so it is skipped here.
 *   npm run test:a11y    (needs Playwright + Chromium, and axe-core: npm i -D axe-core, or AXE_PATH=/path/to/axe.min.js)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-a11y-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'a11y-'.padEnd(64, 'x'), NODE_ENV: 'test' });
const { chromium } = require('playwright');
let axePath = process.env.AXE_PATH;
if (!axePath) { try { axePath = require.resolve('axe-core/axe.min.js'); } catch { console.error('axe-core not found: npm i -D axe-core (or set AXE_PATH).'); process.exit(2); } }
const AXE = fs.readFileSync(axePath, 'utf8');

(async () => {
  const sample = await require('../../scripts/sample-data').run({ quiet: true });
  const db = require('../../src/db');
  const { createApp } = require('../../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const tour = db.get().prepare('SELECT code FROM tournaments ORDER BY id LIMIT 1').get().code;
  const ref = db.get().prepare(`SELECT reference FROM bookings WHERE booking_status = 'approved' AND customer_id = (SELECT id FROM customers WHERE mobile = '01900000001') ORDER BY start_at LIMIT 1`).get().reference;
  const pages = (process.env.A11Y_PAGES || `/,/facilities.html,/facility.html?code=football,/availability.html,/book.html?activity=football,/shop.html,/tournaments.html,/tournament.html?code=${tour},/community.html,/about.html,/login.html,/login.html#register,/login.html#guest,/track.html,/404-test,account:/account/,account:/account/#/bookings,account:/account/#/profile,account:/account/#/settings,account:/booking.html?ref=${ref},account:/voucher.html?ref=${ref},admin:/admin/login.html,admin:/admin/#/,admin:/admin/#/me,admin:/admin/#/bookings,admin:/admin/#/bookings/new,admin:/admin/#/payments,admin:/admin/#/pos,admin:/admin/#/settings,admin:/admin/#/brand,admin:/admin/#/media,admin:/admin/#/security`).split(',');
  const browser = await chromium.launch();
  const found = new Map();
  for (const kind of ['public', 'account', 'admin']) {
    const list = pages.filter((p) => (kind === 'public' ? !p.includes(':') : p.startsWith(kind + ':')));
    if (!list.length) continue;
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', reducedMotion: 'reduce', bypassCSP: true });
    await ctx.addInitScript(() => localStorage.setItem('nx7_onboarded', '1'));
    if (kind !== 'public') {
      await ctx.request.get(base + '/api/csrf');
      if (kind === 'admin') await ctx.request.get(base + require('../../src/adminGate').adminPath() + '/', { maxRedirects: 0 });
      const csrf = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
      await ctx.request.post(base + (kind === 'admin' ? '/api/admin/auth/login' : '/api/auth/login'), { data: kind === 'admin' ? { username: 'sample.owner', password: sample.password } : { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': csrf } });
    }
    for (const p of list) {
      const url = p.replace(/^(account|admin):/, '');
      const page = await ctx.newPage();
      await page.goto(base + url); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
      await page.addScriptTag({ content: AXE });
      const res = await page.evaluate(async () => (await window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'] }, rules: { 'color-contrast': { enabled: false } } })).violations
        .map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.slice(0, 3).map((n) => n.target.join(' ')), count: v.nodes.length })));
      for (const v of res) {
        const k = v.id;
        if (!found.has(k)) found.set(k, { ...v, pages: [] });
        found.get(k).pages.push(`${p} (${v.count})`);
      }
      await page.close();
    }
    await ctx.close();
  }
  await browser.close(); server.close(); db.close();
  const order = { critical: 0, serious: 1, moderate: 2, minor: 3 };
  const list = [...found.values()].sort((a, b) => order[a.impact] - order[b.impact]);
  const blocking = list.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  console.log(`axe-core on ${pages.length} pages: ${list.length} rule(s) with findings, ${blocking.length} critical/serious.`);
  for (const v of list) console.log(`  [${v.impact}] ${v.id}: ${v.help}\n      e.g. ${v.nodes.join(' | ')}\n      on ${v.pages.slice(0, 6).join(', ')}${v.pages.length > 6 ? ` … +${v.pages.length - 6}` : ''}`);
  process.exit(blocking.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

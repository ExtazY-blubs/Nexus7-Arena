#!/usr/bin/env node
'use strict';
/*
 * Smoothness audit: scrolls key pages on an emulated mid-range phone (4x CPU slowdown) and a desktop, and reports
 * dropped frames (frames slower than 1.5x the 60 Hz budget), long tasks and the worst frame. Also checks the reveal
 * animations leave nothing invisible ("animation gaps").   npm run test:perf    (Playwright + Chromium)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-perf-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'perf.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'perf-'.padEnd(64, 'x'), NODE_ENV: 'test' });
const { chromium } = require('playwright');
const THEME = process.env.PERF_THEME || 'dark';
const LIMIT_DROPPED = Number(process.env.PERF_MAX_DROPPED || 12); // % of frames

(async () => {
  await require('../../scripts/sample-data').run({ quiet: true });
  const db = require('../../src/db');
  const { createApp } = require('../../server');
  const server = createApp().listen(0, '127.0.0.1');
  await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch();
  const rows = [];
  let bad = 0;
  for (const [label, vp, cpu] of [['phone (4x slower CPU)', { width: 390, height: 844 }, 4], ['desktop', { width: 1440, height: 900 }, 1]]) {
    const ctx = await browser.newContext({ viewport: vp, deviceScaleFactor: vp.width < 500 ? 2 : 1, serviceWorkers: 'block' });
    await ctx.addInitScript((th) => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', th); }, THEME);
    for (const url of ['/', '/facilities.html', '/book.html?activity=football', '/shop.html', '/tournaments.html']) {
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await page.goto(base + url); await page.waitForLoadState('networkidle'); await page.waitForTimeout(500);
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: cpu });
      const r = await page.evaluate(async () => {
        const long = []; const po = new PerformanceObserver((l) => l.getEntries().forEach((e) => long.push(e.duration))); po.observe({ type: 'longtask', buffered: false });
        const deltas = []; let last = performance.now(); let run = true;
        const tick = (t) => { deltas.push(t - last); last = t; if (run) requestAnimationFrame(tick); };
        requestAnimationFrame(tick);
        const H = document.documentElement.scrollHeight - innerHeight;
        const t0 = performance.now(), dur = 3500;
        await new Promise((ok) => { const s = () => { const k = Math.min(1, (performance.now() - t0) / dur); scrollTo(0, H * (k < .5 ? k * 2 : 2 - k * 2)); k < 1 ? requestAnimationFrame(s) : ok(); }; requestAnimationFrame(s); });
        run = false; po.disconnect();
        await new Promise((ok) => setTimeout(ok, 300));
        // Animation gaps: walk the page a screen at a time; anything on screen that is still hidden by the reveal effect
        // (after its animation had time to start) is a gap a visitor would see as an empty area.
        const gaps = new Set();
        const H2 = document.documentElement.scrollHeight;
        for (let y = 0; y <= H2; y += Math.round(innerHeight * 0.8)) {
          scrollTo(0, y);
          await new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => setTimeout(ok, 120))));
          for (const e of document.querySelectorAll('.reveal:not(.in)')) {
            const r = e.getBoundingClientRect();
            if (e.offsetParent && r.top < innerHeight * 0.9 && r.bottom > 40) gaps.add(e);
          }
        }
        const hidden = gaps.size;
        const gapInfo = [...gaps].slice(0, 3).map((e) => `${e.className.replace(/\b(reveal|in)\b/g, '').trim()}${e.closest('section') && e.closest('section').id ? ' in #' + e.closest('section').id : ''}: "${e.textContent.trim().slice(0, 30)}"`);
        const d = deltas.slice(2);
        return { frames: d.length, dropped: d.filter((x) => x > 25).length, worst: Math.round(Math.max(...d)), long: long.length, longMax: Math.round(Math.max(0, ...long)), hidden, gapInfo };
      });
      const pct = Math.round((r.dropped / Math.max(1, r.frames)) * 100);
      const fail = pct > LIMIT_DROPPED || r.hidden > 0;
      if (fail) bad++;
      rows.push(`${fail ? '✖' : '✔'} ${label.padEnd(22)} ${url.padEnd(30)} frames ${String(r.frames).padStart(4)}  dropped ${String(pct).padStart(3)}%  worst ${String(r.worst).padStart(4)}ms  long tasks ${r.long} (max ${r.longMax}ms)  hidden-after-scroll ${r.hidden}${r.hidden ? '  ' + r.gapInfo.join(' | ') : ''}`);
      await page.close();
    }
    await ctx.close();
  }
  await browser.close(); server.close(); db.close();
  console.log(`Theme: ${THEME}\n` + rows.join('\n'));
  process.exit(bad ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

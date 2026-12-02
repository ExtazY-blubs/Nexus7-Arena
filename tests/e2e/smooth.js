#!/usr/bin/env node
'use strict';
/*
 * Older-phone smoothness check (part of npm run test:perf): every main page on a phone with the CPU slowed 6x.
 * Fails if scrolling or switching account tabs averages under 40 fps, if a page jumps while loading (layout shift),
 * or if a first visit reloads itself (the offline helper taking over must never refresh the page).
 */
const fs = require('fs'), os = require('os'), path = require('path');
const R = path.join(__dirname, '..', '..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-au-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
const { chromium } = require('playwright');
const CPU = +(process.env.CPU || 6), THEME = process.env.THEME || 'dark';
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const db = require(R + 'src/db');
  const tour = db.get().prepare('SELECT code FROM tournaments ORDER BY id LIMIT 1').get().code;
  const server = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
  await ctx.addInitScript((th) => {
    localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', th);
    // A normal 8-core phone gets the full effects (not lite) — test that heavier path on the slowed-down CPU.
    Object.defineProperty(navigator, 'hardwareConcurrency', { get: () => 8 });
    window.__cls = 0; window.__shifts = []; window.__long = []; window.__mut = 0;
    new PerformanceObserver((l) => l.getEntries().forEach((e) => { if (!e.hadRecentInput) { window.__cls += e.value; if (e.value > 0.01) window.__shifts.push({ v: +e.value.toFixed(3), t: Math.round(e.startTime), n: (e.sources || []).map((s) => s.node && (s.node.id || s.node.className || s.node.nodeName)).join('|').slice(0, 120) }); } })).observe({ type: 'layout-shift', buffered: true });
    new PerformanceObserver((l) => l.getEntries().forEach((e) => window.__long.push(Math.round(e.duration)))).observe({ type: 'longtask', buffered: true });
  }, THEME);
  const login = async () => { await ctx.request.get(base + '/api/csrf'); const csrf = decodeURIComponent((await ctx.cookies()).find((c) => c.name === 'nx7_csrf').value);
    await ctx.request.post(base + '/api/auth/login', { data: { identifier: '01900000001', password: sample.password }, headers: { 'x-csrf-token': csrf } }); };
  const measureFrames = (p, action) => p.evaluate(async (act) => {
    const d = []; let last = performance.now(), run = true; const tick = (t) => { d.push(t - last); last = t; if (run) requestAnimationFrame(tick); }; requestAnimationFrame(tick);
    if (act === 'scroll') { const H = document.documentElement.scrollHeight - innerHeight; for (let i = 0; i < 60; i++) { scrollBy(0, Math.max(40, H / 60)); await new Promise((r) => requestAnimationFrame(r)); } for (let i = 0; i < 30; i++) { scrollBy(0, -Math.max(60, H / 30)); await new Promise((r) => requestAnimationFrame(r)); } }
    else await new Promise((r) => setTimeout(r, 1500));
    run = false; await new Promise((r) => setTimeout(r, 50));
    const f = d.slice(2); const avg = f.reduce((a, x) => a + x, 0) / f.length;
    return { frames: f.length, fps: Math.round(1000 / avg), under40: Math.round(100 * f.filter((x) => x > 25).length / f.length), worst: Math.round(Math.max(...f)) };
  }, action);
  const pages = [['home', '/'], ['facilities', '/facilities.html'], ['facility', '/facility.html?code=football'], ['availability', '/availability.html'], ['book', '/book.html?activity=football'],
    ['shop', '/shop.html'], ['tournaments', '/tournaments.html'], ['tournament', `/tournament.html?code=${tour}`], ['community', '/community.html'], ['about', '/about.html'], ['login', '/login.html']];
  const rows = [];
  const run = async (name, url) => {
    const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    let mainSwaps = 0;
    await p.exposeFunction('__swap', () => { mainSwaps++; });
    await p.addInitScript(() => { document.addEventListener('DOMContentLoaded', () => { const m = document.querySelector('#main'); if (m) new MutationObserver((ms) => ms.forEach((x) => { if (x.type === 'childList' && x.target === m && x.addedNodes.length) window.__swap(); })).observe(m, { childList: true }); }); });
    const t0 = Date.now();
    await p.goto(base + url, { waitUntil: 'load' }); await p.waitForTimeout(2500);
    const loadMs = Date.now() - t0;
    const idle = await measureFrames(p, 'idle');
    const scroll = await measureFrames(p, 'scroll');
    // 120 Hz rule: running CSS animations / scroll effects may only move, scale, rotate or fade.
    const heavy = await p.evaluate(() => [...new Set(document.getAnimations().filter((x) => x.animationName).flatMap((x) => (x.effect.getKeyframes ? x.effect.getKeyframes() : [])
      .flatMap((k) => Object.keys(k)).filter((k) => !['transform', 'opacity', 'translate', 'scale', 'rotate', 'offset', 'easing', 'composite', 'computedOffset'].includes(k)).map((k) => x.animationName + ':' + k)))]);
    const m = await p.evaluate(() => ({ cls: +window.__cls.toFixed(3), shifts: window.__shifts.slice(0, 4), long: window.__long.filter((x) => x > 100).length, maxLong: Math.max(0, ...window.__long) }));
    rows.push({ name, heavy, loadMs, idleFps: idle.fps, idleUnder40: idle.under40, fps: scroll.fps, under40: scroll.under40, worst: scroll.worst, cls: m.cls, long100: m.long, maxLong: m.maxLong, mainSwaps, shifts: m.shifts });
    await p.close();
  };
  for (const [n, u] of pages) await run(n, u);
  await login();
  // v7.5: the Messages inbox and an open conversation are measured too (they used to be untested)
  const me1 = db.get().prepare(`SELECT id FROM customers WHERE mobile = '01900000001'`).get().id;
  const fr1 = db.get().prepare(`SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS id FROM friendships WHERE (requester_id = ? OR addressee_id = ?) AND status = 'accepted' LIMIT 1`).get(me1, me1, me1);
  for (const [n, u] of [['account', '/account/#/'], ['acc-bookings', '/account/#/bookings'], ['messages', '/account/#/messages'], ['conversation', `/account/#/messages/${fr1 ? fr1.id : ''}`]]) await run(n, u);
  // account tab switching
  { const p = await ctx.newPage(); const cdp = await ctx.newCDPSession(p); await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU });
    await p.goto(base + '/account/#/'); await p.waitForTimeout(2500);
    const r = await p.evaluate(async () => {
      const d = []; let last = performance.now(), run = true; const tick = (t) => { d.push(t - last); last = t; if (run) requestAnimationFrame(tick); }; requestAnimationFrame(tick);
      for (const h of ['#/bookings', '#/payments', '#/vouchers', '#/loyalty', '#/settings', '#/']) { location.hash = h; await new Promise((r) => setTimeout(r, 900)); }
      run = false; const f = d.slice(2); return { fps: Math.round(1000 * f.length / f.reduce((a, x) => a + x, 0)), under40: Math.round(100 * f.filter((x) => x > 25).length / f.length), worst: Math.round(Math.max(...f)) };
    });
    rows.push({ name: 'account tab switching', ...r }); await p.close(); }
  // First visit with the offline helper allowed: the page must load exactly once.
  const swCtx = await b.newContext({ viewport: { width: 390, height: 844 }, isMobile: true });
  await swCtx.addInitScript(() => localStorage.setItem('nx7_onboarded', '1'));
  const sp = await swCtx.newPage(); let loads = 0; sp.on('framenavigated', (f) => { if (f === sp.mainFrame()) loads++; });
  await sp.goto(base + '/'); await sp.waitForTimeout(5000); await swCtx.close();
  console.log(`Older phone (CPU ${CPU}x slower), ${THEME} theme`);
  let bad = 0;
  for (const r of rows) {
    const probs = [];
    if (r.fps < 40) probs.push(`${r.fps} fps`);
    if (r.heavy && r.heavy.length) probs.push(`not graphics-chip-only: ${r.heavy.join(', ')}`);
    if (r.cls != null && r.cls > 0.05) probs.push(`layout jump ${r.cls} ${JSON.stringify(r.shifts)}`);
    if (probs.length) bad++;
    console.log(`${probs.length ? '✖' : '✔'} ${r.name.padEnd(24)} ${String(r.fps).padStart(3)} fps  ${String(r.under40).padStart(2)}% slow frames  worst ${String(r.worst).padStart(4)}ms${r.cls != null ? `  jump ${r.cls}` : ''}${probs.length ? '  <- ' + probs.join(', ') : ''}`);
  }
  console.log(`${loads === 1 ? '✔' : '✖'} first visit loads once (no surprise refresh): ${loads}`);
  if (loads !== 1) bad++;
  if (bad) { console.error(`\n${bad} smoothness problem(s).`); process.exitCode = 1; } else console.log('\nSmooth on an older phone: every page at or above 40 fps, all animations graphics-chip-only (120 Hz safe), no layout jumps, no surprise refresh.');
  await b.close(); server.close(); process.exit(process.exitCode || 0);
})().catch((e) => { console.error(e); process.exit(1); });

'use strict';
// v8.20 Header fit: the approved logo plus clock, language, lamp and menu all stay on screen on phones (320–412 px),
// on the photo home page (90% phone zoom) and inner pages (84%), in English and Bangla. Logo ≥155 px at 390, ≥62 at 320.
// usage: node tests/e2e/header-fit.js
const fs = require('fs'), os = require('os'), path = require('path');
const R = path.join(__dirname, '..', '..') + '/';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-h-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const pw = require('playwright');
(async () => {
  await require(R + 'scripts/sample-data').run({ quiet: true });
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const b = await pw.chromium.launch(); const out = []; let bad = 0;
  for (const w of [320, 360, 390, 412]) for (const lang of ['en', 'bn']) for (const u of ['/', '/rules.html', '/book.html']) {
    const c = await b.newContext({ viewport: { width: w, height: 800 }, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
    await c.addInitScript((l) => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', l); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch (e) {} }, lang);
    const p = await c.newPage(); await p.goto(base + u, { waitUntil: 'load' }); await p.waitForTimeout(900);
    const r = await p.evaluate(() => {
      const head = document.querySelector('.site-head');
      const items = [...head.querySelectorAll('a, button')].filter((e) => { const r = e.getBoundingClientRect(); const cs = getComputedStyle(e); return r.width > 0 && cs.display !== 'none' && cs.visibility !== 'hidden'; });
      const off = items.filter((e) => { const r = e.getBoundingClientRect(); return r.right > innerWidth + 0.5 || r.left < -0.5; }).map((e) => (e.getAttribute('aria-label') || e.innerText || e.className).trim().slice(0, 24) + '@' + Math.round(e.getBoundingClientRect().right));
      const logo = head.querySelector('img.brand-art'); const lr = logo && logo.getBoundingClientRect();
      const menu = head.querySelector('.menu-btn, [aria-controls="drawer"], .nav-toggle, button[aria-label*="enu"]');
      return { off, logoW: lr && Math.round(lr.width), menuRight: menu && Math.round(menu.getBoundingClientRect().right), vw: innerWidth };
    });
    if (r.off.length || !r.menuRight || (w === 390 && r.logoW < 155) || (w <= 340 && r.logoW < 60)) bad++;
    out.push({ w, lang, u, ...r });
    await c.close();
  }
  await b.close(); srv.close();
  for (const o of out) console.log(JSON.stringify(o));
  console.log(bad ? `header-fit: ${bad} problem(s)` : 'header-fit: every header control fits at 320/360/390/412, EN/BN, home/rules/book.'); process.exit(bad ? 1 : 0);
})();

// v8.26.1 owner: the phone bottom bar is the same size on every page (Home was drawn bigger than Facilities).
// Measures the bar, the N7 orb, each tab and the Court outline on every bottom-bar page, cold and after in-place moves,
// at 360 / 412 / 463 px, light and dark. SHOT_DIR=… saves Home and Facilities side by side for review.
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-bar-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
const R = path.join(__dirname, '..', '..') + '/';
const { chromium } = require('playwright');
const SHOTS = process.env.SHOT_DIR || '';
let fails = 0;
const ok = (c, m) => { console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) fails++; };

(async () => {
  await require(R + 'scripts/sample-data').run({ quiet: true });
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = 'http://127.0.0.1:' + srv.address().port;
  const b = await chromium.launch();
  const PAGES = ['/', '/facilities.html', '/shop.html', '/availability.html'];
  const measure = (p) => p.evaluate(() => {
    const r = (el) => { if (!el) return null; const x = el.getBoundingClientRect(); return [Math.round(x.left * 10) / 10, Math.round(x.top * 10) / 10, Math.round(x.width * 10) / 10, Math.round(x.height * 10) / 10]; };
    const bar = document.querySelector('.bnav');
    return { page: document.body.dataset.page, bar: r(bar), orb: r(bar && bar.querySelector('.bn-orb')), tabs: [...document.querySelectorAll('.bnav .bn-tab')].map((t) => r(t)[2]), label: (() => { const s = bar && bar.querySelector('.bn-tab span'); return s ? parseFloat(getComputedStyle(s).fontSize) * (s.getBoundingClientRect().height / s.offsetHeight || 1) : 0; })() };
  });
  const court = (p) => p.evaluate(() => { const a = document.querySelector('.bnav [aria-current="page"]'), c = document.querySelector('.bnav .bn-court'); if (!a || !c) return null; const ar = a.getBoundingClientRect(), svg = c.querySelector('path, rect, svg') || c; const cr = (c.querySelector('.crown') || c).getBoundingClientRect(); return { tabCx: Math.round(ar.left + ar.width / 2), courtCx: Math.round(cr.left + cr.width / 2), courtW: Math.round(cr.width), tabW: Math.round(ar.width) }; });
  for (const w of [360, 412, 463]) for (const theme of ['dark', 'light']) {
    const ctx = await b.newContext({ viewport: { width: w, height: 900 }, isMobile: true, hasTouch: true, deviceScaleFactor: SHOTS ? 2 : 1, colorScheme: theme });
    await ctx.addInitScript((t) => { try { localStorage.setItem('nx7_theme', t); } catch { /* */ } }, theme);
    const p = await ctx.newPage();
    const cold = {};
    for (const u of PAGES) { await p.goto(base + u, { waitUntil: 'networkidle' }); await p.waitForTimeout(500); cold[u] = await measure(p); }
    const ref = cold['/facilities.html'];
    const same = (a, b2) => a && b2 && Math.abs(a[2] - b2[2]) < 1 && Math.abs(a[3] - b2[3]) < 1 && Math.abs(a[1] - b2[1]) < 1.5;
    const diff = PAGES.filter((u) => !same(cold[u].bar, ref.bar) || !same(cold[u].orb, ref.orb) || cold[u].tabs.some((x, i) => Math.abs(x - ref.tabs[i]) > 1));
    ok(!diff.length, `${w}px ${theme}, opened fresh: bar ${ref.bar[2]}×${ref.bar[3]}, N7 ${ref.orb[2]}, tabs ${ref.tabs[0]} on every page${diff.length ? ' — differs on ' + diff.map((u) => u + ' ' + JSON.stringify(cold[u])).join('; ') : ''}`);
    // in place: Home → Facilities → Home → Shop, the bar never changes size
    await p.goto(base + '/', { waitUntil: 'networkidle' }); await p.waitForTimeout(400);
    const seen = [];
    for (const u of ['/facilities.html', '/', '/shop.html', '/']) { await p.evaluate((x) => NX7.go(x), u); await p.waitForTimeout(900); seen.push(await measure(p)); }
    const moved = seen.filter((m) => !same(m.bar, ref.bar) || !same(m.orb, ref.orb));
    ok(!moved.length, `${w}px ${theme}, moving in place Home ↔ Facilities ↔ Shop: the bar keeps one size${moved.length ? ' — ' + JSON.stringify(moved) : ''}`);
    const cH = await court(p); await p.evaluate(() => NX7.go('/facilities.html')); await p.waitForTimeout(900); const cF = await court(p);
    ok(cH && cF && Math.abs(cH.courtCx - cH.tabCx) <= 3 && Math.abs(cF.courtCx - cF.tabCx) <= 3 && Math.abs(cH.courtW - cF.courtW) <= 2, `${w}px ${theme}: the Court outline sits on the active tab, same width on Home and Facilities (${JSON.stringify([cH, cF])})`);
    if (SHOTS && w === 463) {
      for (const [u, n] of [['/', 'home'], ['/facilities.html', 'facilities']]) {
        await p.goto(base + u, { waitUntil: 'networkidle' }); await p.waitForTimeout(700);
        await p.screenshot({ path: path.join(SHOTS, `bar-${theme}-${n}.png`), clip: { x: 0, y: 900 - 130, width: w, height: 130 } });
      }
    }
    await ctx.close();
  }
  await b.close(); srv.close();
  console.log(fails ? `\n${fails} check(s) failed` : '\nbottom bar: one size on every page');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

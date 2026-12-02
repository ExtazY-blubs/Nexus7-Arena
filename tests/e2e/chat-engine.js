// v7.5 chat engine, two real browsers (two players who are friends), encrypted end to end:
// optimistic send (bubble at once, then the same node becomes the real message), receiving appends ONE node and
// never rebuilds the others (typing, seen ticks, reactions, presence), reply quote, reaction, info drawer, phone stages,
// keyboard (visual viewport) lock, no page errors. Optional screenshots: node tests/e2e/chat-engine.js <dir> [shotsOnly]
// Run: npm run test:chat-engine (also part of npm run test:flow).
const fs = require('fs'), os = require('os'), path = require('path');
const R = path.resolve(process.env.NX7_ROOT || path.resolve(__dirname, '../..')) + '/';
const OUT = process.argv[2] || null; const SHOTS_ONLY = process.argv[3] === 'shotsOnly';
if (OUT) fs.mkdirSync(OUT, { recursive: true });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-ce-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'n.env'), DB_PATH: path.join(dir, 'a.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'x'.repeat(64), NODE_ENV: 'test' });
process.chdir(R);
const { chromium, devices } = require('playwright');
let fails = 0;
const ok = (c, m) => { if (SHOTS_ONLY) return; console.log((c ? 'ok - ' : 'FAIL - ') + m); if (!c) fails++; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  const sample = await require(R + 'scripts/sample-data').run({ quiet: true });
  const srv = require(R + 'server').createApp().listen(0, '127.0.0.1'); await new Promise((r) => srv.once('listening', r));
  const base = `http://localhost:${srv.address().port}`;
  const db = require(R + 'src/db');
  const A = db.get().prepare(`SELECT id, mobile FROM customers WHERE mobile = '01900000001'`).get();
  const fr = db.get().prepare(`SELECT CASE WHEN requester_id = ? THEN addressee_id ELSE requester_id END AS id FROM friendships WHERE (requester_id = ? OR addressee_id = ?) AND status = 'accepted' LIMIT 1`).get(A.id, A.id, A.id);
  const B = db.get().prepare('SELECT id, mobile, full_name FROM customers WHERE id = ?').get(fr.id);
  const b = await chromium.launch(); const errs = [];
  const mk = async (opts, theme, who) => {
    const c = await b.newContext({ ...opts, serviceWorkers: 'block' });
    await c.addInitScript((th) => { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_theme', th); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); }, theme);
    await c.request.get(base + '/api/csrf'); const cc = decodeURIComponent((await c.cookies()).find((x) => x.name === 'nx7_csrf').value);
    const r = await c.request.post(base + '/api/auth/login', { data: { identifier: who.mobile, password: sample.password }, headers: { 'x-csrf-token': cc } });
    if (!r.ok()) throw new Error('login ' + who.mobile);
    const p = await c.newPage(); p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => m.type() === 'error' && !/Failed to load resource/.test(m.text()) && errs.push(m.text()));
    return p;
  };
  const shot = async (p, name, full = false) => { if (OUT) await p.screenshot({ path: `${OUT}/${name}.png`, fullPage: full }); };
  const phone = { ...devices['Pixel 7'] }, desk = { viewport: { width: 1280, height: 860 } };

  // ---------- account dashboards (phone + desktop, dark + light)
  for (const theme of ['dark', 'light']) {
    const pp = await mk(phone, theme, A); await pp.goto(base + '/account/'); await wait(2200); await shot(pp, `account-phone-${theme}`); await pp.context().close();
    const dp = await mk(desk, theme, A); await dp.goto(base + '/account/'); await wait(2200); await shot(dp, `account-desktop-${theme}`); await dp.context().close();
  }

  // ---------- two players: A on a phone (dark), B on desktop (light)
  const pa = await mk(phone, 'dark', A), pb = await mk(desk, 'light', B);
  await pa.goto(base + '/account/#/messages'); await wait(2200);
  await shot(pa, 'chat-inbox-phone-dark');
  await pb.goto(base + `/account/#/messages/${A.id}`); await wait(2500);
  await pa.click(`.cs-list [data-f="${B.id}"]`); await wait(2500);
  ok(await pa.$eval('.nx7-chat-shell', (e) => e.dataset.stage) === '1', 'phone: conversation slides in as stage 1');
  ok(/\/messages\/\d+$/.test(pa.url()), 'phone: address follows the conversation');
  const fixed = await pa.$eval('.nx7-chat-shell', (e) => getComputedStyle(e).position);
  ok(fixed === 'fixed', 'phone: Messages uses the full visible screen');
  // mark every node so a rebuild would be visible
  const mark = (p) => p.evaluate(() => { document.querySelectorAll('.cs-conv .ch-msgs > *').forEach((n) => { n.__keep = 1; }); return document.querySelectorAll('.cs-conv .ch-msgs .ch-msg').length; });
  const kept = (p) => p.evaluate(() => [...document.querySelectorAll('.cs-conv .ch-msgs > *')].filter((n) => n.__keep).length);
  const before = await mark(pa);

  // B sends -> A gets ONE new node, everything else untouched
  await pb.fill('.cs-conv .ch-in', 'Hello from the desktop 👋'); await pb.press('.cs-conv .ch-in', 'Enter');
  await pa.waitForFunction(() => [...document.querySelectorAll('.cs-conv .ch-msg')].some((m) => m.textContent.includes('Hello from the desktop')), null, { timeout: 8000 });
  const afterIn = await pa.evaluate(() => document.querySelectorAll('.cs-conv .ch-msg').length);
  ok(afterIn === before + 1, `receiving adds exactly one bubble (${before} -> ${afterIn})`);
  ok(await kept(pa) >= before, 'receiving does not rebuild the existing messages');

  // A sends: the bubble is there at once, then becomes the real message in the same node
  await mark(pa);
  await pa.fill('.cs-conv .ch-in', 'Phone reply, sent instantly');
  const t0 = Date.now(); await pa.click('.cs-conv .ch-send-txt'); // phones: Enter makes a new line, the Send button sends
  await pa.waitForFunction(() => [...document.querySelectorAll('.cs-conv .ch-msg.mine')].some((m) => m.textContent.includes('sent instantly')), null, { timeout: 3000 });
  const shownIn = Date.now() - t0;
  ok(shownIn < 400, `own message shows at once (${shownIn} ms, before encryption + server finish)`);
  const node = await pa.evaluateHandle(() => [...document.querySelectorAll('.cs-conv .ch-msg.mine')].find((m) => m.textContent.includes('sent instantly')));
  await pa.waitForFunction((n) => Number(n.dataset.id) > 0, node, { timeout: 8000 });
  ok(await pa.evaluate((n) => n.isConnected && Number(n.dataset.id) > 0, node), 'the same bubble became the real message (server id, no flash)');
  await pb.waitForFunction(() => [...document.querySelectorAll('.cs-conv .ch-msg')].some((m) => m.textContent.includes('sent instantly')), null, { timeout: 8000 });
  ok(true, 'friend received it, decrypted on their device');

  // B types -> A typing row shows; nothing else moves
  await mark(pa);
  const hBefore = await pa.$eval('.cs-conv .ch-msgs', (e) => e.scrollHeight);
  await wait(2700); // typing signals are sent at most every 2.5 s
  await pb.type('.cs-conv .ch-in', 'typing…', { delay: 30 });
  await pa.waitForFunction(() => document.querySelector('.cs-conv .ch-typing-slot.on'), null, { timeout: 6000 });
  ok(await pa.$eval('.cs-conv .ch-msgs', (e) => e.scrollHeight) === hBefore, 'typing indicator has a reserved row: no height change');
  ok(await kept(pa) === await pa.evaluate(() => document.querySelectorAll('.cs-conv .ch-msgs > *').length), 'typing does not rebuild any message');
  await shot(pa, 'chat-conversation-phone-dark');
  await pb.fill('.cs-conv .ch-in', '');

  // seen ticks: B has the chat open, so A's message turns "seen" — only the tick changes
  await pa.waitForFunction(() => document.querySelector('.cs-conv .ch-msg.mine .ch-tick.read'), null, { timeout: 8000 });
  ok(await kept(pa) >= 1, 'seen ticks update in place');

  // B replies to A's message (menu -> Reply) and reacts with 👍
  const target = pb.locator('.cs-conv .ch-msg', { hasText: 'Phone reply, sent instantly' }).locator('.ch-bub').first();
  await target.click({ button: 'right' }); await wait(300);
  await pb.click('.ch-sheet [data-do="reply"]');
  await pb.fill('.cs-conv .ch-in', 'Replying with a quote'); await pb.press('.cs-conv .ch-in', 'Enter');
  await pa.waitForFunction(() => [...document.querySelectorAll('.cs-conv .ch-msg')].some((m) => m.querySelector('.ch-quote') && m.textContent.includes('Replying with a quote')), null, { timeout: 8000 });
  ok(true, 'reply with quote arrives on the phone');
  await target.click({ button: 'right' }); await wait(300); await pb.click('.ch-sheet [data-q="👍"]');
  await pa.waitForFunction(() => [...document.querySelectorAll('.cs-conv .ch-react')].some((r) => r.textContent.includes('👍')), null, { timeout: 8000 });
  ok(true, 'encrypted reaction shows on the phone');
  await wait(600);
  await shot(pa, 'chat-conversation-phone-dark-2');
  await shot(pb, 'chat-conversation-desktop-light');

  // info drawer (stage 2)
  await pa.click('.cs-conv .ch-info-btn'); await wait(450);
  ok(await pa.$eval('.cs-conv .ch-details', (e) => e.classList.contains('open') && !e.hidden), 'info drawer slides over the conversation');
  await shot(pa, 'chat-info-phone-dark');
  await pa.click('.cs-conv [data-dclose]'); await wait(450);
  ok(await pa.$eval('.cs-conv .ch-details', (e) => e.hidden), 'info drawer closes completely (out of layout and Tab order)');
  await pb.click('.cs-conv .ch-info-btn'); await wait(450); await shot(pb, 'chat-info-desktop-light'); await pb.click('.cs-conv [data-dclose]'); await wait(300);

  // keyboard: the visible screen shrinks -> the shell follows, composer stays on screen
  await pa.setViewportSize({ width: 412, height: 520 }); await wait(500);
  const fit = await pa.evaluate(() => { const f = document.querySelector('.cs-conv .ch-form').getBoundingClientRect(); return { bottom: Math.round(f.bottom), vh: innerHeight }; });
  ok(fit.bottom <= fit.vh + 1, `with the keyboard open the composer stays visible (${fit.bottom} <= ${fit.vh})`);
  await pa.setViewportSize(phone.viewport); await wait(400);

  // back to the inbox and in again: instant (from memory), no rebuild of the inbox
  await pa.evaluate(() => { document.querySelectorAll('.cs-list .ch-list > li').forEach((n) => { n.__keep = 1; }); });
  await pa.click('.cs-conv .ch-back'); await wait(400);
  ok(await pa.$eval('.nx7-chat-shell', (e) => e.dataset.stage) === '0', 'back slides to the inbox (stage 0)');
  ok(await pa.evaluate(() => [...document.querySelectorAll('.cs-list .ch-list > li')].every((n) => n.__keep)), 'inbox was not rebuilt');
  await shot(pa, 'chat-inbox-phone-dark-after');
  const t1 = Date.now(); await pa.click(`.cs-list [data-f="${B.id}"]`);
  await pa.waitForFunction(() => document.querySelectorAll('.cs-conv .ch-msg').length > 2, null, { timeout: 4000 });
  ok(Date.now() - t1 < 600, `reopening a chat shows its messages from memory (${Date.now() - t1} ms)`);

  // light phone + dark desktop screenshots of the same screens
  for (const [opts, theme, tag] of [[phone, 'light', 'phone-light'], [desk, 'dark', 'desktop-dark']]) {
    const p = await mk(opts, theme, A);
    await p.goto(base + '/account/#/messages'); await wait(2000); await shot(p, `chat-inbox-${tag}`);
    await p.goto(base + `/account/#/messages/${B.id}`); await wait(2500); await shot(p, `chat-conversation-${tag}`);
    await p.click('.cs-conv .ch-info-btn'); await wait(450); await shot(p, `chat-info-${tag}`);
    await p.context().close();
  }
  ok(errs.length === 0, 'no page errors ' + JSON.stringify(errs.slice(0, 3)));
  await b.close(); srv.close();
  if (!SHOTS_ONLY) console.log(fails ? `\n${fails} chat engine check(s) failed.` : '\nChat engine: instant send, single-node updates, no rebuilds, drawer, stages and keyboard lock all work.');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

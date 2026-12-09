#!/usr/bin/env node
'use strict';
/*
 * v8.20 mobile guest journey (Chromium phone emulation, SAMPLE data, local server — never the live site):
 *   availability slot link → booking with that exact slot → ONE primary action per state → login links keep the
 *   selection (and Back after a cancelled login) → guest details (Bangla name, +880 number) with an inline error that
 *   keeps the values → one-time code (test mode) → "Hold slot for 15 minutes" tapped twice = ONE hold → booking page
 *   with ID, status and next action → Track lists it → a slot taken by someone else keeps details and offers nearby times.
 *   npm run test:guest   (ENGINE=webkit when that browser is installed)
 */
const fs = require('fs');
const os = require('os');
const path = require('path');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nx7-guest-'));
Object.assign(process.env, { NX7_ENV_FILE: path.join(dir, 'none.env'), DB_PATH: path.join(dir, 'g.db'), BACKUP_DIR: path.join(dir, 'b'), SESSION_SECRET: 'guest-journey-'.padEnd(64, 'x'), NODE_ENV: 'test' });

let pw;
try { pw = require('playwright'); } catch { console.error('Playwright is not installed.'); process.exit(2); }
const ENGINE = process.env.ENGINE || 'chromium';
const results = [];
const step = async (name, fn) => {
  try { await fn(); results.push(['PASS', name]); console.log(`  ✔ ${name}`); }
  catch (e) { results.push(['FAIL', name, e.message]); console.log(`  ✖ ${name}\n      ${e.message.split('\n')[0]}`); throw e; }
};
const expect = (c, m) => { if (!c) throw new Error(m); };

(async () => {
  await require('../../scripts/sample-data').run({ quiet: true });
  const db = require('../../src/db'); const time = require('../../src/time');
  const server = require('../../server').createApp().listen(0, '127.0.0.1'); await new Promise((ok) => server.once('listening', ok));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await pw[ENGINE].launch();
  const errors = [];
  const D = time.addDays(time.businessDate(), 2); // a day with no sample bookings at 7–8 PM
  const device = pw.devices[ENGINE === 'webkit' ? 'iPhone 13' : 'Pixel 7'];
  const ctxFor = async () => {
    const c = await browser.newContext({ ...device, serviceWorkers: 'block' });
    await c.addInitScript(() => { try { localStorage.setItem('nx7_onboarded', '1'); localStorage.setItem('nx7_lang', 'en'); localStorage.setItem('nx7_install_later', String(Date.now() + 9e12)); } catch (e) { /* */ } });
    const p = await c.newPage(); p.on('pageerror', (e) => errors.push(e.message)); return p;
  };
  const primaries = (p) => p.evaluate(() => [...document.querySelectorAll('#main .btn-primary, #bookbar.on .btn-primary')].filter((x) => x.offsetParent && !x.closest('[hidden]')).map((x) => x.innerText.trim()));
  const countHolds = (mobile) => db.get().prepare(`SELECT COUNT(*) n FROM bookings WHERE guest_mobile = ? AND booking_status IN ('pending','on_hold')`).get(mobile).n;
  let g, ref;
  try {
    g = await ctxFor();
    await step('Availability free-slot link opens booking with that exact slot and the full price split', async () => {
      await g.goto(`${base}/availability.html?activity=football&date=${D}`); await g.waitForLoadState('networkidle');
      const link = g.locator(`a.slot[href*="activity=football"][href*="minute=1140"]`).first();
      expect(await link.count(), 'no free 7 PM football link on the availability board');
      await Promise.all([g.waitForURL(/book\.html/), link.click()]);
      await g.waitForFunction(() => /1,800/.test(document.querySelector('#sumBody')?.innerText || ''), null, { timeout: 8000 });
      const sum = await g.textContent('#sumBody'), bar = await g.textContent('#bookbar');
      expect(/৳1,800/.test(sum) && /৳500/.test(sum) && /৳1,300/.test(sum), 'summary split: ' + sum);
      expect(/7:00 PM – 8:00 PM · ৳1,800 total/.test(bar) && /৳500 advance · ৳1,300 at venue/.test(bar), 'book bar: ' + bar);
    });
    await step('One primary action before identity: "Continue as guest"; every login link keeps the same selection', async () => {
      const p = await primaries(g); expect(p.length === 1 && p[0] === 'Continue as guest', 'primary buttons: ' + JSON.stringify(p));
      const hrefs = await g.$$eval('[data-login]', (as) => as.map((a) => a.getAttribute('href')));
      expect(hrefs.length >= 1 && hrefs.every((x) => x === hrefs[0]) && /minute%3D1140/.test(hrefs[0]) && /activity%3Dfootball/.test(hrefs[0]), 'login links: ' + hrefs);
      await Promise.all([g.waitForURL(/login\.html/), g.click('[data-login]')]);
      await g.goBack(); await g.waitForFunction(() => /1,800/.test(document.querySelector('#sumBody')?.innerText || ''), null, { timeout: 8000 });
    });
    await step('Guest form: permanent labels, tel keypad, Bangla name; an error keeps the values and focuses the field', async () => {
      await g.click('#guestBtn'); await g.waitForSelector('#gForm #gn');
      const p = await primaries(g); expect(p.length === 1 && /Send code|Review booking/.test(p[0]), 'primary in guest mode: ' + JSON.stringify(p));
      const a = await g.$eval('#gm', (i) => [i.type, i.inputMode, i.autocomplete, !!document.querySelector('label[for="gm"]')]);
      expect(a.join() === 'tel,tel,tel,true', 'mobile field attrs ' + a);
      await g.fill('#gn', 'রহিম উদ্দিন'); await g.fill('#gm', '0171'); // too short
      if (await g.locator('#ge').count()) await g.fill('#ge', 'guest.sample@gmail.com');
      if (await g.locator('#hcAns').count()) { const q = await g.textContent('label[for="hcAns"]'); const m = q.match(/(\d+)\s*\+\s*(\d+)/); await g.fill('#hcAns', String(+m[1] + +m[2])); }
      await g.click('#gForm button[type="submit"]'); await g.waitForSelector('#gForm .form-err:not([hidden])');
      expect((await g.inputValue('#gn')) === 'রহিম উদ্দিন', 'name kept after an error');
      expect(await g.evaluate(() => document.activeElement && document.activeElement.id === 'gm'), 'focus on the invalid mobile field');
    });
    await step('Valid +880 number → one-time code (test mode) → verified; hold button is now the one primary', async () => {
      await g.fill('#gm', '+880 1712-345670');
      if (await g.locator('#hcAns').count()) { const q = await g.textContent('label[for="hcAns"]'); const m = q.match(/(\d+)\s*\+\s*(\d+)/); await g.fill('#hcAns', String(+m[1] + +m[2])); }
      await g.click('#gForm button[type="submit"]');
      await g.waitForSelector('.testcode b', { timeout: 8000 }).catch(async (e) => { throw new Error('no code screen: ' + (await g.textContent('#guestBox')).replace(/\s+/g, ' ').slice(-260)); });
      const code = (await g.textContent('.testcode b')).trim(); const ins = g.locator('#otp input'); for (let i = 0; i < 6; i++) await ins.nth(i).fill(code[i]);
      await g.waitForSelector('#gname', { timeout: 8000 }); await g.fill('#gname', 'রহিম উদ্দিন');
      const p = await primaries(g); expect(p.every((x) => /Hold slot/.test(x)) && p.length >= 1, 'primary after verify: ' + JSON.stringify(p));
    });
    await step('Two quick taps on "Hold slot" create exactly ONE hold; booking page shows ID, status, split and next action', async () => {
      await Promise.all([g.waitForURL(/booking\.html\?ref=/, { timeout: 10000 }), g.click('#confirm', { clickCount: 2, delay: 30 })]);
      ref = new URL(g.url()).searchParams.get('ref');
      expect(countHolds('01712345670') === 1, 'holds in DB: ' + countHolds('01712345670'));
      await g.waitForSelector('.next-card');
      const t = await g.textContent('.next-card');
      expect(/Slot held — not confirmed yet/.test(t) && t.includes(ref) && /Pay ৳500 advance/.test(t) && /Track/.test(t), 'next card: ' + t);
    });
    await step('Track lists the guest booking', async () => {
      await g.goto(`${base}/track.html`); await g.waitForLoadState('networkidle');
      expect((await g.textContent('#main')).includes(ref), 'booking not on Track');
    });
    await step('Slot taken by someone else: details kept, nearby times offered, re-priced on pick', async () => {
      await g.goto(`${base}/book.html?activity=football&date=${D}&minute=1200`); await g.waitForFunction(() => /Hold slot/.test(document.querySelector('#confirm')?.innerText || ''), null, { timeout: 8000 });
      await g.fill('#gname', 'রহিম উদ্দিন');
      // another customer takes 8 PM first (server state, not UI)
      const st = db.get().prepare(`SELECT COUNT(*) n FROM bookings`).get().n;
      const other = await (await fetch(`${base}/api/public/info`)).ok; expect(other, 'server up');
      const bookings = require('../../src/bookings');
      bookings.create({ activity: 'football', date: D, start_minute: 1200, duration_minutes: 60, guest_mobile: '01812345671', guest_name: 'SAMPLE Other' }, { source: 'guest', guestVerified: true, actor: { type: 'guest' } });
      expect(db.get().prepare(`SELECT COUNT(*) n FROM bookings`).get().n === st + 1, 'competing booking created');
      await g.click('#confirm'); await g.waitForSelector('.nearby [data-near]', { timeout: 8000 });
      expect((await g.inputValue('#gname')) === 'রহিম উদ্দিন', 'guest name kept');
      await g.click('.nearby [data-near]'); await g.waitForFunction(() => /Total/.test(document.querySelector('#sumBody')?.innerText || ''), null, { timeout: 8000 });
    });
    expect(!errors.length, 'page errors: ' + errors.join(' | '));
  } catch (e) { process.exitCode = 1; } finally { await browser.close(); server.close(); }
  const fail = results.filter((r) => r[0] === 'FAIL').length;
  console.log(`\nguest journey (${ENGINE}, ${device ? 'emulated phone' : ''}): ${results.length - fail} passed, ${fail} failed${errors.length ? ' · page errors: ' + errors.length + ' (' + errors.join(' | ').slice(0, 300) + ')' : ''}`);
  process.exit(fail || errors.length ? 1 : 0);
})();

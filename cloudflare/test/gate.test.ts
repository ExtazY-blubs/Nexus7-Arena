// Phase 5: sessions, hidden admin gate, captcha single-use (D1-backed).
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import * as captcha from '../src/lib/captcha';
import { sha256Hex } from '../src/lib/crypto';

const BASE = 'https://nexus7.example';
const now = () => Math.floor(Date.now() / 1000);
const adminPath = async () => {
  const r = await env.DB.prepare(`SELECT value FROM settings WHERE key = 'admin_path'`).first<{ value: string }>();
  return r ? (JSON.parse(r.value) as string) : null;
};
const cookieOf = (r: Response, name: string) => (r.headers.getSetCookie().find((v) => v.startsWith(name + '=')) || '').split(';')[0];

describe('hidden admin gate', () => {
  it('admin pages and admin API answer 404 without the secret address', async () => {
    const p = await SELF.fetch(`${BASE}/admin/`);
    expect(p.status).toBe(404);
    expect(await p.text()).toBe('[asset /404.html]');
    const a = await SELF.fetch(`${BASE}/api/admin/bookings`);
    expect(a.status).toBe(404);
    expect(await a.json()).toEqual({ error: 'not_found', message: 'Not found.' });
    expect((await SELF.fetch(`${BASE}/manage-wrongaddress`)).status).toBe(404);
  });

  it('the secret address sets the gate cookie and opens the panel', async () => {
    await SELF.fetch(`${BASE}/admin/`); // makes sure an address exists
    const path = (await adminPath())!;
    expect(path).toMatch(/^\/manage-[a-z0-9]{12}$/);
    const r = await SELF.fetch(`${BASE}${path}/login.html`, { redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/admin/login.html');
    const gate = cookieOf(r, 'nx7_gate');
    expect(r.headers.getSetCookie().join()).toMatch(/HttpOnly.*SameSite=Lax.*Secure/);
    const page = await SELF.fetch(`${BASE}/admin/`, { headers: { cookie: gate } });
    expect(page.status).toBe(200);
    expect(await page.text()).toBe('[asset /admin/index.html]');
    expect(page.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    // API passes the gate (route itself not ported yet -> normal 404 JSON from the API, not the gate)
    expect((await SELF.fetch(`${BASE}/api/admin/nothing`, { headers: { cookie: gate } })).status).toBe(404);
    // a forged gate cookie is refused
    expect((await SELF.fetch(`${BASE}/admin/`, { headers: { cookie: 'nx7_gate=forged' } })).status).toBe(404);
  });

  it('footer Staff login link works, and is 404 when the owner turns it off', async () => {
    const r = await SELF.fetch(`${BASE}/staff-login`, { redirect: 'manual' });
    expect(r.status).toBe(302);
    expect(r.headers.get('location')).toBe('/admin/login.html');
    await env.DB.prepare(`INSERT INTO settings(key, value, updated_at) VALUES ('show_staff_login', 'false', ?) ON CONFLICT(key) DO UPDATE SET value = 'false'`).bind(now()).run();
    expect((await SELF.fetch(`${BASE}/staff-login`, { redirect: 'manual' })).status).toBe(404);
    await env.DB.prepare(`UPDATE settings SET value = 'true' WHERE key = 'show_staff_login'`).run();
  });

  it('a signed-in staff session passes the gate; disabled or expired staff do not', async () => {
    const id = (await env.DB.prepare(`INSERT INTO staff(full_name, username, password_hash, role, created_at, is_sample) VALUES ('SAMPLE Gate Staff', 'sample_gate', 'x', 'manager', ?, 1) RETURNING id`).bind(now()).first<{ id: number }>())!.id;
    const token = 'gate-test-token-' + id;
    await env.DB.prepare(`INSERT INTO sessions(id_hash, subject_type, subject_id, data, created_at, last_seen_at, expires_at) VALUES (?, 'staff', ?, '{}', ?, ?, ?)`)
      .bind(await sha256Hex(token), id, now(), now(), now() + 3600).run();
    const ck = { cookie: `nx7_admin_sid=${token}` };
    expect((await SELF.fetch(`${BASE}/admin/`, { headers: ck })).status).toBe(200);
    await env.DB.prepare(`UPDATE staff SET status = 'disabled' WHERE id = ?`).bind(id).run();
    expect((await SELF.fetch(`${BASE}/admin/`, { headers: ck })).status).toBe(404);
    await env.DB.prepare(`UPDATE staff SET status = 'active' WHERE id = ?`).bind(id).run();
    await env.DB.prepare(`UPDATE sessions SET expires_at = ? WHERE id_hash = ?`).bind(now() - 1, await sha256Hex(token)).run();
    expect((await SELF.fetch(`${BASE}/admin/`, { headers: ck })).status).toBe(404);
    expect(await env.DB.prepare('SELECT 1 FROM sessions WHERE id_hash = ?').bind(await sha256Hex(token)).first()).toBeNull(); // expired row removed
  });
});

describe('captcha (D1 single-use)', () => {
  const secret = env.SESSION_SECRET;
  it('right answer passes once; the same picture cannot be used again', async () => {
    const c = await captcha.issue(secret, true);
    expect(c.image).toMatch(/^data:image\/svg\+xml;base64,/);
    expect(atob(c.image.split(',')[1])).not.toMatch(/<text/);
    expect(await captcha.verify(env.DB, secret, c.token, c._answer!.toLowerCase())).toBe(true);
    await expect(captcha.verify(env.DB, secret, c.token, c._answer)).rejects.toMatchObject({ status: 400, code: 'captcha_failed' });
  });
  it('wrong answer, forged and expired tokens fail', async () => {
    const c = await captcha.issue(secret, true);
    await expect(captcha.verify(env.DB, secret, c.token, 'AAAAA')).rejects.toMatchObject({ code: 'captcha_failed' });
    const [, n, s] = (await captcha.issue(secret, true)).token.split('.');
    await expect(captcha.verify(env.DB, secret, `${now() + 9999}.${n}.${s}`, 'AAAAA')).rejects.toMatchObject({ code: 'captcha_failed' });
    await expect(captcha.verify(env.DB, secret, `${now() - 1}.x.y`, 'AAAAA')).rejects.toMatchObject({ message: 'The picture code expired. Please type the new one.' });
    expect(captcha.issue(secret).then((x) => x._answer)).resolves.toBeUndefined();
  });
});

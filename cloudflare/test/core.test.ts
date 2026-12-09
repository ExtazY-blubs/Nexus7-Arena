// The real Node app running inside the SQLite Durable Object: database, sign-in, admin gate, bookings, maintenance alarm.
import { describe, expect, it } from 'vitest';
import { runDurableObjectAlarm } from 'cloudflare:test';
import { Client, H, adminPath, day, newCustomer, newStaff, one, pbkdf2Hash, sql, staffPath, stub } from './helpers';

const fb = (date: string, h: number, hours = 1) => ({ activity: 'football', date, start_minute: H(h), duration_minutes: hours * 60 });

describe('database', () => {
  it('is created from the schema snapshot with every migration recorded', async () => {
    const m = await one<{ n: number }>('SELECT COUNT(*) n FROM schema_migrations');
    expect(m!.n).toBeGreaterThanOrEqual(36);
    const t = await sql<{ name: string }>(`SELECT name FROM sqlite_master WHERE type='table'`);
    const names = t.map((x) => x.name);
    for (const n of ['customers', 'staff', 'bookings', 'payments', 'audit_logs', 'settings', 'sessions']) expect(names).toContain(n);
  });
  it('keeps payment and audit history append-only', async () => {
    await sql(`INSERT INTO audit_logs(actor_type, action, entity, created_at) VALUES ('system', 'test.append_only', 'test', 1)`);
    await expect(sql(`DELETE FROM audit_logs WHERE action = 'test.append_only'`)).rejects.toThrow();
    await expect(sql(`UPDATE audit_logs SET action = 'x' WHERE action = 'test.append_only'`)).rejects.toThrow();
  });
});

describe('customer accounts', () => {
  it('register, me, logout, login', async () => {
    const c = await newCustomer();
    const me = await c.get('/api/auth/me');
    expect(me.status).toBe(200);
    expect(me.data.customer?.mobile ?? me.data.user?.mobile).toBe(c.mobile);
    expect((await c.post('/api/auth/logout')).status).toBe(200);
    const c2 = new Client();
    const bad = await c2.post('/api/auth/login', { identifier: c.mobile, mobile: c.mobile, password: 'wrong-pass-999' });
    expect(bad.status).toBeGreaterThanOrEqual(400);
    const ok = await c2.post('/api/auth/login', { identifier: c.mobile, mobile: c.mobile, password: 'sample-pass-123' });
    expect(ok.status).toBe(200);
    const row = await one<{ password_hash: string }>('SELECT password_hash FROM customers WHERE mobile = ?', c.mobile);
    expect(row!.password_hash.startsWith('pbkdf2-sha256$30000$')).toBe(true); // Cloudflare hashes are PBKDF2 only
  });
});

describe('hidden admin', () => {
  it('answers 404 without the secret address, and staff sign in after visiting it', async () => {
    const anon = new Client();
    expect((await anon.get('/api/admin/bookings')).status).toBe(404);
    expect((await anon.get('/admin')).status).toBe(404);
    const staff = await newStaff('super_admin');
    expect((await staff.get('/api/admin/bookings')).status).toBe(200);
    expect((await anon.get((await adminPath()) + '/')).status).not.toBe(500);
  });
  it('the admin panel lives at the secret address (files handed to Pages); /admin shows nothing', async () => {
    const v = new Client();
    const ap = await adminPath();
    const gate = await v.get(ap);
    expect(gate.status).toBe(302);
    expect(gate.headers.get('location')).toBe(ap + '/');
    const login = await v.get(ap + '/login.html');
    expect(login.status).toBe(200);
    expect(login.headers.get('x-nx7-asset')).toBe('/admin/login.html');
    expect((await v.get(ap + '/')).headers.get('x-nx7-asset')).toBe('/admin/index.html');
    expect((await v.get(ap + '/admin-login.js')).headers.get('x-nx7-asset')).toBe('/admin/admin-login.js');
    expect((await v.get(ap + '/nope.html')).headers.get('x-nx7-asset')).toBe('/404.html');
    for (const c of [v, new Client()]) {
      const r = await c.get('/admin/login.html');
      expect(r.status).toBe(404);
      expect(r.headers.get('x-nx7-asset')).toBe('/404.html'); // typing /admin shows nothing, cookie or not
    }
  });
  it('/staff-login is the sign-in for every role, the Super Admin included; the retired admin address forwards there', async () => {
    const d = new Client();
    expect((await d.get('/staff-login')).headers.get('location')).toBe('/staff-login/');
    const page = await d.get('/staff-login/login.html');
    expect(page.status).toBe(200);
    expect(page.headers.get('x-nx7-asset')).toBe('/admin/login.html');
    expect((await d.get('/staff-login/admin-login.js')).headers.get('x-nx7-asset')).toBe('/admin/admin-login.js');
    const sp = await staffPath();
    const hash = await pbkdf2Hash('staff-password-123');
    const staffUser = 'door_' + Math.random().toString(36).slice(2, 7), ownerUser = 'doorsa_' + Math.random().toString(36).slice(2, 7);
    await sql(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at, is_sample) VALUES ('Sample Door', ?, ?, 'admin', 'active', 1, 1)`, staffUser, hash);
    await sql(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at, is_sample) VALUES ('Sample Owner', ?, ?, 'super_admin', 'active', 1, 1)`, ownerUser, hash);
    await sql(`DELETE FROM rate_limits WHERE bucket LIKE 'admin_login%'`);
    const at = async (door: string, username: string) => { const c = new Client(); await c.get(door + '/'); return (await c.post('/api/admin/auth/login', { username, password: 'staff-password-123' })).status; };
    expect(await at(sp, ownerUser)).toBe(200);
    expect(await at(sp, staffUser)).toBe(200);
    // an install that had the old Super Admin address: it now forwards to the sign-in address
    await sql(`INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES ('admin_path', ?, 1)`, JSON.stringify('/manage-oldaddress77'));
    const fw = await new Client().get('/manage-oldaddress77/login.html');
    expect(fw.status).toBe(302);
    expect(fw.headers.get('location')).toBe(sp + '/login.html');
    await sql(`DELETE FROM settings WHERE key = 'admin_path'`);
  });
  it('a staff account with an old bcrypt-only hash still signs in, and the hash gets the PBKDF2 part', async () => {
    const ok = '$2b$04$dNBbD8dDOXvwhoBtAOrMwufxYxUS3wuz9MNhASBb930MLMwl9x0we'; // bcrypt of the test password (cost 4, test only)
    const username = 'oldhash_' + Math.random().toString(36).slice(2, 7);
    await sql(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at, is_sample) VALUES ('Sample Old', ?, ?, 'viewer', 'active', 1, 1)`, username, ok);
    const c = new Client();
    await c.get((await staffPath()) + '/'); // every role uses the sign-in address (v8.22)
    const r = await c.post('/api/admin/auth/login', { username, password: 'staff-password-123' });
    expect(r.status).toBe(200);
    const row = await one<{ password_hash: string }>('SELECT password_hash FROM staff WHERE username = ?', username);
    expect(row!.password_hash).toContain('|pbkdf2-sha256$');
  });
});

describe('bookings', () => {
  it('books a slot, refuses an overlap, and only one of many parallel requests wins', async () => {
    const a = await newCustomer(), b = await newCustomer();
    const d = day(3);
    const r1 = await a.post('/api/bookings', fb(d, 8));
    expect(r1.status).toBe(201);
    expect(r1.data.booking.reference).toMatch(/^N7-BKG-\d{8}-\d{4}$/);
    const r2 = await b.post('/api/bookings', fb(d, 8));
    expect(r2.status).toBe(409);
    expect(r2.data.error).toBe('slot_taken');
    // other customers can't see it
    expect((await b.get(`/api/bookings/${r1.data.booking.reference}`)).status).toBe(404);
    expect((await a.get(`/api/bookings/${r1.data.booking.reference}`)).status).toBe(200);

    const racers = await Promise.all(Array.from({ length: 6 }, () => newCustomer()));
    const res = await Promise.all(racers.map((c) => c.post('/api/bookings', fb(d, 14))));
    expect(res.filter((r) => r.status === 201).length).toBe(1);
    expect(res.filter((r) => r.status === 409).length).toBe(5);
  });

  it('the maintenance alarm expires unpaid holds', async () => {
    const c = await newCustomer();
    const r = await c.post('/api/bookings', fb(day(4), 9));
    expect(r.status).toBe(201);
    const id = r.data.booking.id ?? (await one<{ id: number }>('SELECT id FROM bookings WHERE reference = ?', r.data.booking.reference))!.id;
    await sql(`UPDATE bookings SET hold_expires_at = 1 WHERE id = ?`, id);
    expect(await runDurableObjectAlarm(stub())).toBe(true);
    const after = await one<{ booking_status: string }>('SELECT booking_status FROM bookings WHERE id = ?', id);
    expect(after!.booking_status).toBe('expired');
  });
});

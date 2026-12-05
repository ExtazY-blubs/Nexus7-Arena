// Phase 5.4: staff auth routes (/api/admin/auth/*) behind the hidden admin gate.
import { env } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { hashPassword, sha256Hex } from '../src/lib/crypto';
import * as totp from '../src/lib/totp';
import { client, gatedClient } from './helpers';

const now = () => Math.floor(Date.now() / 1000);
async function addStaff(username: string, role = 'manager', extra = '') {
  const h = await hashPassword('staff-pass-123');
  return (await env.DB.prepare(`INSERT INTO staff(full_name, username, email, password_hash, role, created_at, is_sample${extra ? ', ' + extra.split('=')[0] : ''}) VALUES (?, ?, ?, ?, ?, ?, 1${extra ? ', ' + extra.split('=')[1] : ''}) RETURNING id`)
    .bind('SAMPLE ' + username, username, `${username}@example.com`, h, role, now()).first<{ id: number }>())!.id;
}

describe('staff auth', () => {
  it('is hidden (404) without the secret address', async () => {
    expect((await client().post('/admin/auth/login', { username: 'x', password: 'y' })).status).toBe(404);
  });

  it('login, /me with role label + permissions, logout', async () => {
    const id = await addStaff('sample_mgr');
    const cl = await gatedClient();
    expect((await cl.post('/admin/auth/login', { username: 'sample_mgr', password: 'wrong-pass-1' })).body).toEqual({ error: 'bad_credentials', message: 'Username or password is incorrect.' });
    const r = await cl.post('/admin/auth/login', { username: 'SAMPLE_MGR', password: 'staff-pass-123' });
    expect(r.status).toBe(200);
    expect(r.body.staff).toMatchObject({ id, username: 'sample_mgr', role: 'manager', totp_enabled: false, staff_code: `N7-STF-${String(id).padStart(4, '0')}` });
    expect(typeof r.body.staff.role_label).toBe('string');
    expect(r.body.staff.permissions.length).toBeGreaterThan(0);
    expect(r.body.staff.password_hash).toBeUndefined();
    expect((await cl.get('/admin/auth/me')).body.staff.id).toBe(id);
    const log = await env.DB.prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action IN ('staff.login', 'staff.login_failed') AND (entity_id = ? )`).bind(String(id)).first<{ n: number }>();
    expect(log!.n).toBe(2);
    expect((await cl.post('/admin/auth/logout')).body).toEqual({ ok: true });
    expect((await cl.get('/admin/auth/me')).body).toEqual({ staff: null });
  });

  it('disabled staff cannot sign in; old bcrypt-only hash asks for a reset', async () => {
    const id = await addStaff('sample_off');
    await env.DB.prepare(`UPDATE staff SET status = 'disabled' WHERE id = ?`).bind(id).run();
    const cl = await gatedClient();
    expect((await cl.post('/admin/auth/login', { username: 'sample_off', password: 'staff-pass-123' })).status).toBe(401);
    const old = await addStaff('sample_old');
    await env.DB.prepare(`UPDATE staff SET password_hash = '$2b$12$KzJeIBhpKi/nslUbBe5fquduSflDHA9gpjxCoRa4fb6VTbEXpZl0u' WHERE id = ?`).bind(old).run();
    expect((await cl.post('/admin/auth/login', { username: 'sample_old', password: 'staff-pass-123' })).body.error).toBe('password_reset_required');
  });

  it('2FA: code required, wrong code refused, right code signs in', async () => {
    const sec = totp.secret();
    const id = await addStaff('sample_2fa');
    await env.DB.prepare('UPDATE staff SET totp_secret = ?, totp_enabled = 1 WHERE id = ?').bind(sec, id).run();
    const cl = await gatedClient();
    const a = await cl.post('/admin/auth/login', { username: 'sample_2fa', password: 'staff-pass-123' });
    expect(a.status).toBe(401);
    expect(a.body).toMatchObject({ error: 'code_required', two_factor: true });
    const right = await totp.code(sec, Math.floor(Date.now() / 30000));
    const wrong = String((+right + 1) % 1e6).padStart(6, '0');
    expect((await cl.post('/admin/auth/login', { username: 'sample_2fa', password: 'staff-pass-123', code: wrong })).body.error).toBe('bad_code');
    expect((await cl.post('/admin/auth/login', { username: 'sample_2fa', password: 'staff-pass-123', code: right })).status).toBe(200);
  });

  it('TOTP matches RFC 6238 test vector', async () => {
    // RFC 6238 SHA-1 secret "12345678901234567890", T = 59 s -> 94287082 (last 6 digits 287082)
    const sec = 'GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ';
    expect(await totp.code(sec, 1)).toBe('287082');
  });

  it('forgot answers honestly without an e-mail provider; reset link works once', async () => {
    const id = await addStaff('sample_reset');
    const cl = await gatedClient();
    expect((await cl.post('/admin/auth/forgot', { identifier: 'sample_reset' })).body).toEqual({ ok: true, email_configured: false });
    await env.DB.prepare(`INSERT INTO password_resets(token_hash, subject_type, subject_id, created_at, expires_at) VALUES (?, 'staff', ?, ?, ?)`).bind(await sha256Hex('sample-staff-token'), id, now(), now() + 3600).run();
    const b = { token: 'sample-staff-token', new_password: 'new-staff-456', confirm_password: 'new-staff-456' };
    expect((await cl.post('/admin/auth/reset', b)).body).toEqual({ ok: true });
    expect((await cl.post('/admin/auth/reset', b)).body.error).toBe('bad_token');
    expect((await cl.post('/admin/auth/login', { username: 'sample_reset', password: 'new-staff-456' })).status).toBe(200);
  });

  it('invitation: view, accept once, username rules', async () => {
    await env.DB.prepare(`INSERT INTO staff_invites(token_hash, full_name, email, role, created_at, expires_at) VALUES (?, 'SAMPLE Invitee', 'invitee@example.com', 'manager', ?, ?)`)
      .bind(await sha256Hex('sample-invite'), now(), now() + 3600).run();
    const cl = await gatedClient();
    expect((await cl.get('/admin/auth/invite/sample-invite')).body.invite).toMatchObject({ full_name: 'SAMPLE Invitee', email: 'invitee@example.com' });
    await addStaff('sample_taken');
    expect((await cl.post('/admin/auth/invite/sample-invite', { username: 'sample_taken', password: 'invite-pass-1', confirm_password: 'invite-pass-1' })).body.fields).toEqual({ username: 'Taken.' });
    expect((await cl.post('/admin/auth/invite/sample-invite', { username: 'A!', password: 'invite-pass-1', confirm_password: 'invite-pass-1' })).body.fields).toEqual({ username: 'Invalid.' });
    const ok = await cl.post('/admin/auth/invite/sample-invite', { username: 'sample_new', password: 'invite-pass-1', confirm_password: 'invite-pass-1' });
    expect(ok.status).toBe(201);
    expect(ok.body.staff).toMatchObject({ username: 'sample_new', role: 'manager' });
    expect((await cl.get('/admin/auth/invite/sample-invite')).body.error).toBe('bad_invite');
    expect((await cl.post('/admin/auth/invite/sample-invite', { username: 'sample_new2', password: 'invite-pass-1', confirm_password: 'invite-pass-1' })).status).toBe(404);
  });
});

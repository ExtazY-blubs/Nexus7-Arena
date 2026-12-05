// Phase 4 foundation: schema on D1, append-only triggers, duplicate-TrxID index, passwords, CSRF, error contract.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/lib/crypto';

// Made by the Node version (v8.6 auth.hashPassword) for the SAMPLE password "sample-pass-123".
const NODE_HASH = '$2b$12$KzJeIBhpKi/nslUbBe5fquduSflDHA9gpjxCoRa4fb6VTbEXpZl0u|pbkdf2-sha256$30000$W/X5r/YY67zKFZ8JNhnUCg==$iVjCNqhrKfkltCrOvZJuoxT3L6vnTp/rB80xot8oSUE=';
const BCRYPT_ONLY = '$2b$12$KzJeIBhpKi/nslUbBe5fquduSflDHA9gpjxCoRa4fb6VTbEXpZl0u';
const now = () => Math.floor(Date.now() / 1000);

describe('D1 schema', () => {
  it('has every table and the default rows of a fresh install', async () => {
    const t = await env.DB.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%' AND name <> 'd1_migrations'`).first<{ n: number }>();
    expect(t?.n).toBe(80);
    const tr = await env.DB.prepare(`SELECT COUNT(*) n FROM sqlite_master WHERE type='trigger'`).first<{ n: number }>();
    expect(tr?.n).toBe(29);
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM role_permissions').first<{ n: number }>())?.n).toBe(248);
    expect((await env.DB.prepare('SELECT COUNT(*) n FROM activities').first<{ n: number }>())?.n).toBe(6);
  });

  it('append-only triggers fire on D1 (audit log cannot be changed or deleted)', async () => {
    const id = (await env.DB.prepare(`INSERT INTO audit_logs(actor_type, action, entity, created_at) VALUES ('system', 'test.trigger', 'test', ?) RETURNING id`).bind(now()).first<{ id: number }>())!.id;
    await expect(env.DB.prepare(`UPDATE audit_logs SET action = 'x' WHERE id = ?`).bind(id).run()).rejects.toThrow();
    await expect(env.DB.prepare(`DELETE FROM audit_logs WHERE id = ?`).bind(id).run()).rejects.toThrow();
    expect((await env.DB.prepare('SELECT action FROM audit_logs WHERE id = ?').bind(id).first<{ action: string }>())?.action).toBe('test.trigger');
  });

  it('foreign keys are enforced', async () => {
    await expect(env.DB.prepare(`INSERT INTO role_permissions(role, perm) VALUES ('no_such_role_xyz', 'x.y')`).run()).rejects.toThrow(/FOREIGN KEY/);
    const role = (await env.DB.prepare('SELECT code FROM roles LIMIT 1').first<{ code: string }>())!.code;
    await env.DB.prepare('INSERT INTO role_permissions(role, perm) VALUES (?, ?)').bind(role, 'test.fk_ok').run(); // a valid row is accepted
  });

  it('partial unique indexes (the duplicate-TrxID guard) exist', async () => {
    const ix = await env.DB.prepare(`SELECT sql FROM sqlite_master WHERE name = 'uq_payments_ntrx_active'`).first<{ sql: string }>();
    expect(ix?.sql).toMatch(/UNIQUE INDEX/);
    expect(ix?.sql).toMatch(/WHERE/);
  });
});

describe('passwords', () => {
  it('a hash made by the Node version verifies here (PBKDF2 part)', async () => {
    expect(await verifyPassword('sample-pass-123', NODE_HASH)).toBe(true);
    expect(await verifyPassword('wrong-pass-123', NODE_HASH)).toBe(false);
  });
  it('an old bcrypt-only hash is reported as "needs reset" (null), never as a match', async () => {
    expect(await verifyPassword('sample-pass-123', BCRYPT_ONLY)).toBeNull();
    expect(await verifyPassword('x', null)).toBeNull();
  });
  it('new hashes round-trip', async () => {
    const h = await hashPassword('another-sample-9');
    expect(h).toMatch(/^pbkdf2-sha256\$30000\$/);
    expect(await verifyPassword('another-sample-9', h)).toBe(true);
    expect(await verifyPassword('another-sample-8', h)).toBe(false);
  });
});

describe('API contract (same as the Node version)', () => {
  it('GET /api/csrf issues the readable nx7_csrf cookie; API responses are no-store with security headers', async () => {
    const r = await SELF.fetch('https://nexus7.test/api/csrf');
    expect(r.status).toBe(200);
    const body = await r.json<{ token: string }>();
    expect(body.token).toMatch(/^[\w-]{24}\.[\w-]{43}$/);
    const cookie = r.headers.get('set-cookie') || '';
    expect(cookie).toContain(`nx7_csrf=${encodeURIComponent(body.token)}`);
    expect(cookie).toContain('SameSite=Strict');
    expect(cookie).toContain('Secure');
    expect(cookie).not.toContain('HttpOnly');
    expect(r.headers.get('cache-control')).toBe('no-store');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
    expect(r.headers.get('strict-transport-security')).toMatch(/max-age=31536000/);
  });

  it('writes without the CSRF token are refused with the same JSON; with it they pass', async () => {
    const bad = await SELF.fetch('https://nexus7.test/api/anything', { method: 'POST' });
    expect(bad.status).toBe(403);
    expect(await bad.json()).toEqual({ error: 'csrf', message: 'Your session security token expired. Reload the page and try again.' });
    const tok = (await (await SELF.fetch('https://nexus7.test/api/csrf')).json<{ token: string }>()).token;
    const headers = { cookie: `nx7_csrf=${encodeURIComponent(tok)}`, 'x-csrf-token': tok };
    const ok = await SELF.fetch('https://nexus7.test/api/anything', { method: 'POST', headers });
    expect(ok.status).toBe(404); // passed CSRF, then "not found" like Express
    expect(await ok.json()).toEqual({ error: 'not_found', message: 'Not found.' });
    const cross = await SELF.fetch('https://nexus7.test/api/anything', { method: 'POST', headers: { ...headers, origin: 'https://evil.example' } });
    expect(cross.status).toBe(403);
    expect((await cross.json<{ error: string }>()).error).toBe('bad_origin');
  });

  it('a forged CSRF token (bad signature) is refused', async () => {
    const forged = 'AAAAAAAAAAAAAAAAAAAAAAAA.' + 'A'.repeat(43);
    const r = await SELF.fetch('https://nexus7.test/api/x', { method: 'POST', headers: { cookie: `nx7_csrf=${forged}`, 'x-csrf-token': forged } });
    expect(r.status).toBe(403);
  });

  it('GET /api/public/reviews: below the minimum count no numbers are shown', async () => {
    const r = await SELF.fetch('https://nexus7.test/api/public/reviews');
    expect(await r.json()).toEqual({ enough: false, min_count: 5, count: null, average: null, items: [] });
  });
});

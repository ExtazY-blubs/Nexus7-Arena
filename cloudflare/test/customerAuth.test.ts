// Phase 5.3: customer auth routes (/api/auth/*) — same contract as the Node version.
import { env, SELF } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';

const BASE = 'https://nexus7.example';
let ipN = 1;

/** Tiny browser: keeps cookies, sends the CSRF header, one IP per client (rate limits are per IP). */
function client() {
  const jar = new Map<string, string>();
  const ip = `10.0.0.${ipN++}`;
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const take = (r: Response) => { for (const s of r.headers.getSetCookie()) { const [kv] = s.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/.test(s)) jar.delete(k); else jar.set(k, v); } return r; };
  const req = async (method: string, path: string, body?: unknown) => {
    if (method !== 'GET' && !jar.has('nx7_csrf')) take(await SELF.fetch(`${BASE}/api/csrf`, { headers: { 'cf-connecting-ip': ip } }));
    const r = take(await SELF.fetch(`${BASE}/api${path}`, { method, headers: { cookie: cookie(), 'cf-connecting-ip': ip, 'content-type': 'application/json', 'x-csrf-token': jar.get('nx7_csrf') || '' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: r.status, body: await r.json() as Record<string, any> };
  };
  return { jar, get: (p: string) => req('GET', p), post: (p: string, b: unknown = {}) => req('POST', p, b) };
}
async function human(cl: ReturnType<typeof client>) {
  const h = (await cl.get('/auth/human-check')).body;
  const [a, b] = String(h.question).split(' + ').map(Number);
  return { human_token: h.token, human_answer: a + b };
}
async function register(cl: ReturnType<typeof client>, mobile: string, extra: Record<string, unknown> = {}) {
  const cap = (await cl.get('/auth/captcha')).body;
  return cl.post('/auth/register', { captcha_token: cap.token, captcha_answer: cap._answer, full_name: 'SAMPLE Tester', mobile, password: 'sample-pass-123', confirm_password: 'sample-pass-123', terms: true, ...extra });
}

describe('register / login / me / logout', () => {
  it('registers with the picture code, signs in, and /me shows only the own record', async () => {
    const cl = client();
    const r = await register(cl, '01711000001', { email: 'sample1@example.com' });
    expect(r.status).toBe(201);
    expect(r.body.customer).toMatchObject({ full_name: 'SAMPLE Tester', mobile: '01711000001', email: 'sample1@example.com', mobile_verified: false });
    expect(r.body.customer.customer_code).toMatch(/^N7-CUS-\d{8}-\d{4}$/);
    expect(r.body.customer.password_hash).toBeUndefined();
    expect(cl.jar.get('nx7_sid')).toBeTruthy();
    expect((await cl.get('/auth/me')).body.customer.mobile).toBe('01711000001');
    const stored = await env.DB.prepare('SELECT password_hash FROM customers WHERE mobile = ?').bind('01711000001').first<{ password_hash: string }>();
    expect(stored!.password_hash).toMatch(/^pbkdf2-sha256\$30000\$/);
    expect((await cl.post('/auth/logout')).body).toEqual({ ok: true });
    expect((await cl.get('/auth/me')).body.customer).toBeNull();
    const audit = await env.DB.prepare(`SELECT COUNT(*) n FROM audit_logs WHERE action = 'customer.register'`).first<{ n: number }>();
    expect(audit!.n).toBeGreaterThan(0);
  });

  it('refuses a wrong picture code, bad fields and a second account for the same mobile', async () => {
    const cl = client();
    const cap = (await cl.get('/auth/captcha')).body;
    expect((await cl.post('/auth/register', { captcha_token: cap.token, captcha_answer: 'ZZZZZ' })).body.error).toBe('captcha_failed');
    const bad = await register(cl, '123', { full_name: 'x', password: 'short', terms: false });
    expect(bad.status).toBe(400);
    expect(Object.keys(bad.body.fields).sort()).toEqual(['full_name', 'mobile', 'password', 'terms']);
    await register(cl, '01711000002');
    const again = await register(client(), '01711000002');
    expect(again.status).toBe(409);
    expect(again.body).toMatchObject({ error: 'exists', fields: { mobile: 'Already registered.' } });
  });

  it('a staff-created walk-in record (no password) is claimed by registering', async () => {
    await env.DB.prepare(`INSERT INTO customers(customer_code, full_name, mobile, status, created_at, is_sample) VALUES ('N7-CUS-SAMPLE-WALKIN', 'SAMPLE Walk-in', '01711000009', 'active', 1, 1)`).run();
    const r = await register(client(), '01711000009');
    expect(r.status).toBe(201);
    expect(r.body.customer.customer_code).toBe('N7-CUS-SAMPLE-WALKIN');
  });

  it('login: right password, wrong password, unknown account, blocked account, old bcrypt-only hash', async () => {
    await register(client(), '01711000003');
    const cl = client();
    const ok = await cl.post('/auth/login', { identifier: '+8801711000003', password: 'sample-pass-123' });
    expect(ok.status).toBe(200);
    expect(ok.body.customer.mobile).toBe('01711000003');
    expect((await cl.post('/auth/login', { identifier: '01711000003', password: 'wrong-pass-1' })).body).toEqual({ error: 'bad_credentials', message: 'Mobile/email or password is incorrect.' });
    expect((await cl.post('/auth/login', { identifier: '01799999999', password: 'whatever-123' })).status).toBe(401);
    await env.DB.prepare(`UPDATE customers SET status = 'blocked' WHERE mobile = '01711000003'`).run();
    expect((await cl.post('/auth/login', { identifier: '01711000003', password: 'sample-pass-123' })).body.error).toBe('blocked');
    await env.DB.prepare(`INSERT INTO customers(customer_code, full_name, mobile, password_hash, status, created_at, is_sample) VALUES ('N7-CUS-SAMPLE-OLD', 'SAMPLE Old', '01711000010', '$2b$12$KzJeIBhpKi/nslUbBe5fquduSflDHA9gpjxCoRa4fb6VTbEXpZl0u', 'active', 1, 1)`).run();
    expect((await cl.post('/auth/login', { identifier: '01711000010', password: 'sample-pass-123' })).body.error).toBe('password_reset_required');
    const events = await env.DB.prepare(`SELECT COUNT(*) n FROM login_events WHERE identifier LIKE '%01711000003' AND success = 1`).first<{ n: number }>();
    expect(events!.n).toBe(2); // right password twice (the blocked try is recorded too, like Node)
  });

  it('login is rate limited per account (429 with retry_after)', async () => {
    const cl = client();
    let last;
    for (let i = 0; i < 9; i++) last = await cl.post('/auth/login', { identifier: '01711000077', password: 'nope-nope-1' });
    expect(last!.status).toBe(429);
    expect(last!.body.error).toBe('rate_limited');
    expect(last!.body.retry_after).toBeGreaterThan(0);
  });

  it('change password keeps this session and ends the others', async () => {
    const a = client();
    await register(a, '01711000004');
    const b = client();
    await b.post('/auth/login', { identifier: '01711000004', password: 'sample-pass-123' });
    expect((await a.post('/auth/password', { current_password: 'wrong', new_password: 'new-pass-456', confirm_password: 'new-pass-456' })).body.fields).toEqual({ current_password: 'Incorrect.' });
    expect((await a.post('/auth/password', { current_password: 'sample-pass-123', new_password: 'new-pass-456', confirm_password: 'new-pass-456' })).body).toEqual({ ok: true });
    expect((await a.get('/auth/me')).body.customer).not.toBeNull();
    expect((await b.get('/auth/me')).body.customer).toBeNull();
    expect((await client().post('/auth/password', {})).body.error).toBe('login_required');
  });
});

describe('forgot / reset, human check, guest', () => {
  it('forgot answers the same for unknown accounts; the code resets the password once', async () => {
    await register(client(), '01711000005', { email: 'sample5@example.com' });
    const cl = client();
    expect((await cl.post('/auth/forgot', { identifier: '01711000005', human_token: 'x', human_answer: 1 })).body.error).toBe('human_check_failed');
    const unknown = await cl.post('/auth/forgot', { identifier: '01799999998', ...(await human(cl)) });
    expect(unknown.body).toMatchObject({ ok: true, via: 'email', expires_in: 600 });
    const f = await cl.post('/auth/forgot', { identifier: '01711000005', ...(await human(cl)) });
    expect(f.body).toMatchObject({ ok: true, via: 'email', test_mode: true });
    const h = await human(cl);
    await cl.post('/auth/forgot', { identifier: '01711000005', ...h });
    expect((await cl.post('/auth/forgot', { identifier: '01711000005', ...h })).body.message).toBe('Please answer a new security question.'); // one use
    // the newest code is the valid one
    const code = (await cl.post('/auth/forgot', { identifier: '01711000005', ...(await human(cl)) })).body.test_code;
    const out = await env.DB.prepare(`SELECT status, sensitive FROM outbox_messages WHERE recipient = 'sample5@example.com' ORDER BY id DESC`).first<{ status: string; sensitive: number }>();
    expect(out).toEqual({ status: 'not_configured', sensitive: 1 }); // nothing claimed as sent without a provider
    expect((await cl.post('/auth/reset', { identifier: '01711000005', code: '000000x', new_password: 'reset-pass-789', confirm_password: 'reset-pass-789' })).body.error).toBe('otp_wrong');
    const r = await cl.post('/auth/reset', { identifier: '01711000005', code, new_password: 'reset-pass-789', confirm_password: 'reset-pass-789' });
    expect(r.status).toBe(200);
    expect(r.body.customer.mobile_verified).toBe(true);
    expect((await cl.post('/auth/reset', { identifier: '01711000005', code, new_password: 'reset-pass-789', confirm_password: 'reset-pass-789' })).body.error).toBe('otp_expired');
    expect((await client().post('/auth/login', { identifier: 'sample5@example.com', password: 'reset-pass-789' })).status).toBe(200);
  });

  it('staff reset link works once', async () => {
    await register(client(), '01711000006');
    const id = (await env.DB.prepare(`SELECT id FROM customers WHERE mobile = '01711000006'`).first<{ id: number }>())!.id;
    const hash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode('sample-reset-token')))].map((b) => b.toString(16).padStart(2, '0')).join('');
    await env.DB.prepare(`INSERT INTO password_resets(token_hash, subject_type, subject_id, created_at, expires_at) VALUES (?, 'customer', ?, ?, ?)`).bind(hash, id, 1, 9e9).run();
    const body = { token: 'sample-reset-token', new_password: 'link-pass-123', confirm_password: 'link-pass-123' };
    expect((await client().post('/auth/reset', body)).status).toBe(200);
    expect((await client().post('/auth/reset', body)).body.error).toBe('bad_token');
  });

  it('guest: code -> verified guest session; quick guest refused while a code can be sent', async () => {
    const cl = client();
    const s = await cl.post('/auth/guest/start', { mobile: '01711000008', name: 'SAMPLE Guest', ...(await human(cl)) });
    expect(s.body).toMatchObject({ via: 'screen', test_mode: true });
    const v = await cl.post('/auth/guest/verify', { mobile: '01711000008', name: 'SAMPLE Guest', code: s.body.test_code });
    expect(v.body).toEqual({ ok: true, mobile: '01711000008', bookings: 0 });
    expect((await cl.get('/auth/me')).body).toMatchObject({ customer: null, guest_verified_mobile: '01711000008', guest_name: 'SAMPLE Guest' });
    expect((await cl.post('/auth/guest/quick', {})).body.error).toBe('use_code');
    expect((await cl.post('/auth/guest/end')).body).toEqual({ ok: true });
    expect((await cl.get('/auth/me')).body.guest_verified_mobile).toBeNull();
  });

  it('google sign-in is off until a client ID is saved', async () => {
    expect((await client().post('/auth/google', { credential: 'a.b.c' })).body.error).toBe('google_off');
  });
});

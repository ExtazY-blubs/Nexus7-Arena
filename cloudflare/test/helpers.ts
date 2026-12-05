// Test helpers: a cookie/CSRF browser client against the API Worker, and direct SQL on the Durable Object's database.
import { env, runInDurableObject, SELF } from 'cloudflare:test';

declare global {
  namespace Cloudflare {
    interface Env { NEXUS_DB: DurableObjectNamespace; SESSION_SECRET: string }
  }
}

export const BASE = 'https://nexus7.example';
export const stub = () => env.NEXUS_DB.get(env.NEXUS_DB.idFromName('main'));

/** Run SQL inside the Durable Object (same database the API uses). */
export async function sql<T = Record<string, any>>(q: string, ...args: unknown[]): Promise<T[]> {
  await SELF.fetch(`${BASE}/api/csrf`); // make sure the object is started and migrated
  return runInDurableObject(stub(), (_i, state: DurableObjectState) => state.storage.sql.exec(q, ...args).toArray() as T[]);
}
export const one = async <T = Record<string, any>>(q: string, ...a: unknown[]) => (await sql<T>(q, ...a))[0];

let ipN = 1;
const net = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

export type Res = { status: number; data: any; headers: Headers };
export class Client {
  jar = new Map<string, string>();
  ip = `${net}.${ipN++ % 250}`;
  mobile = '';
  cookie() { return [...this.jar].map(([k, v]) => `${k}=${v}`).join('; '); }
  store(r: Response) {
    for (const s of r.headers.getSetCookie()) {
      const kv = s.split(';')[0]; const i = kv.indexOf('=');
      const k = kv.slice(0, i), v = kv.slice(i + 1);
      if (/Max-Age=0/.test(s)) this.jar.delete(k); else this.jar.set(k, v);
    }
  }
  async req(method: string, url: string, body?: unknown, extra: Record<string, string> = {}): Promise<Res> {
    if (!this.jar.has('nx7_csrf') && method !== 'GET') await this.req('GET', '/api/csrf');
    const headers: Record<string, string> = { cookie: this.cookie(), 'x-forwarded-for': this.ip, 'x-forwarded-proto': 'https', ...extra };
    const form = body instanceof FormData;
    if (body !== undefined && !form) headers['content-type'] = 'application/json';
    if (this.jar.has('nx7_csrf')) headers['x-csrf-token'] = decodeURIComponent(this.jar.get('nx7_csrf')!);
    const r = await SELF.fetch(BASE + url, { method, headers, body: body === undefined ? undefined : form ? (body as FormData) : JSON.stringify(body), redirect: 'manual' });
    this.store(r);
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  }
  get(u: string) { return this.req('GET', u); }
  post(u: string, b: unknown = {}) { return this.req('POST', u, b); }
  patch(u: string, b: unknown = {}) { return this.req('PATCH', u, b); }
  put(u: string, b: unknown = {}) { return this.req('PUT', u, b); }
  del(u: string) { return this.req('DELETE', u); }
}

let custN = 0;
export async function newCustomer(): Promise<Client> {
  await sql(`DELETE FROM rate_limits WHERE bucket LIKE 'register:%' OR bucket LIKE 'booking_create:%'`);
  const c = new Client();
  custN++;
  const mobile = '0171' + String(1000000 + custN + Math.floor(Math.random() * 900000)).slice(-7);
  const cap = (await c.get('/api/auth/captcha')).data;
  const r = await c.post('/api/auth/register', { captcha_token: cap.token, captcha_answer: cap._answer, full_name: `Sample Customer ${custN}`, mobile, password: 'sample-pass-123', confirm_password: 'sample-pass-123', terms: true });
  if (r.status !== 201) throw new Error('register failed ' + JSON.stringify(r.data));
  c.mobile = mobile;
  return c;
}

export async function adminPath(): Promise<string> {
  await SELF.fetch(`${BASE}/api/admin/auth/me`); // the API creates the secret address on first use
  const r = await one<{ value: string }>(`SELECT value FROM settings WHERE key = 'admin_path'`);
  return JSON.parse(r!.value);
}

/** Password hash the Cloudflare build makes (PBKDF2) — computed in the Worker test runtime. */
export async function pbkdf2Hash(pw: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveBits']);
  const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: 30000 }, key, 256));
  const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));
  return `pbkdf2-sha256$30000$${b64(salt)}$${b64(bits)}`;
}

export async function newStaff(role: string, username = `${role}_${Math.random().toString(36).slice(2, 7)}`): Promise<Client> {
  await sql(`INSERT INTO staff(full_name, username, password_hash, role, status, created_at, is_sample) VALUES (?, ?, ?, ?, 'active', ?, 1)`,
    `Sample ${role}`, username, await pbkdf2Hash('staff-password-123'), role, Math.floor(Date.now() / 1000));
  const c = new Client();
  await c.get((await adminPath()) + '/');
  const r = await c.post('/api/admin/auth/login', { username, password: 'staff-password-123' });
  if (r.status !== 200) throw new Error('staff login failed ' + JSON.stringify(r.data));
  return c;
}

/** Date N days ahead in Asia/Dhaka (UTC+6), and minutes-from-midnight for an hour. */
export const day = (n = 1) => new Date(Date.now() + 6 * 3600e3 + n * 86400e3).toISOString().slice(0, 10);
export const H = (h: number) => h * 60;

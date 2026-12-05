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
    const form = body instanceof FormData, bin = body instanceof Uint8Array;
    if (body !== undefined && !form) headers['content-type'] = bin ? 'application/octet-stream' : 'application/json';
    if (this.jar.has('nx7_csrf')) headers['x-csrf-token'] = decodeURIComponent(this.jar.get('nx7_csrf')!);
    const r = await SELF.fetch(BASE + url, { method, headers, body: body === undefined ? undefined : form || bin ? (body as BodyInit) : JSON.stringify(body), redirect: 'manual' });
    this.store(r);
    const ct = r.headers.get('content-type') || '';
    return { status: r.status, data: ct.includes('json') ? await r.json() : await r.text(), headers: r.headers };
  }
  get(u: string) { return this.req('GET', u); }
  /** Payment form: fields + one screenshot (multipart), as the booking page sends it. */
  pay(u: string, fields: Record<string, unknown>, shot: Uint8Array | null, type = 'image/png', name = 'payment.png') {
    const fd = new FormData();
    for (const [k, v] of Object.entries(fields)) if (v != null) fd.append(k, String(v));
    if (shot) fd.append('screenshot', new Blob([shot], { type }), name);
    return this.req('POST', u, fd);
  }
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

/** Address for every role except the Super Admin (v8.12). */
export async function staffPath(): Promise<string> {
  await SELF.fetch(`${BASE}/api/admin/auth/me`); // created on first use, like the admin address
  const r = await one<{ value: string }>(`SELECT value FROM settings WHERE key = 'staff_path'`);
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

// ---- test images (built here: the Workers runtime has no image library of its own)
const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Uint8Array) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
async function deflate(b: Uint8Array) { return new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()); }
let pngN = 0;
/** A valid RGB PNG with unique noise (so every image has its own hash). */
export async function png(w: number, h: number): Promise<Uint8Array> {
  pngN++;
  const raw = new Uint8Array((w * 3 + 1) * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w * 3; x++) raw[y * (w * 3 + 1) + 1 + x] = (x * 7 + y * 13 + pngN * 131 + ((x * y) % 97)) & 255;
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length); const dv = new DataView(out.buffer);
    dv.setUint32(0, data.length); out.set(new TextEncoder().encode(type), 4); out.set(data, 8);
    dv.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length))); return out;
  };
  const ihdr = new Uint8Array(13); const dv = new DataView(ihdr.buffer); dv.setUint32(0, w); dv.setUint32(4, h); ihdr.set([8, 2, 0, 0, 0], 8);
  const parts = [new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', new Uint8Array())];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}
/** Width x height of a PNG or WebP. */
export function size(b: Uint8Array): [number, number] {
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  if (b[0] === 0x89) return [dv.getUint32(16), dv.getUint32(20)];
  const kind = String.fromCharCode(...b.subarray(12, 16));
  if (kind === 'VP8L') { const v = dv.getUint32(21, true); return [(v & 0x3fff) + 1, ((v >> 14) & 0x3fff) + 1]; }
  if (kind === 'VP8 ') return [dv.getUint16(26, true) & 0x3fff, dv.getUint16(28, true) & 0x3fff];
  if (kind === 'VP8X') return [1 + (b[24] | (b[25] << 8) | (b[26] << 16)), 1 + (b[27] | (b[28] << 8) | (b[29] << 16))];
  throw new Error('unknown image');
}

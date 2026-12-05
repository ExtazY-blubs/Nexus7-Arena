// Test helpers shared by the route tests.
import { env, SELF } from 'cloudflare:test';

export const BASE = 'https://nexus7.example';
let ipN = 1;
const net = `10.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`; // per test file

/** Tiny browser: keeps cookies, sends the CSRF header, one IP per client (rate limits are per IP). */
export function client() {
  const jar = new Map<string, string>();
  const ip = `${net}.${ipN++}`;
  const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');
  const take = (r: Response) => { for (const s of r.headers.getSetCookie()) { const [kv] = s.split(';'); const i = kv.indexOf('='); const k = kv.slice(0, i), v = kv.slice(i + 1); if (/Max-Age=0/.test(s)) jar.delete(k); else jar.set(k, v); } return r; };
  const req = async (method: string, path: string, body?: unknown) => {
    if (method !== 'GET' && !jar.has('nx7_csrf')) take(await SELF.fetch(`${BASE}/api/csrf`, { headers: { 'cf-connecting-ip': ip } }));
    const r = take(await SELF.fetch(`${BASE}/api${path}`, { method, headers: { cookie: cookie(), 'cf-connecting-ip': ip, 'content-type': 'application/json', 'x-csrf-token': jar.get('nx7_csrf') || '' }, body: body === undefined ? undefined : JSON.stringify(body) }));
    return { status: r.status, body: await r.json() as Record<string, any> };
  };
  return { jar, get: (p: string) => req('GET', p), post: (p: string, b: unknown = {}) => req('POST', p, b) };
}

/** A client that opened the secret admin address (gate cookie set). */
export async function gatedClient() {
  const cl = client();
  await SELF.fetch(`${BASE}/manage-init`); // creates the secret address if none exists yet
  const p = JSON.parse((await env.DB.prepare(`SELECT value FROM settings WHERE key = 'admin_path'`).first<{ value: string }>())!.value);
  const r = await SELF.fetch(`${BASE}${p}`, { redirect: 'manual' });
  for (const s of r.headers.getSetCookie()) { const kv = s.split(';')[0]; const i = kv.indexOf('='); cl.jar.set(kv.slice(0, i), kv.slice(i + 1)); }
  return cl;
}

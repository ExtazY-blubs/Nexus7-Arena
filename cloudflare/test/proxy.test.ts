// The Pages Function's forwarding: client IP comes only from Cloudflare, gated admin pages come back as static files.
import { describe, expect, it } from 'vitest';
import { proxy, type ProxyEnv } from '../src/proxy';

const fetcher = (fn: (r: Request) => Response | Promise<Response>) => ({ fetch: (r: Request) => fn(r) }) as unknown as Fetcher;

describe('Pages proxy', () => {
  it('replaces a client-sent X-Forwarded-For with the Cloudflare connecting IP', async () => {
    let seen: Request | undefined;
    const env: ProxyEnv = { API: fetcher((r) => { seen = r; return Response.json({ ok: true }); }), ASSETS: fetcher(() => new Response('no')) };
    const r = await proxy(new Request('https://nexus7.example/api/csrf', { headers: { 'x-forwarded-for': '1.2.3.4', 'cf-connecting-ip': '5.6.7.8' } }), env);
    expect(r.status).toBe(200);
    expect(seen!.headers.get('x-forwarded-for')).toBe('5.6.7.8');
    expect(seen!.headers.get('x-forwarded-proto')).toBe('https');
  });
  it('serves the static file named by X-NX7-Asset with the API status, headers and cookies (following .html redirects)', async () => {
    const api = fetcher(() => {
      const h = new Headers({ 'x-nx7-asset': '/admin/index.html', 'cache-control': 'no-store', 'x-frame-options': 'DENY' });
      h.append('set-cookie', 'a=1; Path=/'); h.append('set-cookie', 'b=2; Path=/');
      return new Response('', { status: 200, headers: h });
    });
    const assets = fetcher((r) => (new URL(r.url).pathname === '/admin/index.html'
      ? new Response(null, { status: 308, headers: { location: '/admin/' } })
      : new Response('<h1>admin</h1>', { headers: { 'content-type': 'text/html' } })));
    const r = await proxy(new Request('https://nexus7.example/secret-x/'), { API: api, ASSETS: assets });
    expect(r.status).toBe(200);
    expect(await r.text()).toBe('<h1>admin</h1>');
    expect(r.headers.get('content-type')).toBe('text/html');
    expect(r.headers.get('x-frame-options')).toBe('DENY');
    expect(r.headers.get('x-nx7-asset')).toBeNull();
    expect(r.headers.getSetCookie().length).toBe(2);
  });
  it('keeps a 404 status when the API sends the 404 page', async () => {
    const api = fetcher(() => new Response('', { status: 404, headers: { 'x-nx7-asset': '/404.html' } }));
    const assets = fetcher(() => new Response('<p>not here</p>', { headers: { 'content-type': 'text/html' } }));
    const r = await proxy(new Request('https://nexus7.example/admin'), { API: api, ASSETS: assets });
    expect(r.status).toBe(404);
    expect(await r.text()).toContain('not here');
  });
});

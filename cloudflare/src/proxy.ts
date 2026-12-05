// Request forwarding used by the Pages Function (kept separate so it can be tested on its own).
export type ProxyEnv = { API: Fetcher; ASSETS: Fetcher };

const HOP = new Set(['content-length', 'content-type', 'content-encoding', 'etag', 'last-modified', 'x-nx7-asset', 'set-cookie']);

/** Fetch a static file; Pages answers /x.html with a redirect to /x, so follow up to 3 same-site redirects. */
async function asset(env: ProxyEnv, url: URL, accept: string): Promise<Response> {
  let u = url;
  for (let i = 0; i < 4; i++) {
    const r = await env.ASSETS.fetch(new Request(u, { headers: { accept }, redirect: 'manual' }));
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc) { u = new URL(loc, u); continue; }
    return r;
  }
  return new Response('Not found', { status: 404 });
}

export async function proxy(req: Request, env: ProxyEnv): Promise<Response> {
  const url = new URL(req.url);
  const h = new Headers(req.headers);
  // The API trusts exactly one proxy hop: this one. A client-sent X-Forwarded-For is replaced, never appended to.
  h.set('x-forwarded-for', req.headers.get('cf-connecting-ip') || '0.0.0.0');
  h.set('x-forwarded-proto', url.protocol.replace(':', ''));
  h.set('x-forwarded-host', url.host);
  const res = await env.API.fetch(new Request(req, { headers: h, redirect: 'manual' }));
  const file = res.headers.get('x-nx7-asset');
  if (!file) return res;
  const a = await asset(env, new URL(file, url), req.headers.get('accept') || '*/*');
  const out = new Headers(a.headers);
  for (const [k, v] of res.headers) if (!HOP.has(k)) out.set(k, v);
  for (const c of res.headers.getSetCookie()) out.append('set-cookie', c);
  return new Response(req.method === 'HEAD' ? null : a.body, { status: res.status, headers: out });
}

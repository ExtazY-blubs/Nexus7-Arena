// v8.29 Google Drive backup on Cloudflare: the Durable Object takes the database copy, gzips it and mirrors stored files.
// Google is a small in-memory fake here (global fetch is routed to it for Google's hosts only).
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Client, newStaff, one } from './helpers';
const gunzip = async (b: Uint8Array) => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

type F = { id: string; name: string; folder?: boolean; parents: string[]; data?: Uint8Array; appProperties?: Record<string, string> };
const files = new Map<string, F>();
let seq = 0;
const sessions = new Map<string, any>();
const realFetch = globalThis.fetch;
const json = (o: unknown, status = 200, h: Record<string, string> = {}) => new Response(JSON.stringify(o), { status, headers: { 'content-type': 'application/json', ...h } });

async function google(input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> {
  const u = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url);
  const method = (init.method || 'GET').toUpperCase();
  const body = init.body == null ? new Uint8Array() : new Uint8Array(await new Response(init.body as BodyInit).arrayBuffer());
  if (u.host === 'oauth2.googleapis.com') {
    const f = new URLSearchParams(new TextDecoder().decode(body));
    if (u.pathname === '/revoke') return json({});
    if (f.get('grant_type') === 'authorization_code') {
      if (f.get('code') !== 'good-code') return json({ error: 'invalid_grant' }, 400);
      const idt = 'x.' + btoa(JSON.stringify({ email: 'venue@example.com' })).replace(/=+$/, '') + '.y';
      return json({ access_token: 'at-1', expires_in: 3599, refresh_token: 'rt-cf', scope: 'openid email https://www.googleapis.com/auth/drive.file', id_token: idt });
    }
    return json({ access_token: 'at-2', expires_in: 3599 });
  }
  if (u.pathname === '/drive/v3/files' && method === 'GET') {
    const q = u.searchParams.get('q') || '';
    const parent = (/'([^']+)' in parents/.exec(q) || [])[1];
    const name = (/name = '([^']+)'/.exec(q) || [])[1];
    const list = [...files.values()].filter((f) => f.parents.includes(parent!) && (!name || f.name === name) && (!/mimeType = /.test(q) || f.folder) && (!/mimeType != /.test(q) || !f.folder));
    return json({ files: list.map((f) => ({ id: f.id, name: f.name, size: String(f.data?.length || 0), appProperties: f.appProperties })) });
  }
  if (u.pathname === '/drive/v3/files' && method === 'POST') {
    const m = JSON.parse(new TextDecoder().decode(body)); const id = 'f' + ++seq;
    files.set(id, { id, name: m.name, folder: true, parents: m.parents || ['root'] });
    return json({ id });
  }
  if (u.pathname === '/upload/drive/v3/files') { const sid = 's' + ++seq; sessions.set(sid, JSON.parse(new TextDecoder().decode(body))); return new Response(null, { status: 200, headers: { location: 'https://www.googleapis.com/upload/session/' + sid } }); }
  if (u.pathname.startsWith('/upload/session/')) {
    const m = sessions.get(u.pathname.split('/').pop()!); const id = 'f' + ++seq;
    files.set(id, { id, name: m.name, parents: m.parents, appProperties: m.appProperties, data: body });
    return json({ id, name: m.name });
  }
  const m = /^\/drive\/v3\/files\/([^/]+)$/.exec(u.pathname);
  if (m) {
    const f = files.get(m[1]);
    if (!f) return json({ error: { message: 'not found' } }, 404);
    if (method === 'DELETE') { files.delete(f.id); return new Response(null, { status: 204 }); }
    return json({ id: f.id, trashed: false });
  }
  return json({ error: { message: 'unknown ' + u.pathname } }, 404);
}

let admin: Client;
beforeAll(async () => {
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return /^https:\/\/(oauth2|www)\.googleapis\.com\//.test(href) ? google(input, init) : realFetch(input as RequestInfo, init);
  }) as typeof fetch;
  admin = await newStaff('super_admin');
});
afterAll(() => { globalThis.fetch = realFetch; });

describe('Google Drive backup (Cloudflare)', () => {
  it('connects, uploads a full gzip database copy and stored files, never the Drive keys', async () => {
    expect((await admin.post('/api/admin/backups/drive/setup', { client_id: '1-x.apps.googleusercontent.com', client_secret: 'GOCSPX-cf-secret-1' })).status).toBe(200);
    const c = await admin.post('/api/admin/backups/drive/connect', { code: 'good-code' });
    expect(c.status, JSON.stringify(c.data)).toBe(200);
    expect(c.data.connected).toBe(true);
    expect(c.data.can_restore).toBe(false); // restoring happens on the new host
    const r = await admin.post('/api/admin/backups/drive/run', {});
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    expect(r.data.last.ok).toBe(true);
    const db = [...files.values()].find((f) => /^nexus7-database-\d{8}-\d{6}\.json\.gz$/.test(f.name))!;
    const snap = JSON.parse(new TextDecoder().decode(await gunzip(db.data!)));
    expect(snap.format).toBe('nexus7-backup');
    expect(snap.platform).toBe('cloudflare');
    expect(Object.keys(snap.tables)).not.toContain('cf_files');
    const n = await one<{ n: number }>('SELECT COUNT(*) n FROM bookings');
    expect(snap.tables.bookings.rows.length).toBe(n!.n);
    expect(JSON.stringify(snap.tables.settings)).not.toContain('GOCSPX-cf-secret-1');
    expect(JSON.stringify(snap.tables.settings)).not.toContain('rt-cf');
    // the static site's own files are not copied; only files the app stored
    for (const f of files.values()) if (f.appProperties?.nx7 === 'file') expect(f.name).toMatch(/^\/(data|public\/images\/uploads|public\/brand)\//);
    const st = await admin.get('/api/admin/backups/drive');
    expect(JSON.stringify(st.data)).not.toContain('GOCSPX');
    expect((await admin.post('/api/admin/backups/drive/restore', { file_id: db.id, confirm: 'REPLACE ALL DATA' })).status).toBe(409);
  });
});

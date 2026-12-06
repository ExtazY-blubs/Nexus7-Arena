// The one-time import door (do/import.js): closed without the exact token, limited to known tables / columns / folders,
// append-only rows never changed, foreign keys checked. The full move with the PC script was run against wrangler dev.
import { describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';
import { BASE, newCustomer, one } from './helpers';
// @ts-expect-error generated CommonJS module
import * as gen from '../do/migrations.gen.js';

const TOKEN = 'test-only-import-token-0123456789abcdef0123';
const call = (method: string, p: string, body?: unknown, token = TOKEN, type = 'application/json') =>
  SELF.fetch(`${BASE}/api/_import/${p}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': type }, body: body === undefined ? undefined : type === 'application/json' ? JSON.stringify(body) : (body as BodyInit) });

describe('import door', () => {
  it('looks like it does not exist without the exact token', async () => {
    expect((await SELF.fetch(`${BASE}/api/_import/status`)).status).toBe(404);
    expect((await call('GET', 'status', undefined, TOKEN + 'x')).status).toBe(404);
    expect((await call('GET', 'status')).status).toBe(200);
  });
  it('accepts rows for known tables and columns only, updates sample rows in place, and keeps append-only rows', async () => {
    expect((await call('POST', 'begin', {})).status).toBe(200);
    expect((await call('POST', 'rows', { table: 'sqlite_master', columns: ['name'], rows: [['x']] })).status).toBe(400);
    expect((await call('POST', 'rows', { table: 'settings', columns: ['key', 'evil"col'], rows: [['a', 'b']] })).status).toBe(400);
    const s = await call('POST', 'rows', { table: 'settings', columns: ['key', 'value', 'updated_at'], rows: [['business_name', JSON.stringify('Moved Venue (SAMPLE)'), 1]] });
    expect(s.status, await s.clone().text()).toBe(200);
    expect((await one<{ value: string }>(`SELECT value FROM settings WHERE key = 'business_name'`))!.value).toBe(JSON.stringify('Moved Venue (SAMPLE)'));
    const before = await one<{ id: number; action: string }>('SELECT id, action FROM audit_logs ORDER BY id LIMIT 1');
    const a = await call('POST', 'rows', { table: 'audit_logs', columns: ['id', 'actor_type', 'action', 'entity', 'created_at'], rows: [[before!.id, 'system', 'tampered', 'x', 1]] });
    expect(a.status).toBe(200);
    expect((await one<{ action: string }>('SELECT action FROM audit_logs WHERE id = ?', before!.id))!.action).toBe(before!.action);
    // a booking pointing at a customer that does not exist is refused (foreign keys)
    const bad = await call('POST', 'rows', { table: 'bookings', columns: ['id', 'customer_id'], rows: [[999999, 888888]] });
    expect(bad.status).toBeGreaterThanOrEqual(400);
  });
  it('stores files only in the allowed folders', async () => {
    expect((await call('PUT', 'file?path=' + encodeURIComponent('/public/index.html'), new Uint8Array([1, 2]), TOKEN, 'application/octet-stream')).status).toBe(400);
    expect((await call('PUT', 'file?path=' + encodeURIComponent('/data/payment-screenshots/../x'), new Uint8Array([1]), TOKEN, 'application/octet-stream')).status).toBe(400);
    const ok = await call('PUT', 'file?path=' + encodeURIComponent('/public/images/uploads/moved-640.webp'), new Uint8Array([82, 73, 70, 70]), TOKEN, 'application/octet-stream');
    expect(ok.status).toBe(200);
    expect((await one('SELECT size FROM cf_files WHERE path = ?', '/public/images/uploads/moved-640.webp'))).toEqual({ size: 4 });
  });
  it('refuses to start on a database that already has customers', async () => {
    await newCustomer();
    expect((await call('POST', 'begin', {})).status).toBe(409);
  });
  it('exports an exact copy for the PC (read only), without the object\'s own bookkeeping tables', async () => {
    expect((await SELF.fetch(`${BASE}/api/_import/export/schema`)).status).toBe(404);
    const schema = await (await call('GET', 'export/schema')).json() as { objects: { type: string; name: string; tbl_name: string }[]; counts: Record<string, number>; migrations: string[] };
    const names = schema.objects.map((o) => o.tbl_name);
    expect(names).toContain('customers');
    expect(schema.objects.some((o) => o.type === 'trigger' && o.tbl_name === 'audit_logs')).toBe(true);
    expect(names.some((n) => n.startsWith('cf_') || n.startsWith('_cf_') || n.startsWith('__'))).toBe(false);
    expect(schema.migrations.length).toBe((gen as { list: unknown[] }).list.length); // every embedded migration (was a fixed number)
    let after = 0, got = 0;
    for (;;) {
      const page = await (await call('GET', `export/rows?table=settings&after=${after}&limit=7`)).json() as { rows: unknown[][]; last: number | null };
      if (!page.rows.length) break;
      got += page.rows.length; after = page.last!;
    }
    expect(got).toBe(schema.counts.settings);
    expect((await call('GET', 'export/rows?table=cf_files')).status).toBe(400);
    await call('PUT', 'file?path=' + encodeURIComponent('/data/payment-screenshots/x.png'), new Uint8Array([9, 8, 7]), TOKEN, 'application/octet-stream');
    const files = await (await call('GET', 'export/files')).json() as { files: { path: string; size: number }[] };
    expect(files.files).toContainEqual({ path: '/data/payment-screenshots/x.png', size: 3 });
    const bytes = new Uint8Array(await (await call('GET', 'export/file?path=' + encodeURIComponent('/data/payment-screenshots/x.png'))).arrayBuffer());
    expect([...bytes]).toEqual([9, 8, 7]);
    expect((await call('GET', 'export/file?path=' + encodeURIComponent('/public/index.html'))).status).toBe(404);
  });
});

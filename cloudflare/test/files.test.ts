// Files the app stores itself (payment screenshots, uploaded images, logos): kept in the Durable Object's SQLite and
// processed with the WebAssembly image shim (do/shim/sharp.js) instead of the native `sharp`.
import { beforeAll, describe, expect, it } from 'vitest';
import { SELF } from 'cloudflare:test';
import { BASE, Client, H, day, newCustomer, newStaff, one, png, size, sql } from './helpers';

let admin: Client;
beforeAll(async () => {
  admin = await newStaff('super_admin');
  expect((await admin.patch('/api/admin/payment-methods/bkash', { enabled: true, receiving_number: '01700000000' })).status).toBe(200);
});

const bytes = async (path: string, c?: Client) => {
  const r = c ? await SELF.fetch(BASE + path, { headers: { cookie: c.cookie(), 'x-forwarded-for': c.ip } }) : await SELF.fetch(BASE + path);
  return { status: r.status, type: r.headers.get('content-type') || '', body: new Uint8Array(await r.arrayBuffer()) };
};

describe('payment screenshots', () => {
  it('are validated, stored, and shown to staff only; a TrxID alone verifies nothing', async () => {
    const c = await newCustomer();
    const b = await c.post('/api/bookings', { activity: 'football', date: day(6), start_minute: H(10), duration_minutes: 60 });
    expect(b.status).toBe(201);
    const ref = b.data.booking.reference;
    const fields = { method: 'bkash', amount: 500, trx_id: 'CF7K2M9QZ1', sender_number: '01711111111' };
    // no screenshot / not an image -> refused
    expect((await c.pay(`/api/bookings/${ref}/payments`, fields, null)).status).toBe(400);
    const junk = await c.pay(`/api/bookings/${ref}/payments`, fields, new TextEncoder().encode('this is not an image at all, just text'));
    expect(junk.status).toBe(400);
    expect(junk.data.error).toBe('bad_screenshot');
    // a real screenshot
    const r = await c.pay(`/api/bookings/${ref}/payments`, fields, await png(360, 640));
    expect(r.status, JSON.stringify(r.data)).toBe(201);
    expect(r.data.payment.status).toBe('pending_verification');
    const p = await one<{ id: number; screenshot_path: string; screenshot_mime: string; screenshot_width: number; screenshot_height: number }>(
      'SELECT id, screenshot_path, screenshot_mime, screenshot_width, screenshot_height FROM payments WHERE trx_id = ?', 'CF7K2M9QZ1');
    expect(p!.screenshot_path).toMatch(/^\d{4}\/\d{2}\/[0-9a-f]{32}\.(webp|png)$/);
    expect([p!.screenshot_width, p!.screenshot_height]).toEqual([360, 640]);
    expect(await one(`SELECT size FROM cf_files WHERE path LIKE ?`, '%' + p!.screenshot_path)).toBeTruthy();
    const bk = await one<{ booking_status: string }>('SELECT booking_status FROM bookings WHERE reference = ?', ref);
    expect(bk!.booking_status).toBe('pending'); // approval is a separate step
    // customer cannot open the admin screenshot; staff can
    expect((await c.get(`/api/admin/payments/${p!.id}/screenshot`)).status).toBe(404);
    const img = await bytes(`/api/admin/payments/${p!.id}/screenshot`, admin);
    expect(img.status).toBe(200);
    expect(img.type).toBe(p!.screenshot_mime);
    expect(size(img.body)).toEqual([360, 640]);
  });
});

describe('uploaded images', () => {
  it('are cropped and resized to WebP and served from the Durable Object', async () => {
    const r = await admin.req('POST', '/api/admin/uploads/image', await png(1000, 700), { 'x-aspect': '16:9' });
    expect(r.status).toBe(200);
    expect(r.data.src).toMatch(/^\/images\/uploads\/upload-[a-z0-9]+-[0-9a-f]{6}-\d+\.webp$/);
    const img = await bytes(r.data.src);
    expect(img.status).toBe(200);
    expect(img.type).toContain('image/webp');
    const [w, h] = size(img.body);
    expect(w).toBe(r.data.width);
    expect(Math.abs(w / h - 16 / 9)).toBeLessThan(0.02);
  });
  it('an unknown upload path is a 404', async () => {
    expect((await bytes('/images/uploads/upload-nothere-000000-640.webp')).status).toBe(404);
  });
});

describe('brand', () => {
  it('a new logo mark is stored and the app icons are made from it', async () => {
    const r = await admin.req('POST', '/api/admin/brand/upload/mark', await png(400, 400));
    expect(r.status).toBe(200);
    const svg = await bytes('/brand/logo-mark.svg');
    expect(svg.status).toBe(200);
    expect(new TextDecoder().decode(svg.body)).toContain('data:image/png;base64,');
    const icon = await bytes('/brand/icon-192.png');
    expect(icon.status).toBe(200);
    expect(size(icon.body)).toEqual([192, 192]);
    expect((await sql(`SELECT path FROM cf_files WHERE path LIKE '/public/brand/%'`)).length).toBeGreaterThanOrEqual(5);
  });
  it('theme colours and the web app manifest come from the database', async () => {
    const css = await SELF.fetch(`${BASE}/brand/theme.css`);
    expect(css.status).toBe(200);
    expect(await css.text()).toContain('--');
    const m = await SELF.fetch(`${BASE}/manifest.webmanifest`);
    expect(m.status).toBe(200);
    expect((await m.json() as { name: string }).name).toBeTruthy();
  });
});

describe('vouchers', () => {
  it('an approved booking gets a voucher PDF (own fonts + logo), only for its owner', async () => {
    const c = await newCustomer(), other = await newCustomer();
    const b = await c.post('/api/bookings', { activity: 'football', date: day(7), start_minute: H(11), duration_minutes: 60 });
    expect(b.status).toBe(201);
    const ref = b.data.booking.reference;
    const id = (await one<{ id: number }>('SELECT id FROM bookings WHERE reference = ?', ref))!.id;
    // v8.25 approval needs the verified advance: refused at ৳0, then the advance is recorded (SAMPLE cash) and approved
    expect((await admin.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status).toBe(409);
    expect((await admin.post(`/api/admin/bookings/${id}/payments`, { method: 'cash', amount: b.data.booking.advance })).status).toBe(201);
    expect((await admin.post(`/api/admin/bookings/${id}/status`, { to: 'approved' })).status).toBe(200);
    const pdf = await bytes(`/api/vouchers/${ref}/pdf`, c);
    expect(pdf.status).toBe(200);
    expect(pdf.type).toContain('application/pdf');
    const text = new TextDecoder('latin1').decode(pdf.body);
    expect(text.startsWith('%PDF-')).toBe(true);
    expect(text).toContain('/FontFile2'); // the embedded voucher font, not only Helvetica
    expect(text).toContain('/Subtype /Image'); // the logo
    expect((await bytes(`/api/vouchers/${ref}/pdf`, other)).status).toBe(404);
  });
});

describe('pages made by the app', () => {
  it('voucher check shows no details for an unknown code', async () => {
    const r = await SELF.fetch(`${BASE}/v/not-a-real-token`);
    expect(r.status).toBe(200);
    expect(await r.text()).toContain('Not a valid voucher');
  });
});

describe('live updates (/ws)', () => {
  it('needs a signed-in customer from this site, answers ping, and is limited to 8 sockets', async () => {
    const anon = await SELF.fetch(`${BASE}/ws`, { headers: { upgrade: 'websocket', origin: BASE } });
    expect(anon.status).toBe(401);
    const c = await newCustomer();
    const foreign = await SELF.fetch(`${BASE}/ws`, { headers: { upgrade: 'websocket', origin: 'https://evil.example', cookie: c.cookie() } });
    expect(foreign.status).toBe(401);
    const open = async () => {
      const r = await SELF.fetch(`${BASE}/ws`, { headers: { upgrade: 'websocket', origin: BASE, cookie: c.cookie() } });
      return r;
    };
    const r = await open();
    expect(r.status).toBe(101);
    const ws = r.webSocket!;
    const got: any[] = [];
    ws.accept();
    ws.addEventListener('message', (e) => got.push(JSON.parse(e.data as string)));
    ws.send(JSON.stringify({ type: 'ping' }));
    for (let i = 0; i < 50 && !got.some((m) => m.type === 'pong'); i++) await new Promise((x) => setTimeout(x, 20));
    expect(got[0].type).toBe('presence:list');
    expect(got.some((m) => m.type === 'pong')).toBe(true);
    const more = [];
    for (let i = 0; i < 7; i++) { const x = await open(); expect(x.status).toBe(101); x.webSocket!.accept(); more.push(x.webSocket!); }
    expect((await open()).status).toBe(429);
    for (const s of [ws, ...more]) s.close(1000);
  });
});

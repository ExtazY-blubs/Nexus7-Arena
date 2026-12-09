// v8.20 approved N7 logo on Cloudflare: brand files the site stored earlier (an older traced style) used to win over the
// built-in approved artwork for good, because the Durable Object never ran the brand start-up step. Now it does.
import { describe, expect, it } from 'vitest';
import { runInDurableObject, SELF } from 'cloudflare:test';
import { BASE, one, sql, stub } from './helpers';

const enc = (s: string) => new TextEncoder().encode(s);
async function storeFile(path: string, data: Uint8Array) {
  await sql('DELETE FROM cf_file_chunks WHERE path = ?', path);
  await sql('INSERT INTO cf_file_chunks(path, n, data) VALUES (?, 0, ?)', path, data);
  await sql('INSERT OR REPLACE INTO cf_files(path, size, mtime, chunks) VALUES (?, ?, ?, 1)', path, data.length, Date.now());
}
const pngWidth = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength).getUint32(16);

describe('brand files', () => {
  it('an older stored traced style switches to the approved artwork when the object starts', async () => {
    await storeFile('/public/brand/.variant', enc('shield'));
    await storeFile('/public/brand/icon-192.png', enc('old shield icon'));
    await sql("INSERT OR REPLACE INTO settings(key, value, updated_at) VALUES ('brand_logo_variant', ?, 0)", JSON.stringify('approved'));
    // restart the Durable Object (as a deploy does): the constructor runs the start-up steps again
    await runInDurableObject(stub(), (_i, state: DurableObjectState) => { try { state.abort('restart'); } catch { /* expected */ } }).catch(() => {});

    const info = await (await SELF.fetch(`${BASE}/api/public/info`)).json<any>();
    expect(info.brand.variant).toBe('approved');
    expect(info.brand.header).toMatchObject({ w: 1967, h: 478, base: '/brand/approved/header-on-' });
    const v = await one<{ data: ArrayBuffer }>("SELECT data FROM cf_file_chunks WHERE path = '/public/brand/.variant'");
    expect(new TextDecoder().decode(v!.data)).toBe('approved');

    const icon = await SELF.fetch(`${BASE}/brand/icon-192.png`);
    expect(icon.status).toBe(200);
    const b = new Uint8Array(await icon.arrayBuffer());
    expect([...b.slice(1, 4)].map((c) => String.fromCharCode(c)).join('')).toBe('PNG');
    expect(pngWidth(b)).toBe(192);
    const mask = await SELF.fetch(`${BASE}/brand/maskable-512.png`);
    expect(pngWidth(new Uint8Array(await mask.arrayBuffer()))).toBe(512); // built on a plain black canvas (sharp create)
  });
});

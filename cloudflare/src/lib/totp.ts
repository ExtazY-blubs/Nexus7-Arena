// Port of src/totp.js — RFC 6238 codes for optional staff two-factor sign-in (WebCrypto HMAC-SHA1).
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32(buf: Uint8Array): string {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s: string): Uint8Array {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out: number[] = [];
  for (const c of clean) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return new Uint8Array(out);
}
export const secret = () => base32(crypto.getRandomValues(new Uint8Array(20)));

export async function code(sec: string, counter: number): Promise<string> {
  const key = await crypto.subtle.importKey('raw', unbase32(sec), { name: 'HMAC', hash: 'SHA-1' }, false, ['sign']);
  const msg = new DataView(new ArrayBuffer(8));
  msg.setUint32(0, Math.floor(counter / 0x100000000)); msg.setUint32(4, counter >>> 0);
  const h = new Uint8Array(await crypto.subtle.sign('HMAC', key, msg.buffer));
  const o = h[h.length - 1] & 15;
  const n = ((h[o] & 0x7f) << 24) | (h[o + 1] << 16) | (h[o + 2] << 8) | h[o + 3];
  return String(n % 1e6).padStart(6, '0');
}

/** Accepts the current code and one step either side (clock drift). */
export async function verify(sec: string | null | undefined, token: unknown, now = Date.now()): Promise<boolean> {
  const t = Math.floor(now / 30000);
  const tok = String(token || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(tok) || !sec) return false;
  let ok = false;
  for (const d of [-1, 0, 1]) if ((await code(sec, t + d)) === tok) ok = true;
  return ok;
}
export const uri = (sec: string, account: string, issuer = 'Nexus7') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${sec}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;

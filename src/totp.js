'use strict';
// RFC 6238 time-based one-time passwords for optional staff two-factor authentication (Google Authenticator,
// Microsoft Authenticator, 2FAS, Aegis...). No third-party service involved.
const crypto = require('crypto');

const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function base32(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
function unbase32(s) {
  const clean = String(s).toUpperCase().replace(/[^A-Z2-7]/g, '');
  let bits = 0, value = 0; const out = [];
  for (const c of clean) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
const secret = () => base32(crypto.randomBytes(20));
function code(sec, counter) {
  const buf = Buffer.alloc(8); buf.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', unbase32(sec)).update(buf).digest();
  const o = h[h.length - 1] & 15;
  return String(((h.readUInt32BE(o) & 0x7fffffff) % 1e6)).padStart(6, '0');
}
/** Accepts the current code and one step either side (clock drift). */
function verify(sec, token, now = Date.now()) {
  const t = Math.floor(now / 30000);
  const tok = String(token || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(tok) || !sec) return false;
  return [-1, 0, 1].some((d) => crypto.timingSafeEqual(Buffer.from(code(sec, t + d)), Buffer.from(tok)));
}
const uri = (sec, account, issuer = 'Nexus7') => `otpauth://totp/${encodeURIComponent(issuer)}:${encodeURIComponent(account)}?secret=${sec}&issuer=${encodeURIComponent(issuer)}&digits=6&period=30`;

module.exports = { secret, verify, uri, code };

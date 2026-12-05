'use strict';
// Cloudflare replacement for the `web-push` package (src/push.js uses generateVAPIDKeys + sendNotification).
// Same key format and the same standards: RFC 8291 message encryption (aes128gcm) and RFC 8292 VAPID (ES256 JWT),
// done with the Workers' WebCrypto; the message goes out with fetch().
const nodeCrypto = require('node:crypto');

const b64u = (u8) => Buffer.from(u8).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64u = (s) => new Uint8Array(Buffer.from(String(s).replace(/-/g, '+').replace(/_/g, '/'), 'base64'));
const enc = (s) => new TextEncoder().encode(s);
const cat = (...parts) => { const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0)); let o = 0; for (const p of parts) { out.set(p, o); o += p.length; } return out; };
const subtle = () => globalThis.crypto.subtle;

/** { publicKey, privateKey } as base64url: 65-byte uncompressed P-256 point and 32-byte private scalar (as web-push). */
function generateVAPIDKeys() {
  const e = nodeCrypto.createECDH('prime256v1');
  e.generateKeys();
  const priv = e.getPrivateKey();
  const pad = new Uint8Array(32); pad.set(priv, 32 - priv.length);
  return { publicKey: b64u(e.getPublicKey()), privateKey: b64u(pad) };
}

async function hkdf(salt, ikm, info, bytes) {
  const key = await subtle().importKey('raw', ikm, 'HKDF', false, ['deriveBits']);
  return new Uint8Array(await subtle().deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, bytes * 8));
}

/** RFC 8291: encrypt `payload` for the subscription's keys. Returns the aes128gcm body. */
async function encrypt(payload, p256dh, authSecret, { salt = globalThis.crypto.getRandomValues(new Uint8Array(16)), local } = {}) {
  const uaPublic = fromB64u(p256dh), auth = fromB64u(authSecret);
  const pair = local || await subtle().generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const asPublic = new Uint8Array(await subtle().exportKey('raw', pair.publicKey));
  const peer = await subtle().importKey('raw', uaPublic, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const secret = new Uint8Array(await subtle().deriveBits({ name: 'ECDH', public: peer }, pair.privateKey, 256));
  const ikm = await hkdf(auth, secret, cat(enc('WebPush: info\0'), uaPublic, asPublic), 32);
  const cek = await hkdf(salt, ikm, enc('Content-Encoding: aes128gcm\0'), 16);
  const nonce = await hkdf(salt, ikm, enc('Content-Encoding: nonce\0'), 12);
  const key = await subtle().importKey('raw', cek, 'AES-GCM', false, ['encrypt']);
  const plain = cat(typeof payload === 'string' ? enc(payload) : new Uint8Array(payload), new Uint8Array([2])); // one record, no padding
  const cipher = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv: nonce }, key, plain));
  const rs = new Uint8Array(4); new DataView(rs.buffer).setUint32(0, 4096);
  return cat(salt, rs, new Uint8Array([asPublic.length]), asPublic, cipher);
}

/** RFC 8292: the VAPID Authorization header value for this push service. */
async function vapidHeader(endpoint, { subject, publicKey, privateKey }, expSeconds = 12 * 3600) {
  const pub = fromB64u(publicKey);
  const jwk = { kty: 'EC', crv: 'P-256', x: b64u(pub.slice(1, 33)), y: b64u(pub.slice(33, 65)), d: privateKey, ext: true };
  const key = await subtle().importKey('jwk', jwk, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const head = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + expSeconds, sub: subject })));
  const sig = new Uint8Array(await subtle().sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(`${head}.${body}`)));
  return `vapid t=${head}.${body}.${b64u(sig)}, k=${publicKey}`;
}

async function sendNotification(sub, payload, o = {}) {
  const v = o.vapidDetails;
  const res = await fetch(sub.endpoint, {
    method: 'POST',
    headers: {
      Authorization: await vapidHeader(sub.endpoint, v), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream',
      TTL: String(o.TTL ?? 3600), ...(o.urgency ? { Urgency: o.urgency } : {}), ...(o.topic ? { Topic: o.topic } : {}),
    },
    body: await encrypt(payload, sub.keys.p256dh, sub.keys.auth),
  });
  if (!res.ok) throw Object.assign(new Error(`push service answered ${res.status}`), { statusCode: res.status, body: await res.text().catch(() => '') });
  return { statusCode: res.status };
}

module.exports = { generateVAPIDKeys, sendNotification, encrypt, vapidHeader };

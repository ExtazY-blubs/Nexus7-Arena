/* v6.2 End-to-end encryption for player chat (browser and Node tests share this file).
   Model (multi-device, like modern secure messengers):
   - Every browser/device has its own key pairs, made on that device: ECDH P-256 (to receive) and ECDSA P-256 (to sign).
     The private keys are created NON-EXTRACTABLE and kept in this browser's IndexedDB — they never leave the device,
     so the server, staff and database tools cannot decrypt anything.
   - Each message: a fresh random AES-256-GCM key encrypts the content; that key is wrapped for every device of the
     recipient AND of the sender (so the sender's other devices can read it too) using ECDH with a one-time key +
     HKDF-SHA-256 + AES-GCM. The whole envelope is signed with the sender device's ECDSA key.
   - Photos are encrypted on the device; only the ciphertext is uploaded. Their key travels inside the encrypted message.
   - A device added later cannot read older messages (by design — no key is ever stored on the server).
   - "Security code": a number made from both players' public signing keys; compare it in person to rule out a
     server that hands out fake keys. */
(function (root) {
  'use strict';
  const C = (typeof globalThis !== 'undefined' && globalThis.crypto) || root.crypto;
  const S = C.subtle;
  const te = new TextEncoder(), td = new TextDecoder();
  const b64 = (buf) => { const a = new Uint8Array(buf); let s = ''; for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const unb64 = (s) => { const p = String(s).replace(/-/g, '+').replace(/_/g, '/'); const raw = atob(p + '='.repeat((4 - (p.length % 4)) % 4)); const a = new Uint8Array(raw.length); for (let i = 0; i < raw.length; i++) a[i] = raw.charCodeAt(i); return a; };
  const rnd = (n) => C.getRandomValues(new Uint8Array(n));
  const ECDH = { name: 'ECDH', namedCurve: 'P-256' }, ECDSA = { name: 'ECDSA', namedCurve: 'P-256' }, SIG = { name: 'ECDSA', hash: 'SHA-256' };
  const supported = () => !!(S && typeof S.deriveBits === 'function');

  /** New device identity. Private keys are non-extractable (cannot be read out, only used). */
  async function newDevice() {
    const ecdh = await S.generateKey(ECDH, false, ['deriveBits']);
    const sign = await S.generateKey(ECDSA, false, ['sign', 'verify']);
    return {
      device_id: b64(rnd(16)),
      ecdh_priv: ecdh.privateKey, sign_priv: sign.privateKey,
      ecdh_pub: b64(await S.exportKey('spki', ecdh.publicKey)), sign_pub: b64(await S.exportKey('spki', sign.publicKey)),
    };
  }
  // v7.5: public keys are imported once and reused (they are public; the cache lives in this page's memory only).
  // Opening a chat no longer repeats the same key import for every message.
  const pubCache = new Map();
  const memo = (k, f) => { if (!pubCache.has(k)) { const p = f().catch((e) => { pubCache.delete(k); throw e; }); pubCache.set(k, p); } return pubCache.get(k); };
  const impEcdh = (pub) => memo('e' + pub, () => S.importKey('spki', unb64(pub), ECDH, false, []));
  const impSign = (pub) => memo('s' + pub, () => S.importKey('spki', unb64(pub), ECDSA, false, ['verify']));
  async function kek(priv, pub, salt, deviceId) {
    const bits = await S.deriveBits({ name: 'ECDH', public: pub }, priv, 256);
    const hk = await S.importKey('raw', bits, 'HKDF', false, ['deriveKey']);
    return S.deriveKey({ name: 'HKDF', hash: 'SHA-256', salt, info: te.encode('nx7-e2ee-v1|' + deviceId) }, hk, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  const signedText = (e) => ['nx7e2ee', e.v, e.sd, e.eph, e.iv, e.ct, Object.keys(e.k).sort().map((d) => `${d}:${e.k[d][0]}:${e.k[d][1]}`).join(',')].join('|');

  /** Encrypt any JSON value for a list of devices [{device_id, ecdh_pub}]. me = this device. Returns the envelope. */
  async function seal(value, devices, me) {
    if (!devices.length) throw new Error('No device to encrypt for.');
    const mkRaw = rnd(32);
    const mk = await S.importKey('raw', mkRaw, 'AES-GCM', false, ['encrypt']);
    const iv = rnd(12);
    const ct = await S.encrypt({ name: 'AES-GCM', iv, additionalData: te.encode('nx7|' + me.device_id) }, mk, te.encode(JSON.stringify(value)));
    const eph = await S.generateKey(ECDH, true, ['deriveBits']);
    const ephRaw = await S.exportKey('spki', eph.publicKey);
    const env = { v: 1, sd: me.device_id, eph: b64(ephRaw), iv: b64(iv), ct: b64(ct), k: {} };
    for (const d of devices) {
      const key = await kek(eph.privateKey, await impEcdh(d.ecdh_pub), new Uint8Array(ephRaw), d.device_id);
      const wiv = rnd(12);
      env.k[d.device_id] = [b64(wiv), b64(await S.encrypt({ name: 'AES-GCM', iv: wiv }, key, mkRaw))];
    }
    env.sig = b64(await S.sign(SIG, me.sign_priv, te.encode(signedText(env))));
    return env;
  }
  /** Decrypt an envelope on this device. signPubOf(deviceId) returns the sender device's signing key (from the key list). */
  async function open(env, me, signPubOf) {
    if (!env || env.v !== 1) throw new Error('Unknown message format.');
    const pub = await signPubOf(env.sd);
    if (!pub) throw new Error('Unknown sender device.');
    const ok = await S.verify(SIG, await impSign(pub), unb64(env.sig), te.encode(signedText(env)));
    if (!ok) throw new Error('Signature check failed.');
    const w = env.k[me.device_id];
    if (!w) { const e = new Error('Not encrypted for this device.'); e.code = 'not_for_device'; throw e; }
    const key = await kek(me.ecdh_priv, await impEcdh(env.eph), unb64(env.eph), me.device_id);
    const mkRaw = await S.decrypt({ name: 'AES-GCM', iv: unb64(w[0]) }, key, unb64(w[1]));
    const mk = await S.importKey('raw', mkRaw, 'AES-GCM', false, ['decrypt']);
    const pt = await S.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: te.encode('nx7|' + env.sd) }, mk, unb64(env.ct));
    return JSON.parse(td.decode(pt));
  }
  /** Photos / files: encrypt bytes with a new key; the key goes inside the (encrypted) message. */
  async function sealBytes(bytes) {
    const raw = rnd(32), iv = rnd(12);
    const key = await S.importKey('raw', raw, 'AES-GCM', false, ['encrypt']);
    return { data: new Uint8Array(await S.encrypt({ name: 'AES-GCM', iv }, key, bytes)), key: b64(raw), iv: b64(iv) };
  }
  async function openBytes(data, keyB64, ivB64) {
    const key = await S.importKey('raw', unb64(keyB64), 'AES-GCM', false, ['decrypt']);
    return new Uint8Array(await S.decrypt({ name: 'AES-GCM', iv: unb64(ivB64) }, key, data));
  }
  /** Security code both players see: 12 groups of 5 digits from both players' signing keys (order-independent). */
  async function securityCode(keysA, keysB) {
    const side = (ks) => ks.slice().sort().join('.');
    const [x, y] = [side(keysA), side(keysB)].sort();
    const h = new Uint8Array(await S.digest('SHA-256', te.encode('nx7-safety|' + x + '|' + y)));
    let out = [];
    for (let i = 0; i < 12; i++) { const n = ((h[i * 2] << 8) | h[i * 2 + 1]) % 100000; out.push(String(n).padStart(5, '0')); }
    return out.join(' ');
  }

  // ---------------------------------------------------------------- browser key store (IndexedDB, per player)
  function idb() {
    return new Promise((ok, bad) => {
      const r = indexedDB.open('nx7-e2ee', 1);
      r.onupgradeneeded = () => r.result.createObjectStore('keys');
      r.onsuccess = () => ok(r.result); r.onerror = () => bad(r.error);
    });
  }
  async function idbGet(k) { const d = await idb(); return new Promise((ok, bad) => { const q = d.transaction('keys').objectStore('keys').get(k); q.onsuccess = () => ok(q.result || null); q.onerror = () => bad(q.error); }); }
  async function idbPut(k, v) { const d = await idb(); return new Promise((ok, bad) => { const tx = d.transaction('keys', 'readwrite'); tx.objectStore('keys').put(v, k); tx.oncomplete = () => ok(); tx.onerror = () => bad(tx.error); }); }
  /** This device's identity for a player: loaded, or made once and kept (CryptoKey objects stay non-extractable). */
  async function deviceFor(customerId) {
    const k = 'device:' + customerId;
    let d = await idbGet(k);
    if (!d) { d = await newDevice(); await idbPut(k, d); }
    return d;
  }

  const api = { supported, newDevice, seal, open, sealBytes, openBytes, securityCode, deviceFor, b64, unb64 };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.NX7E2EE = api;
})(typeof window !== 'undefined' ? window : globalThis);

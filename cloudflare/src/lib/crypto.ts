// Web Crypto helpers (no Node APIs): random tokens, HMAC signing, constant-time compare, password verification.

const enc = new TextEncoder();

export function b64url(bytes: ArrayBuffer | Uint8Array): string {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Same as Node's randomToken(bytes): base64url of `bytes` random bytes. */
export function randomToken(bytes = 32): string {
  return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

const keyCache = new Map<string, Promise<CryptoKey>>();
function hmacKey(secret: string): Promise<CryptoKey> {
  let k = keyCache.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keyCache.set(secret, k);
  }
  return k;
}

/** HMAC-SHA256(secret, message) as base64url — identical output to Node's createHmac(...).digest('base64url'). */
export async function hmac(secret: string, message: string): Promise<string> {
  return b64url(await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(message)));
}

/** Constant-time string comparison. */
export function safeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return d === 0;
}

export async function sha256Hex(s: string): Promise<string> {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...h].map((x) => x.toString(16).padStart(2, '0')).join('');
}

/**
 * Passwords. Stored hashes are "<bcrypt>|pbkdf2-sha256$<iterations>$<salt b64>$<key b64>" (Node v8.6+).
 * bcrypt is too slow for the Workers Free CPU limit, so only the PBKDF2 part is checked here (native Web Crypto).
 * Returns null when the account has no PBKDF2 part yet (signed up before v8.6 and never signed in since) — the caller
 * then offers the e-mail reset instead of a password check.
 */
export async function verifyPassword(password: string, stored: string | null | undefined): Promise<boolean | null> {
  const part = String(stored || '').split('|').find((p) => p.startsWith('pbkdf2-sha256$'));
  if (!part) return null;
  const [, iter, saltB64, keyB64] = part.split('$');
  const iterations = Number(iter);
  if (!Number.isInteger(iterations) || iterations < 1000 || iterations > 100000) return false; // Workers caps PBKDF2 at 100k
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: fromB64(saltB64), iterations }, key, 256);
  let s = '';
  for (const x of new Uint8Array(bits)) s += String.fromCharCode(x);
  return safeEqual(btoa(s), keyB64);
}

export const PBKDF2_ITERATIONS = 30000;

/** New password hash in the Workers format (no bcrypt part: the Node version is no longer the live site by then). */
export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  const b64 = (u: Uint8Array) => { let s = ''; for (const x of u) s += String.fromCharCode(x); return btoa(s); };
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${b64(salt)}$${b64(new Uint8Array(bits))}`;
}

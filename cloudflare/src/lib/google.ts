// Port of src/googleAuth.js — "Continue with Google" for customers, checked with Google's tokeninfo endpoint
// (issuer, audience = our Client ID, verified email, expiry). Off until the owner saves a Google OAuth Client ID.
import { fail } from './http';
import * as settings from './settings';

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);
export const clientId = async (db: D1Database) => String((await settings.get<string>(db, 'google_client_id')) || '').trim();
export const enabled = async (db: D1Database) => /\.apps\.googleusercontent\.com$/.test(await clientId(db));

type Info = { iss?: string; aud?: string; exp?: string; email_verified?: string | boolean; email?: string; sub?: string; name?: string; given_name?: string; picture?: string };

export async function verify(db: D1Database, credential: unknown, fetchImpl: typeof fetch = fetch) {
  if (!(await enabled(db))) fail(409, 'google_off', 'Google sign-in is not set up for this venue yet.');
  const tok = String(credential || '');
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok) || tok.length > 4096) fail(400, 'google_bad_token', 'Google sign-in failed. Please try again.');
  let info: Info = {};
  let ok = false;
  try {
    const r = await fetchImpl('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok), { signal: AbortSignal.timeout(8000) });
    info = await r.json();
    ok = r.ok;
  } catch {
    fail(503, 'google_unreachable', 'Could not reach Google to confirm the sign-in. Check the internet connection and try again.');
  }
  const cid = await clientId(db);
  if (!ok || !ISSUERS.has(String(info.iss)) || info.aud !== cid || +String(info.exp) < Math.floor(Date.now() / 1000) || String(info.email_verified) !== 'true' || !info.email) {
    fail(401, 'google_bad_token', 'Google sign-in failed. Please try again.');
  }
  const email = String(info.email);
  return { sub: String(info.sub), email: email.toLowerCase(), name: String(info.name || info.given_name || email.split('@')[0]).slice(0, 80), picture: info.picture || null };
}

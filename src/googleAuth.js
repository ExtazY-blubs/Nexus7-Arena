'use strict';
// "Continue with Google" for customers (the AI Studio site used Firebase Google sign-in; this needs no Firebase).
// The browser gets an ID token from Google Identity Services; the server checks it with Google's tokeninfo endpoint
// (issuer, audience = our Client ID, verified email, expiry) before signing the customer in. Off until the owner adds a
// Google OAuth Client ID in Admin > Security & Settings > General settings.
const settings = require('./settings');
const { fail } = require('./util');

const ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

function clientId() { return String(settings.get('google_client_id') || '').trim(); }
const enabled = () => /\.apps\.googleusercontent\.com$/.test(clientId());

/** Verify a Google ID token. Returns { sub, email, name, picture }. `fetchImpl` is injectable for tests. */
async function verify(credential, { fetchImpl = fetch } = {}) {
  if (!enabled()) fail(409, 'google_off', 'Google sign-in is not set up for this venue yet.');
  const tok = String(credential || '');
  if (!/^[\w-]+\.[\w-]+\.[\w-]+$/.test(tok) || tok.length > 4096) fail(400, 'google_bad_token', 'Google sign-in failed. Please try again.');
  let info;
  try {
    const r = await fetchImpl('https://oauth2.googleapis.com/tokeninfo?id_token=' + encodeURIComponent(tok), { signal: AbortSignal.timeout(8000) });
    info = await r.json();
    if (!r.ok) fail(401, 'google_bad_token', 'Google sign-in failed. Please try again.');
  } catch (e) {
    if (e.status) throw e;
    fail(503, 'google_unreachable', 'Could not reach Google to confirm the sign-in. Check the internet connection and try again.');
  }
  const now = Math.floor(Date.now() / 1000);
  if (!ISSUERS.has(info.iss) || info.aud !== clientId() || +info.exp < now || String(info.email_verified) !== 'true' || !info.email) {
    fail(401, 'google_bad_token', 'Google sign-in failed. Please try again.');
  }
  return { sub: String(info.sub), email: String(info.email).toLowerCase(), name: String(info.name || info.given_name || info.email.split('@')[0]).slice(0, 80), picture: info.picture || null };
}

module.exports = { enabled, clientId, verify };

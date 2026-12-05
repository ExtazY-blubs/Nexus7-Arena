'use strict';
// Cloudflare replacement for src/realtime.js: the same /ws protocol and rules, on the Durable Object's hibernatable
// WebSockets (the object can sleep while sockets stay open, so idle connections cost no compute time).
//  - only same-origin pages, signed in with the customer session cookie; at most 8 sockets per customer
//  - incoming frames: max 4 KB, 20 per 5 s per socket, only "chat:typing" (to a friend) and "ping"
// index.js calls bind(ctx) once and routes /ws upgrades and the WebSocket events here.
const db = require('./db.js');
const config = require('./config.js');

let ctx = null;
const tag = (id) => `c:${id}`;
const socketsOf = (id) => (ctx ? ctx.getWebSockets(tag(id)) : []);
const isOnline = (id) => socketsOf(id).length > 0;

function send(ws, type, data) { try { ws.send(JSON.stringify({ type, data })); } catch { /* closed */ } }
function toCustomer(id, type, data) { for (const ws of socketsOf(id)) send(ws, type, data); }
function disconnect(id) { for (const ws of socketsOf(id)) { try { ws.close(4001, 'signed out'); } catch { /* closed */ } } }
const friendsOf = (id) => require('../../../src/social').friendIds(id);
function presence(id, online) { for (const f of friendsOf(id)) toCustomer(f, 'presence:update', { id, online }); }

function parseCookies(h) {
  const out = {};
  for (const part of String(h || '').split(';')) { const i = part.indexOf('='); if (i > 0) { try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch { /* bad cookie */ } } }
  return out;
}
function sameOrigin(request) {
  const origin = request.headers.get('origin');
  if (!origin) return false;
  try {
    const o = new URL(origin);
    const host = request.headers.get('x-forwarded-host') || new URL(request.url).host;
    return o.host === host || (config.publicBaseUrl && origin === new URL(config.publicBaseUrl).origin);
  } catch { return false; }
}

/** GET /ws with Upgrade: websocket. */
function upgrade(request) {
  if ((request.headers.get('upgrade') || '').toLowerCase() !== 'websocket') return new Response('Expected a WebSocket', { status: 426 });
  let cust = null;
  if (sameOrigin(request)) {
    const s = require('../../../src/auth').loadSession({ cookies: parseCookies(request.headers.get('cookie')) }, 'customer');
    const c = s && db.get().prepare('SELECT id, status FROM customers WHERE id = ?').get(s.subject_id);
    cust = c && c.status === 'active' ? c : null;
  }
  if (!cust) return new Response('Unauthorized', { status: 401 });
  if (socketsOf(cust.id).length >= 8) return new Response('Too Many Requests', { status: 429 });
  const first = !isOnline(cust.id);
  const [client, server] = Object.values(new WebSocketPair());
  ctx.acceptWebSocket(server, [tag(cust.id)]);
  server.serializeAttachment({ customerId: cust.id, budget: 20, refill: Date.now() });
  send(server, 'presence:list', { online: friendsOf(cust.id).filter(isOnline) });
  if (first) presence(cust.id, true);
  try { require('../../../src/social').deliverPending(cust.id); } catch { /* best effort */ }
  return new Response(null, { status: 101, webSocket: client });
}

function message(ws, raw) {
  const a = ws.deserializeAttachment() || {};
  if (typeof raw !== 'string' || raw.length > 4096) return;
  const now = Date.now();
  if (now - (a.refill || 0) >= 5000) { a.budget = 20; a.refill = now; }
  if (--a.budget < 0) { ws.serializeAttachment(a); return; }
  ws.serializeAttachment(a);
  let m; try { m = JSON.parse(raw); } catch { return; }
  if (!m || typeof m !== 'object') return;
  if (m.type === 'chat:typing') {
    const to = Number(m.to);
    if (Number.isInteger(to) && require('../../../src/social').areFriends(a.customerId, to)) toCustomer(to, 'chat:typing', { from: a.customerId });
  } else if (m.type === 'ping') send(ws, 'pong', { at: db.now() });
}

function closed(ws) {
  const a = ws.deserializeAttachment() || {};
  if (!a.customerId) return;
  // the closing socket can still be listed while its close runs
  if (!socketsOf(a.customerId).some((s) => s !== ws && s.readyState === 1)) {
    presence(a.customerId, false);
    try { require('../../../src/social').touchLastSeen(a.customerId); } catch { /* best effort */ }
  }
}

module.exports = { bind: (c) => { ctx = c; }, upgrade, message, closed, attach: () => null, toCustomer, isOnline, disconnect };

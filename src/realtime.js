'use strict';
// v6.0 realtime: one WebSocket per open customer tab at /ws, signed in with the same HttpOnly session cookie.
// Pushes chat messages, typing, read receipts, friend requests, online/offline of friends and new notifications,
// so pages update without refreshing. Everything also works without it (the pages fall back to fetching).
// Security: only same-origin pages may connect (blocks cross-site WebSocket hijacking); one session = one customer;
// incoming frames are small, typed and rate limited; nothing a client sends is trusted beyond "typing to friend X".
const { WebSocketServer } = require('ws');
const db = require('./db');
const config = require('./config');

const sockets = new Map(); // customerId -> Set<ws>
let wss = null;
const attached = new WeakSet();
let timers = null;

const isOnline = (id) => (sockets.get(id)?.size || 0) > 0;
function send(ws, type, data) { if (ws.readyState === 1) { try { ws.send(JSON.stringify({ type, data })); } catch { /* closed */ } } }
function toCustomer(id, type, data) { for (const ws of sockets.get(id) || []) send(ws, type, data); }

function parseCookies(h) {
  const out = {};
  for (const part of String(h || '').split(';')) { const i = part.indexOf('='); if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); }
  return out;
}
function customerFromRequest(req) {
  const s = require('./auth').loadSession({ cookies: parseCookies(req.headers.cookie) }, 'customer');
  if (!s) return null;
  const c = db.get().prepare(`SELECT id, status FROM customers WHERE id = ?`).get(s.subject_id);
  return c && c.status === 'active' ? c : null;
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  try {
    const o = new URL(origin);
    const host = req.headers['x-forwarded-host'] || req.headers.host;
    return o.host === host || (config.publicBaseUrl && origin === new URL(config.publicBaseUrl).origin);
  } catch { return false; }
}

function friendsOf(id) { return require('./social').friendIds(id); }
function presence(id, online) { for (const f of friendsOf(id)) toCustomer(f, 'presence:update', { id, online }); }

function attach(server) {
  if (attached.has(server)) return wss;
  attached.add(server);
  if (!wss) wss = new WebSocketServer({ noServer: true, maxPayload: 4096, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    let url;
    try { url = new URL(req.url, 'http://x'); } catch { socket.destroy(); return; }
    if (url.pathname !== '/ws') return; // not ours (leave it alone)
    const cust = sameOrigin(req) ? customerFromRequest(req) : null;
    if (!cust) { socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    if ((sockets.get(cust.id)?.size || 0) >= 8) { socket.write('HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\n\r\n'); socket.destroy(); return; }
    wss.handleUpgrade(req, socket, head, (ws) => {
      ws.customerId = cust.id; ws.alive = true; ws.budget = 20;
      const first = !isOnline(cust.id);
      if (!sockets.has(cust.id)) sockets.set(cust.id, new Set());
      sockets.get(cust.id).add(ws);
      send(ws, 'presence:list', { online: friendsOf(cust.id).filter(isOnline) });
      if (first) presence(cust.id, true);
      try { require('./social').deliverPending(cust.id); } catch { /* best effort */ }
      ws.on('pong', () => { ws.alive = true; });
      ws.on('message', (raw) => {
        if (--ws.budget < 0) return; // refilled every 5 s
        let m; try { m = JSON.parse(String(raw)); } catch { return; }
        if (!m || typeof m !== 'object') return;
        if (m.type === 'chat:typing') {
          const to = Number(m.to);
          if (Number.isInteger(to) && require('./social').areFriends(cust.id, to)) toCustomer(to, 'chat:typing', { from: cust.id });
        } else if (m.type === 'ping') send(ws, 'pong', { at: db.now() });
      });
      ws.on('close', () => {
        const set = sockets.get(cust.id);
        if (set) { set.delete(ws); if (!set.size) { sockets.delete(cust.id); presence(cust.id, false); try { require('./social').touchLastSeen(cust.id); } catch { /* best effort */ } } }
      });
      ws.on('error', () => {});
    });
  });
  // Drop dead connections (phones that went to sleep) and refill the per-socket message budget (one set of timers).
  if (!timers) {
    const beat = setInterval(() => {
      for (const set of sockets.values()) for (const ws of set) {
        if (!ws.alive) { ws.terminate(); continue; }
        ws.alive = false; try { ws.ping(); } catch { /* closed */ }
      }
    }, 25000);
    const refill = setInterval(() => { for (const set of sockets.values()) for (const ws of set) ws.budget = 20; }, 5000);
    beat.unref(); refill.unref(); timers = [beat, refill];
  }
  server.on('close', () => { for (const set of sockets.values()) for (const ws of set) ws.terminate(); });
  return wss;
}

/** Sign-out everywhere: close this customer's sockets. */
function disconnect(id) { for (const ws of sockets.get(id) || []) ws.close(4001, 'signed out'); }

module.exports = { attach, toCustomer, isOnline, disconnect };

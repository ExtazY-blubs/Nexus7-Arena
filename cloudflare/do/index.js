// Nexus7 API Worker. All data lives in ONE SQLite-backed Durable Object ("main"): every request runs there, one at a
// time, with real transactions — the same guarantees the Node version has with better-sqlite3 + BEGIN IMMEDIATE.
// The Pages Function (functions/[[path]].ts) forwards /api/*, /admin*, /staff-login and /manage-* here.
import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import http from 'node:http';
import dbShim from './shim/db.js';
import config from './shim/config.js';
import migrate from './shim/migrate.js';
import sharp from './shim/sharp.js';
import realtime from './shim/realtime.js';
import smtp from './shim/smtp.js';
import { connect } from 'cloudflare:sockets';
import importer from './import.js';
import resvgWasm from '@resvg/resvg-wasm/index_bg.wasm';

const PORT = 8787;
let handler = null;
let runMaintenance = null;

export class NexusDB extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    config.load(env);
    dbShim.install(ctx.storage);
    realtime.bind(ctx);
    smtp.setConnect(connect);
    ctx.blockConcurrencyWhile(async () => {
      await sharp.init(resvgWasm);
      migrate();
      if (!handler) {
        const { createApp, runMaintenance: rm } = require('./app.js');
        runMaintenance = rm;
        http.createServer(createApp()).listen(PORT);
        handler = httpServerHandler({ port: PORT });
      }
      // same start-up step as the PC server, on every start: brand files follow the chosen logo style (v8.20: the approved
      // N7 artwork replaces an older traced style once; uploaded logos are never touched; nothing to do = a few reads)
      try { await require('../../src/brand').ensure(); } catch (e) { console.error('brand files:', e.message); }
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 60_000);
    });
  }

  async fetch(request) {
    const path = new URL(request.url).pathname;
    if (path === '/ws') return realtime.upgrade(request);
    if (path.startsWith('/api/_import/')) return importer.handle(request, this.env, this.ctx);
    // Cloudflare compresses responses at the edge; the app must not compress them a second time
    const h = new Headers(request.headers);
    h.delete('accept-encoding');
    return handler.fetch(new Request(request, { headers: h }), this.env, this.ctx);
  }

  // live updates (/ws): hibernatable WebSockets, see shim/realtime.js
  webSocketMessage(ws, msg) { realtime.message(ws, msg); }
  webSocketClose(ws, code) { realtime.closed(ws); try { ws.close(code === 1005 || code === 1006 ? 1000 : code); } catch { /* closed */ } }
  webSocketError(ws) { realtime.closed(ws); }

  async alarm() {
    await this.ctx.storage.setAlarm(Date.now() + 60_000);
    try { await runMaintenance(); } catch (e) { console.error('maintenance', e && e.message); }
  }
}

/** Only the Pages project calls this Worker (service binding); it has no public route (workers_dev = false). */
export default {
  fetch(request, env) {
    return env.NEXUS_DB.get(env.NEXUS_DB.idFromName('main')).fetch(request);
  },
};

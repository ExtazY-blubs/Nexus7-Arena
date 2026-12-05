// Nexus7 API Worker. All data lives in ONE SQLite-backed Durable Object ("main"): every request runs there, one at a
// time, with real transactions — the same guarantees the Node version has with better-sqlite3 + BEGIN IMMEDIATE.
// The Pages Function (functions/[[path]].ts) forwards /api/*, /admin*, /staff-login and /manage-* here.
import { DurableObject } from 'cloudflare:workers';
import { httpServerHandler } from 'cloudflare:node';
import http from 'node:http';
import dbShim from './shim/db.js';
import config from './shim/config.js';
import migrate from './shim/migrate.js';

const PORT = 8787;
let handler = null;
let runMaintenance = null;

export class NexusDB extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    config.load(env);
    dbShim.install(ctx.storage);
    ctx.blockConcurrencyWhile(async () => {
      migrate();
      if (!handler) {
        const { createApp, runMaintenance: rm } = require('./app.js');
        runMaintenance = rm;
        http.createServer(createApp()).listen(PORT);
        handler = httpServerHandler({ port: PORT });
      }
      if (!(await ctx.storage.getAlarm())) await ctx.storage.setAlarm(Date.now() + 60_000);
    });
  }

  fetch(request) { return handler.fetch(request, this.env, this.ctx); }

  async alarm() {
    try { runMaintenance(); } finally { await this.ctx.storage.setAlarm(Date.now() + 60_000); }
  }
}

/** Only the Pages project calls this Worker (service binding); it has no public route (workers_dev = false). */
export default {
  fetch(request, env) {
    return env.NEXUS_DB.get(env.NEXUS_DB.idFromName('main')).fetch(request);
  },
};

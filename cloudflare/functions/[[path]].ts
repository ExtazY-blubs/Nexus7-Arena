// Cloudflare Pages Functions entry: the paths listed in dist/_routes.json (/api/*, /admin*, /staff-login, /manage-*) go to the Hono app (same origin as the site, so cookies,
// CSRF and the Android wrapper work unchanged). Static files never reach this function (dist/_routes.json, written by tools/build-site.mjs).
import { handle } from 'hono/cloudflare-pages';
import { app } from '../src/app';

export const onRequest = handle(app);

// Cloudflare Pages Functions entry: every /api/* request goes to the Hono app (same origin as the site, so cookies,
// CSRF and the Android wrapper work unchanged). Static files never reach this function (see public _routes.json).
import { handle } from 'hono/cloudflare-pages';
import { app } from '../../src/app';

export const onRequest = handle(app);

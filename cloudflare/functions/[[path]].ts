// Cloudflare Pages Function (Hono): the only code that runs on the Pages side. _routes.json sends just /api/*, /admin*,
// /staff-login and /manage-* here; everything else is a free static file.
// It forwards the request to the API Worker (service binding API -> Durable Object with the database) and, when the API
// answers with X-NX7-Asset (an admin page that passed the hidden-admin gate, or the 404 page), serves that static file
// with the API's status and headers.
import { Hono } from 'hono';
import { handle } from 'hono/cloudflare-pages';
import { proxy, type ProxyEnv } from '../src/proxy';

const app = new Hono<{ Bindings: ProxyEnv }>();
app.all('*', (c) => proxy(c.req.raw, c.env));

export const onRequest = handle(app);

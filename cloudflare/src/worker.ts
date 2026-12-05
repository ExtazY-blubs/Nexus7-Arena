// Worker entry (used by tests and by `wrangler dev`). On Cloudflare Pages the same app runs through functions/api/[[path]].ts.
import { app } from './app';
import type { Env } from './env';

export default {
  fetch: (req: Request, env: Env, ctx: ExecutionContext) => app.fetch(req, env, ctx),
} satisfies ExportedHandler<Env>;

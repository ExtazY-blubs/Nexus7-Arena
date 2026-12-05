// Same error contract as the Node version (src/util.js HttpError + the Express error handler in server.js):
// every API error is JSON { error: <code>, message, ...extra } with the given HTTP status.
import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

export class HttpError extends Error {
  constructor(public status: number, public code: string, message?: string, public extra?: Record<string, unknown>) {
    super(message || code);
  }
}

export function fail(status: number, code: string, message?: string, extra?: Record<string, unknown>): never {
  throw new HttpError(status, code, message, extra);
}

export function errorResponse(err: unknown, c: Context): Response {
  if (err instanceof HttpError) {
    if (err.status === 429 && err.extra?.retry_after) c.header('Retry-After', String(err.extra.retry_after));
    return c.json({ error: err.code, message: err.message, ...(err.extra || {}) }, err.status as ContentfulStatusCode);
  }
  if (err instanceof SyntaxError) return c.json({ error: 'bad_json', message: 'Invalid request.' }, 400);
  console.error(new Date().toISOString(), c.req.method, c.req.path, err);
  return c.json({ error: 'server_error', message: 'Something went wrong. Please try again.' }, 500);
}

export const notFound = (c: Context) => c.json({ error: 'not_found', message: 'Not found.' }, 404);

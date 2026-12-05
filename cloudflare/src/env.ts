/** Bindings and secrets of the Nexus7 Worker / Pages Functions (see wrangler.toml; secrets via `wrangler secret put`). */
export interface Env {
  DB: D1Database;
  FILES: R2Bucket;
  /** HMAC key for CSRF tokens and signed values — a long random secret, never in code. */
  SESSION_SECRET: string;
  /** Secret path of the hidden admin (optional; generated and stored in settings when missing, like the Node version). */
  ADMIN_PATH?: string;
  /** "production" on the live site; "test" in Vitest. */
  ENVIRONMENT?: string;
}

/** Per-request values shared by middleware and handlers. */
export interface Vars {
  cookies: Record<string, string>;
  /** Set-Cookie values collected during the request (appended to the response by the cookie middleware). */
  setCookies: string[];
  secure: boolean;
}

export type AppEnv = { Bindings: Env; Variables: Vars };

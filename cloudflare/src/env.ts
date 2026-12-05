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
  /** Static files of the site (Cloudflare Pages); absent in Worker tests. */
  ASSETS?: Fetcher;
}

/** Per-request values shared by middleware and handlers. */
export interface Vars {
  cookies: Record<string, string>;
  /** Set-Cookie values collected during the request (appended to the response by the cookie middleware). */
  setCookies: string[];
  secure: boolean;
  customer?: Record<string, unknown> & { id: number; status: string };
  customerSession?: import('./lib/auth').Session;
  staff?: import('./lib/permissions').StaffRow;
  staffSession?: import('./lib/auth').Session;
  guestSession?: import('./lib/auth').Session;
  perms?: Set<string>;
}

export type AppEnv = { Bindings: Env; Variables: Vars };

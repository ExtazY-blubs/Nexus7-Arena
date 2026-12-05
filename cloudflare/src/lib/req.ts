// Small request helpers shared by the route files.
import type { Context } from 'hono';
import type { AppEnv } from '../env';

export type Body = Record<string, unknown>;
export const isTest = (c: Context<AppEnv>) => c.env.ENVIRONMENT === 'test';
/** Background work (e-mail sending); null where no execution context exists. */
export const ctxOf = (c: Context<AppEnv>) => { try { return c.executionCtx; } catch { return null; } };
/** JSON body as an object ({} when missing or not JSON — like express.json + req.body || {}). */
export const body = async (c: Context<AppEnv>): Promise<Body> => { try { const b = await c.req.json(); return b && typeof b === 'object' ? b : {}; } catch { return {}; } };
export const isUnique = (e: unknown) => /UNIQUE constraint failed/i.test(String((e as Error)?.message || e));

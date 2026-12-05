// Every test file starts from the real schema (migrations) + the default rows of a fresh install (seed.sql).
import { applyD1Migrations, env } from 'cloudflare:test';
import { beforeAll } from 'vitest';

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
      FILES: R2Bucket;
      SESSION_SECRET: string;
      TEST_MIGRATIONS: { name: string; queries: string[] }[];
      TEST_SEED: string;
    }
  }
}

beforeAll(async () => {
  await applyD1Migrations(env.DB, env.TEST_MIGRATIONS);
  const seeded = await env.DB.prepare('SELECT COUNT(*) n FROM roles').first<{ n: number }>();
  if (!seeded?.n) {
    const stmts = env.TEST_SEED.split(/;\n(?=INSERT|PRAGMA)/).map((s: string) => s.trim().replace(/;$/, ''));
    const lines = stmts.map((s: string) => s.split('\n').filter((l: string) => !l.startsWith('--')).join('\n').trim())
      .filter((s: string) => s && !s.startsWith('PRAGMA'));
    for (let i = 0; i < lines.length; i += 50) await env.DB.batch(lines.slice(i, i + 50).map((s) => env.DB.prepare(s)));
  }
});

import { cloudflareTest } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

// Tests run the real API Worker bundle (dist-worker/index.js, built by `npm run build:worker`) in local workerd:
// Durable Object + SQLite + R2 all local; nothing touches Cloudflare.
export default defineConfig({
  plugins: [cloudflareTest({ wrangler: { configPath: './wrangler.test.toml' } })],
  test: { testTimeout: 30000, include: ['test/**/*.test.ts'] },
});

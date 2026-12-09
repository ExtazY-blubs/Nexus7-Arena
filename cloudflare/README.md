# Nexus7 Arena on Cloudflare (work in progress)

The zero-cost version: Cloudflare **Pages** (site + one Hono Function) → **API Worker** → **SQLite Durable Object** (database
and the shared Node app) + **R2** (private files) + **Brevo** (e-mail). Plan and audit: `../docs/cloudflare-migration/`.
**The live site is still the Node version** (repo root) until the final phase; nothing here affects it.

Why a Durable Object and not D1 (owner's decision, 2026-12-05): the Node app uses 59 real transactions (booking overlap
checks, payments, refunds). D1 has no interactive transactions; a SQLite Durable Object does (`transactionSync`), so the
same tested Node code (`../src`) runs inside it unchanged, behind a small better-sqlite3-compatible shim.

| Path | What |
|---|---|
| `functions/[[path]].ts`, `src/proxy.ts` | Pages Function (Hono): forwards `/api/*`, `/admin*`, `/staff-login`, `/manage-*` to the API Worker; serves gated admin pages as static files |
| `do/index.js` | API Worker + `NexusDB` Durable Object: runs the Express app (`../src`) with `cloudflare:node`, maintenance alarm every 60 s |
| `do/app.js` | the Express app as in `../server.js`, without the Node-only parts (file serving, listening) |
| `do/shim/` | `db.js` (better-sqlite3 API over the Durable Object's SQLite), `config.js` (settings from Worker secrets), `migrate.js` |
| `migrations/0001_schema.sql`, `seed.sql` | schema snapshot generated from `../db/migrations` (new database = snapshot + later migrations) |
| `tools/build-worker.mjs` | bundles `do/` + `../src` with esbuild into `dist-worker/` (not committed) |
| `wrangler.toml` / `wrangler.api.toml` / `wrangler.test.toml` | Pages project / API Worker / tests |
| `test/` | Vitest inside the real Workers runtime |

## Commands (in this folder)
```
npm install
npm run build:worker  # regenerate the schema snapshot and bundle the API Worker
npm run build         # static site into dist/
npm test              # Workers-runtime tests (needs build:worker first)
npm run typecheck
```

## Migration log
| Date | Phase | Done | Tests |
|---|---|---|---|
| 2026-12-05 | 1–3 | Audit + plans (`docs/cloudflare-migration/`) | — |
| 2026-12-05 | 4 | Node v8.6: dual password hash (bcrypt + PBKDF2) at every login | `tests/cfhash.test.js` 2/2 |
| 2026-12-05 | 4 | Skeleton: Hono app, D1 schema from the Node migrations, settings (generated defaults), CSRF, cookies, error contract, password verify (Node-made hash verified in workerd), `/api/csrf`, `/api/public/reviews`, `/api/_cf/health`; Pages Functions bundle builds (92 KB) | Vitest 11/11, tsc clean |
| 2026-12-05 | 5 | Sessions (hashed tokens in D1), guards, permissions, hidden admin gate (`/manage-…` secret address, `/staff-login`, 404 otherwise), static site build (`npm run build` → `dist/`, `_routes.json`) | Vitest gate 6/6 |
| 2026-12-05 | 5 | Customer auth `/api/auth/*` (register + picture code, login, Google, logout, me, password, forgot/reset, verify, guest start/verify/quick/end, link guest bookings); staff auth `/api/admin/auth/*` (login + 2FA, logout, me, forgot/reset, invitations). Single-use captcha / human-check / OTP / reset links / invites use conditional D1 statements (no in-memory state). E-mail: outbox only — reported `not_configured` until Brevo is set up and tested (Phase 9). Accounts with only an old bcrypt hash get `password_reset_required` | Vitest 34/34, tsc clean |

Verified on local D1 (Miniflare/workerd): all 29 append-only triggers created, UPDATE/DELETE on `audit_logs` refused,
foreign keys enforced, partial unique indexes created. Still to verify on a real D1 database in Phase 13.

| Date | Phase | Done | Tests |
|---|---|---|---|
| 2026-12-05 | 6 | **Switched D1 → SQLite Durable Object** (owner's choice). The D1 TypeScript ports (phases 4–5) were removed (still in git history); the Node app now runs inside the Durable Object: shim, schema snapshot, bundle (2.6 MB), Pages proxy, maintenance alarm. Passwords on Cloudflare: new hashes PBKDF2 only; old bcrypt-only hashes still sign in and get the PBKDF2 part | Vitest 10/10 (schema, append-only, register/login, hidden admin 404, old bcrypt login, booking overlap, 6 parallel bookings → 1 wins, alarm expiry, proxy), tsc clean, Node `tests/cfhash.test.js` 2/2 |
| 2026-12-05/08 | 7–11 | Files in the Durable Object (no R2), WebAssembly image processing, voucher PDF, web push, live WebSockets, Gmail SMTP over Cloudflare sockets, one-time data move (`scripts/move-to-cloudflare.js` + token-protected import door), two-way switch (`npm run go-cloud` / `npm run go-pc`), GitHub Actions deploys every passing push to `main` | Vitest + Node tests in CI |
| 2026-12-09 | 12 | **Live check of the deployed site** (`https://nexus7-98r.pages.dev`, read-only): every page, API, CSP, hidden admin 404s, CSRF refusal pass. Found: the Durable Object never ran the brand start-up step, so logo files it stored earlier beat the new approved logo. Fixed in v8.20.1 (`brand.ensure()` on every object start, approved PNGs embedded, `sharp({create})` in the image shim); verified live afterwards | Vitest 26/26 (new `test/brand.test.ts`), Node 6/6, tsc clean |

Pages answers `/page.html` with a 308 to `/page` (Cloudflare's clean URLs); query strings are kept, so booking links work.

## Still to do (owner steps — they need your Cloudflare dashboard or the PC with today's data)
1. **Move the data once** (PC → Cloudflare). Set a long random import token on Cloudflare
   (`cd cloudflare && npx wrangler secret put IMPORT_TOKEN -c wrangler.api.toml`), then on the PC run
   `node scripts/move-to-cloudflare.js https://nexus7-98r.pages.dev` with the same token in `NX7_IMPORT_TOKEN`
   (never on the command line or in chat). Afterwards delete the token (`npx wrangler secret delete IMPORT_TOKEN -c wrangler.api.toml`).
2. **Check the moved site** as staff: bookings, payments (history unchanged), customers, photos, logo.
3. **Go live**: Pages project → Custom domains → add the venue domain (+ `www`), after removing the old tunnel DNS record.
   Then stop the PC site (or keep it as the fallback: `npm run go-pc` brings everything back).
4. E-mail, push and payments: only claim they work after a real test message / payment on the live domain.

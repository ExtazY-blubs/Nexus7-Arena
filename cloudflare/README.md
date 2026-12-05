# Nexus7 Arena on Cloudflare (work in progress)

The zero-cost version: Cloudflare **Pages** (site) + **Pages Functions / Workers with Hono** (`/api`) + **D1** (database) +
**R2** (private files) + **Brevo** (e-mail). Plan and audit: `../docs/cloudflare-migration/`.
**The live site is still the Node version** (repo root) until the final phase; nothing here affects it.

| Path | What |
|---|---|
| `src/app.ts` | Hono app: global middleware (cookies, security headers, CSRF, no-store, JSON errors) + ported routes |
| `src/lib/` | ports of the Node modules (`settings`, `crypto`/passwords, `csrf`, `cookies`, `db`, `http`) |
| `src/generated/` | generated from the Node source (`npm run schema`) — never edit |
| `functions/api/[[path]].ts` | Pages Functions entry (same origin as the site) |
| `migrations/0001_schema.sql` | D1 schema, generated from `../db/migrations` (80 tables, 64 indexes, 29 triggers) |
| `seed.sql` | default rows of a fresh install (tests / empty installs only) |
| `test/` | Vitest inside the real Workers runtime (local D1/R2) |

## Commands (in this folder)
```
npm install
npm run schema      # regenerate migrations/0001_schema.sql, seed.sql, src/generated/* from the Node source
npm test            # Workers-runtime tests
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

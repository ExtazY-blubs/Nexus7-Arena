# DEPLOYMENT_PLAN — Cloudflare Pages + Workers (Hono) + D1 + R2 + Brevo, own domain, no PC

> **Update 2026-12-05 (owner's decision):** the database is a **SQLite Durable Object** instead of D1. D1 has no
> interactive transactions and the app relies on 59 of them (bookings, payments, refunds); the Durable Object's SQLite has
> them, so the tested Node code runs inside it unchanged. Where this document says D1, read "the Durable Object's SQLite
> database" (same SQL, same schema; data import goes through an admin-only import endpoint instead of `wrangler d1`).
> See `cloudflare/README.md`.

## 1. Architecture (same origin)

```
nexus7arena.com ──▶ Cloudflare Pages project "nexus7"
                     ├─ static: public/ (HTML, CSS, JS, images, sw.js, manifest)      ← free static requests
                     └─ /api/*, /admin*, /v/*, /bg/* ──▶ Pages Functions (Hono app)   ← counted Worker requests
                                                           bindings: DB (D1), FILES (R2), RT (Durable Object)
Worker "nexus7-cron"  ── Cron Triggers ──▶ same D1 + R2 (cleanup, e-mail queue, expiry, nightly, backups)
Worker "nexus7-rt"    ── Durable Object (hibernating WebSockets) for chat/live board   [if approved]
Brevo API             ◀── e-mail queue (cron) · R2 private bucket "nexus7-files"
```
**Why the API stays on the same domain** (not `api.nexus7arena.com`): today's frontend calls relative `/api/...`, the session
cookie is HttpOnly + SameSite, CSRF uses the same origin and the Android wrapper loads one address. Same origin keeps all of
that unchanged and needs no CORS. `www.` redirects to the apex. An `api.` subdomain can be added later if ever needed.
The hidden admin (`/admin`) is served by a Function so it still answers 404 without the secret.

## 2. Repository layout (new code beside the old; nothing deleted)

```
cloudflare/
  functions/[[path]].ts      Hono app mounted by Pages Functions
  src/routes/*.ts            one file per today's route file (public, auth, customer, admin*, sms)
  src/lib/*.ts               db, auth, permissions, pricing, reservations, payments, … (ports of src/*.js)
  cron/                      nexus7-cron Worker (wrangler.toml with crons)
  rt/                        Durable Object Worker (optional)
  migrations/0001_*.sql      D1 schema
  tools/sqlite-to-d1.mjs     one-time data migration + verify report
  test/                      Vitest (workers pool) + concurrency tests
  wrangler.toml              names + binding IDs only (no secrets)
public/                      unchanged frontend (+ browser OCR, compression, PDF modules)
.github/workflows/deploy.yml build → test → wrangler pages deploy / deploy cron worker / d1 migrations apply
```

## 3. One-time setup (owner, ~1 hour, browser only except step 7)

1. **Cloudflare account** (free) — the domain is already on Cloudflare DNS (used by the tunnel today). If not: add the site,
   then set the two Cloudflare nameservers at the domain seller.
2. **D1**: Dashboard → Storage & Databases → D1 → Create `nexus7-db`.
3. **R2**: R2 → enable (free plan asks for a payment method on some accounts — nothing is charged inside the free allowance;
   **owner to confirm acceptable**) → Create bucket `nexus7-files`, **no public access**.
4. **API token for GitHub Actions**: My Profile → API Tokens → template "Edit Cloudflare Workers" + D1 + Pages edit →
   save it in GitHub → repo Settings → Secrets → Actions as `CLOUDFLARE_API_TOKEN` (+ `CLOUDFLARE_ACCOUNT_ID`).
   Never in code, chat or zip.
5. **Secrets** (Pages project → Settings → Variables → *Encrypt*): `SESSION_SECRET`, `ADMIN_PATH`, `SMS_WEBHOOK_TOKEN`,
   `BREVO_API_KEY`, `VAPID_PRIVATE_KEY`, bKash keys (only when bKash gives them).
6. **Brevo**: free account → Senders & Domains → add `nexus7arena.com` → add the DKIM/SPF (TXT) records it shows into
   Cloudflare DNS → verify → create API key → step 5.
7. **Data move (the only step needing the PC that holds today's data, once)**: stop the old site (maintenance), run
   `node cloudflare/tools/sqlite-to-d1.mjs` → it imports into D1/R2 and prints the verify report (must show 0 mismatches).
8. **Custom domain**: Pages project → Custom domains → `nexus7arena.com` (+ `www`). Remove the old tunnel DNS record first.
9. Open the site → sign in as Super Admin → run the production checklist (§7).

## 4. Updates (replaces the GitHub self-updater)

Every push to `main` → GitHub Actions: install → **tests** → `wrangler d1 migrations apply --remote` → deploy Pages +
cron Worker. Failed tests = no deploy. Rollback: Pages → Deployments → *Rollback* to any earlier deployment (one click);
D1 Time Travel for data. Versions/tags/VERSIONS.md rules of CLAUDE.md stay.

## 5. Scheduled jobs (Cron Triggers, idempotent, logged)

| Schedule | Jobs |
|---|---|
| every 5 min | expire unpaid holds, auto-complete, gate session sweep, notification automations, e-mail queue (Brevo, ≤ quota), push batch |
| hourly | recurring sweep, loyalty expiry, session/rate-limit cleanup, expired chat |
| daily 02:05 Dhaka (20:05 UTC) | nightly check, **30-day screenshot deletion from R2** (batches, retry next night, `payment_cleanup_runs` log), weekly export (Sunday) |

Today some of these run every minute; 5 minutes is the trade-off for the request/CPU budget (holds expire up to 5 min later).

## 6. Backup & restore

- **D1 Time Travel**: restore to any minute of the last 7 days (dashboard or `wrangler d1 time-travel restore`).
- **Weekly export**: cron Worker dumps tables in chunks to `backups/<date>/*.sql.gz` in the **private** R2 bucket, plus an
  R2 object inventory (key, size, sha256) and a manifest with row counts → integrity check on restore.
- **Owner copy**: Admin → Backups → download the latest export (permission `backups.manage`), keep it on a phone/Drive.
- **Restore**: into a **new** D1 database first, verify counts, then switch the binding — production data is never
  overwritten without explicit confirmation.
- Never to GitHub (the repository is public).

## 7. Testing plan (nothing marked passed unless executed)

1. Vitest in the Workers runtime (`@cloudflare/vitest-pool-workers`, local D1/R2): every route group, permissions,
   concurrency (last-slot race, duplicate TrxID race), triggers on D1, migrations up from empty, data-migration round-trip
   with `counts.json` equality.
2. Existing Playwright e2e (flow, payshot, gate, pwa, a11y, contrast, perf) against `wrangler pages dev` locally.
3. Preview deployment on a `*.pages.dev` address with test data (SAMPLE labelled) → owner tests on the phone/Android.
4. Measured on the real free account: CPU ms per route (Workers analytics) — especially login (§3 HOSTING_COMPATIBILITY),
   push, reports.
5. Production cut-over only after 1–4 pass; FEATURE_PRESERVATION_REPORT.md lists every feature with its test.

## 8. Phases (each = build → test that part → release → zip, per CLAUDE.md)

| # | Phase | Output |
|---|---|---|
| 1–3 | Audit, feature/API inventory, DB plan | **this set of documents** |
| 4 | Cloudflare project skeleton, Hono app, D1 schema, CI | v9.0-alpha1 |
| 5–6 | Auth (+ hashing decision), public + customer API, bookings/reservations on D1 with concurrency tests | alpha2 |
| 7–8 | Payments: browser compression + OCR, R2 upload, staff OCR verification, cleanup cron | alpha3 |
| 9 | Brevo queue, vouchers (browser PDF), notifications, push, realtime DO | alpha4 |
| 10–11 | Admin API (227 routes), shop/POS, tournaments, community, reports, backups, security pass | beta |
| 12–14 | Full tests, preview deploy, owner verification on phone + Android | rc |
| 15–16 | Controlled production migration, FEATURE_PRESERVATION_REPORT, FINAL_DEPLOYMENT_REPORT | **v9.0** |

Estimated effort: about **8–10 work sessions**. The Node version (v8.x) stays the live site until phase 15.

## 9. Owner decisions needed before Phase 4

1. Password hashing: option **A** (PBKDF2 + dual-hash window + e-mail reset)? (HOSTING_COMPATIBILITY §3)
2. Browser OCR with **staff-side verification** for the "Agent Verified" badge?
3. Realtime through a **Durable Object** (fallback: 30–60 s polling)?
4. Keep payment/audit history **append-only** (no admin deletion), as CLAUDE.md says?
5. Some Cloudflare accounts ask for a card to enable R2 even on the free plan — acceptable (nothing charged inside free allowance)?
6. The one-time data move needs the PC that holds today's data for about an hour — OK?

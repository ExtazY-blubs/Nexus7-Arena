# HOSTING_COMPATIBILITY — what fits the free tiers, what does not, and the safe alternative

> **Update 2026-12-05 (owner's decision):** the database is a **SQLite Durable Object** instead of D1. D1 has no
> interactive transactions and the app relies on 59 of them (bookings, payments, refunds); the Durable Object's SQLite has
> them, so the tested Node code runs inside it unchanged. Where this document says D1, read "the Durable Object's SQLite
> database" (same SQL, same schema; data import goes through an admin-only import endpoint instead of `wrangler d1`).
> See `cloudflare/README.md`.

Free-tier numbers below are the published allowances as known at the time of writing (Dec 2026). **Providers change them —
re-check the Cloudflare and Brevo dashboards before go-live.** Nothing here is unlimited, and "zero cost" holds only while
usage stays inside these allowances. Billing is never enabled by this project.

## 1. Free allowances used

| Service | Free allowance (check current) | Nexus7 use |
|---|---|---|
| Workers / Pages Functions | 100,000 requests/day · **10 ms CPU per request** · 128 MB memory · 50 subrequests/request · 3 MB bundle | every `/api` call |
| Pages static assets | static file requests are not counted as Worker requests; 500 builds/month | HTML/CSS/JS/images/PWA |
| Cron Triggers | a few per account (5 on Free) · each run has the same CPU limit | 3 schedules (see §5) |
| D1 | 5 M rows read/day · 100 k rows written/day · 500 MB per database · 5 GB total · Time Travel (7 days on Free) | all data (today's DB is < 1 MB of sample data) |
| R2 | 10 GB-month storage · 1 M Class A (write) / 10 M Class B (read) operations per month · no egress fee | screenshots (deleted after 30 days), photos, chat files, backups |
| Durable Objects (SQLite-backed) | available on Workers Free with daily request/duration limits | realtime WebSockets (optional) |
| Brevo | 300 e-mails/day | OTP, booking/voucher e-mails, staff alerts |
| Turnstile | free | human check |

## 2. Compatibility matrix

| Need | Fits? | How |
|---|---|---|
| Static site, PWA, Android wrapper | ✅ | Pages; same domain, same paths |
| JSON API (359 routes) | ✅ with care | Hono; small handlers; pagination; no full-table scans (indexes exist) |
| Database | ✅ | D1 (SQLite) — §3 of DATABASE_MIGRATION_PLAN for transactions |
| Private files | ✅ | R2 private bucket; served only through permission-checked routes |
| OCR | ✅ in browser | tesseract.js WASM on the customer's / staff's device |
| Image compression | ✅ in browser | canvas → WebP/JPEG ≈ 50 % smaller, OCR checked on the result before upload |
| E-mail | ✅ ≤ 300/day | Brevo API, queued in D1 |
| Cron jobs | ✅ | Cron Triggers on a small separate Worker (Pages Functions have no cron) |
| Password hashing | ❌ **as today** | §3 |
| PDF generation (pdfkit) | ❌ in Worker | browser-side PDF |
| Realtime WebSockets | ⚠️ | Durable Object hibernation; else slow polling |
| Web Push | ⚠️ | WebCrypto; CPU per push to be measured; sent in small Cron batches |
| Big CSV/JSON exports, reports | ⚠️ | paginated / streamed in chunks |
| Git self-updater, PC launchers, LAN, Cloudflare Tunnel | ❌ not needed | GitHub Actions deploy; cloud is always on |
| Shared-hosting OCR-off mode | not needed | — |

## 3. Blocker: password hashing vs 10 ms CPU

Measured in this workspace: **bcrypt cost 12 verify = 257 ms CPU, cost 10 = 64 ms.** The Workers Free limit is 10 ms per
request, so today's hashes cannot be checked there. Options (owner decides):

| Option | Security | Effect |
|---|---|---|
| **A. PBKDF2-SHA256 via WebCrypto (native code)** + dual-hash window before cut-over + e-mail reset for the rest | good (iteration count tuned to the measured CPU budget on the real free plan) | recommended; must be measured on a real free account in Phase 13 |
| B. Lower-cost hash to fit 10 ms | weaker | not recommended |
| C. Workers Paid ($5/month, 30 s CPU) keeps bcrypt | same as today | violates the zero-cost rule — only if the owner chooses it |

If option A still exceeds the budget on the real account, login fails safely (error, no data change) and the report says
so; nothing is silently weakened.

## 4. Request budget (100,000/day)

Static files don't count; `/api` calls do. Rough daily estimate for one arena:
- customers: ~150 visits × ~25 API calls ≈ 3,750
- staff dashboards open ~14 h: with **WebSocket push** ≈ a few hundred calls; with **6-s polling** ≈ 8,400 per open screen
- Cron: 1-min schedule = 1,440 runs/day
So polling every 6 s on several screens would use a large part of the quota → realtime goes through a Durable Object;
the polling fallback becomes 30–60 s and stops when the tab is hidden. An admin **usage card** shows today's request count
(from Cloudflare's analytics API) and warns at 70 % / 90 %.

## 5. D1 write budget (100,000 rows/day)

Writes come from bookings, payments, notifications, sessions, rate limits and audit rows. To stay well inside:
- session "last seen" touched at most every 5 minutes (not every request);
- rate-limit counters only on sensitive routes (login, register, OTP, captcha, payment submit);
- cron jobs write only when something changed.

## 6. What happens when a limit is reached (never silent data loss)

| Limit hit | Behaviour |
|---|---|
| Worker requests/day | Cloudflare refuses new API calls until the daily reset → the site shows "Service busy, try again later"; nothing half-written (each write is one atomic statement/batch) |
| CPU per request | that request fails with an error; atomic writes mean no partial booking/payment |
| D1 writes/day | write refused → clear error; booking not created (customer told to retry later) |
| R2 storage | upload refused → payment not submitted, customer told; old screenshots still deleted after 30 days |
| Brevo 300/day | booking stays valid; e-mail stays **queued (quota-limited)** and is retried after the daily reset; voucher always in the customer's dashboard |

## 7. Free-tier backups are not enough on their own

D1 Time Travel restores the database to any point in the last 7 days (Free) — it does not protect against deleting the
database or the account. So a weekly scheduled export (DEPLOYMENT_PLAN §6) is kept in **private R2**, and the owner downloads
one copy now and then to keep outside Cloudflare.

# PROJECT_AUDIT — Nexus7 Arena v8.5.1 → Cloudflare (Pages + Workers/Hono + D1 + R2) + Brevo

Phase 1 of the zero-cost migration. **Read-only audit — no application code was changed.**
Supersedes the PHP/Laravel plan in `docs/php-migration/` (kept for history).
Companion documents: FEATURE_INVENTORY · DATABASE_MIGRATION_PLAN · API_MIGRATION_MAP · HOSTING_COMPATIBILITY · DEPLOYMENT_PLAN.

## 1. Measured size

| Area | Measured | Migration impact |
|---|---|---|
| Backend `server.js` + `src/` | 59 modules, ~11,700 lines (CommonJS, synchronous better-sqlite3) | Rewrite in TypeScript/Hono, **every query becomes async** |
| HTTP routes | **359** (Admin 227 · Customer `/api/me` 65 · Public 33 · Customer auth 17 · Staff auth 7 · SMS 1 · pages 9) | Same method/path/JSON — see API_MIGRATION_MAP |
| SQL | 886 `prepare()` calls in 47 files; **59 transaction blocks** (`db.immediate` / `.transaction`) in 20 files | Transactions must be redesigned (D1 has no interactive transactions) |
| Database | SQLite: 81 tables · 130 foreign keys · 117 indexes (12 partial) · **29 append-only triggers** · 1 BLOB column | D1 is SQLite → schema ports almost 1:1 |
| Frontend | 20 public pages + account + admin (5 JS modules); ~8,400 lines vanilla JS; PWA (manifest + `sw.js`) | Kept; served by Cloudflare Pages |
| Android | `android/` WebView wrapper; `setup.html` asks for the server address | Kept; no rebuild needed (same origin, same paths) |
| Tests | ~6,300 lines: 37 `node:test` files + 14 Playwright e2e scripts | Port to Vitest (`@cloudflare/vitest-pool-workers`); Playwright e2e reused |

## 2. Runtime dependencies (package.json)

| Package | Used for | On Cloudflare Free |
|---|---|---|
| express 5, helmet | HTTP server, headers | → **Hono** + own security-header middleware |
| better-sqlite3 | DB (sync) | → **D1** (async) |
| bcryptjs (cost 12) | password hashes | ❌ **blocker**: measured **257 ms CPU per verify** here vs **10 ms** Workers Free CPU limit → see HOSTING_COMPATIBILITY §3 |
| sharp | screenshot/photo resize + WebP, page backgrounds | → browser canvas (before upload); pre-generated variants |
| tesseract.js + @tesseract.js-data/eng | server OCR of bKash screenshots | → **browser** tesseract.js (WASM) |
| qrcode | voucher QR | → browser (or light SVG in Worker) |
| pdfkit | voucher / POS invoice PDF | ❌ too heavy for 10 ms CPU → **PDF made in the browser** |
| web-push | Web Push (VAPID, aes128gcm) | WebCrypto implementation; CPU per push must be measured |
| ws | WebSocket realtime (chat, live board) | → **Durable Object** with hibernating WebSockets (free plan: SQLite-backed DOs) or polling fallback |
| dotenv | env | → Wrangler vars + **secrets** |
| jsqr | QR scan fallback (browser) | unchanged |
| gsap, lenis, @fontsource/* | frontend motion/fonts | unchanged (static) |
| Node built-ins: net/tls (SMTP), zlib, child_process (updater), fs (uploads, backups, brand files) | | SMTP → **Brevo API**; zlib → Cloudflare compresses; child_process/fs → removed (R2, D1, GitHub Actions) |

## 3. Environment variables found

`PORT HOST NODE_ENV SESSION_SECRET PUBLIC_BASE_URL COOKIE_SECURE TRUST_PROXY DB_PATH BACKUP_DIR BACKUP_KEEP BACKUP_DAILY
BACKUP_COPY_DIR UPLOAD_DIR PAYMENT_SHOT_DIR ADMIN_PATH SMS_WEBHOOK_TOKEN STAFF_LOGIN_ALERT_EMAIL UPDATE_REPO UPDATE_BRANCH
UPDATE_EVERY_HOURS SHARED_HOSTING CRON_TOKEN` (+ bKash keys in `.env.example`).
On Cloudflare: secrets → `wrangler secret put` (SESSION_SECRET, ADMIN_PATH, SMS_WEBHOOK_TOKEN, BREVO_API_KEY, bKash keys,
VAPID private key); plain vars in `wrangler.toml`; path/dir/port/update/shared-hosting variables are no longer needed.

## 4. Background work found (all become Cron Triggers)

| Today | Interval | What |
|---|---|---|
| `runMaintenance()` (server.js) | 1 min | gate sweep, expire unpaid holds, auto-complete, notification automations, recurring sweep, session/rate-limit sweep, expired chat, updater |
| `discounts.expirePoints` | 6 h | loyalty points expiry |
| `nightly.runIfDue` | after 02:05 Dhaka | self-check, backup, 30-day screenshot cleanup (`paymentShots.sweep`) |
| `realtime.js` | 5 s heartbeats | WebSocket keep-alive (→ DO hibernation) |
| `updater.autoTick` | 1 h | git self-update (→ **replaced by GitHub Actions deploy**) |

## 5. Security mechanisms found (all must be kept)

HttpOnly session cookie + server session table · CSRF check on every `/api` write (`auth.csrfProtect`) · hidden admin
(404 without secret path / footer link) · staff password + optional TOTP 2FA · staff e-mail verification · role/permission
check on every admin route (213 routes carry an explicit permission) · customer queries scoped to own id · persistent rate
limits · picture captcha / Turnstile option · append-only triggers on payments, audit, stock, sales, refunds, reviews,
session events · payment verification ≠ booking approval · TrxID alone never verifies · server-side pricing and slot grid ·
Cache-Control no-store on the API.

## 6. Findings that change the design (details in HOSTING_COMPATIBILITY)

1. **bcrypt cannot run inside the 10 ms CPU limit** → existing password hashes need a migration window (dual-hash) + reset path.
2. **D1 has no interactive transactions** → the 59 read-check-write blocks become single conditional statements / `batch()`,
   or run inside one Durable Object that serialises writes.
3. **Same origin is required** to keep cookies, CSRF and Android unchanged → API served at `nexus7arena.com/api/*`
   (Pages Functions or a Worker route), not on `api.` subdomain by default.
4. **Polling costs requests** (100k/day) → realtime moves to a Durable Object WebSocket; polling only as slow fallback.
5. **Browser OCR is not trustworthy on its own** → customer-side pre-check + staff-side OCR on the stored screenshot.
6. **The GitHub repository is PUBLIC** → database exports, screenshots and secrets must never go to GitHub (not even Actions artifacts).
7. **Brief vs owner rule conflict**: brief allows "authorised admin deletion" of retained transaction records; CLAUDE.md says
   payment and audit history are **append-only**. Plan keeps append-only until the owner decides.

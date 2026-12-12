# Nexus7 Arena — v3.1 (installable app, merged with the AI Studio site)

> **Versions:** every release is tagged on GitHub — see [VERSIONS.md](VERSIONS.md) to download or go back to any earlier version.

Bilingual (English / বাংলা), installable web app (PWA) for one sports venue in Bangladesh: online booking for Football, Cricket,
Mini Bar Football, Badminton, 8-Ball Pool and Swimming, plus a complete admin panel (bookings, payments, recurring bookings,
vouchers, shop/POS, tournaments, player community, discounts & loyalty, finance, staff & roles, notifications, reports, security,
brand and media). Node.js + Express + SQLite. Runs on your own PC now and moves unchanged to a VPS later.

> **v3.0 merges your Google AI Studio site into this platform**: its venue content (facility texts, normal/peak/weekend
> rates, contact, payment accounts, menu, promo codes), loyalty tiers, Offers section, Continue with Google, code/database
> export, one-click "collect due" and its fonts — on top of everything already here. The original AI Studio source is kept
> unchanged in `reference/ai-studio/` (see its README for the feature map).

> **The site starts in TEST MODE.** Every page shows a banner telling people not to send money. Switch it off only in
> Admin → P. Security & Settings → General settings → "Online booking is live", after the go-live checklist (section 13).

Contents: 1 Install · 2 Run · 3 First Super Admin · 4 Sample data & reset · 5 Phones on the same Wi-Fi · 6 Cloudflare Tunnel ·
7 Backup & restore · 8 Change the logo, colours and photos · 9 Payments, SMS auto-match and messaging · 10 Tests · 11 Pages & menus ·
12 How it works · 13 Go-live checklist · 14 Upgrading from v1.x

---

## 1. Install

You need **Node.js 22 LTS or newer** (https://nodejs.org). Then, in a terminal inside this folder:

```bash
npm install
```

**One-click alternative:** double-click `start-windows.bat` (Windows) or run `./start-mac-linux.sh` (Mac/Linux). The first time it
installs packages, creates `.env` with a random secret, creates the database, asks you to create the first Super Admin and opens
http://localhost:3000. Every other time it just starts the server.

Manual setup (same result):

```bash
cp .env.example .env            # Windows: copy .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
#   paste the output into .env as SESSION_SECRET=...
npm run migrate                 # creates data/nexus7.db
```

## 2. Run

```bash
npm start
```

Open **http://localhost:3000** (public site). Staff — **the Super Admin included** — sign in with the footer **"Staff login"**
link (`/staff-login`); the address is also printed when the server starts and by `npm run create-admin`. Stop with `Ctrl+C`.

### Hidden admin panel (v8.22: one sign-in for every role)
- `/admin` and the whole admin API answer **"page not found"** to everyone, unless they opened the staff sign-in address in that
  browser or are already signed in as staff. Search engines are told not to index it.
- **Everyone uses the same sign-in**: the Super Admin, admins, managers and staff. There is no separate Super Admin address any
  more; an old `/manage-…` Super Admin bookmark simply forwards to the staff sign-in.
- Admin → P. Security & Settings → Security → **Staff sign-in address** shows it (copy button). Staff invitation and
  password-reset links already contain it.
- Want it private instead? Switch the footer link off in Admin → Settings (a private `/manage-…` address is generated and shown
  there), or set `STAFF_PATH=/your-secret-words` in `.env` / the Cloudflare Worker variables (8+ letters/numbers/dashes).
- This hides the door; the lock is still the staff password (plus optional 2-step sign-in, rate limits and permissions).

### Nightly self-check (every night at 02:05, Dhaka time)
While the server runs, it checks itself once a night just after 2 AM: database integrity, a verified backup (old ones pruned),
clean-up of expired sessions and codes, and a check that every logo, photo and page file is present. It never changes bookings,
payments or prices. The result appears in Admin → Notifications and Admin → P → **Backup & recovery** (with a **Run check now**
button). If the PC was asleep at 02:05, the check runs as soon as it wakes. Code upgrades are not installed automatically —
new versions are copied in by you (section 14), so nothing changes without your say.

### Start automatically when the PC restarts
```bash
npm run autostart:on       # start at boot/sign-in and restart by itself if it ever stops
npm run autostart:status
npm run autostart:off
```
Windows: or just double-click **`autostart-on-windows.bat`** once (and `autostart-off-windows.bat` to undo). It runs hidden in the
background from your Startup folder; logs go to `logs/server.log`. Mac: LaunchAgent (logs in `logs/server.log`).
Linux: systemd user service (`systemctl --user status nexus7`, logs `journalctl --user -u nexus7`). Keep the PC from sleeping if
customers should be able to book at night.

## 3. Create the first Super Admin

```bash
npm run create-admin
```

It asks for a username, full name and password (at least 12 characters; typed hidden, never stored in shell history).
For other roles: `npm run create-admin -- --username desk1 --name "Desk One" --role booking_staff`.
Built-in roles: `super_admin`, `admin`, `manager`, `accountant`, `booking_staff`, `sales_staff`, `viewer`. Super Admin can edit
every role's permissions and add new roles in Admin → M. Staff & Roles → Roles & permissions; staff can also be invited from there.
Optional two-step sign-in (authenticator app) is in Admin → your name → My account; Super Admin can make it required for admins.

## 4. Sample data and the one-command reset

To try every screen with realistic data:

```bash
npm run sample:reset     # backup -> wipe -> load SAMPLE data   (stop the server first)
```

Every sample record is flagged and shows a **Sample** tag (bookings, customers, staff, products, sales, tournaments, prices for
Mini Bar / Badminton / Pool / Swimming, a SAMPLE bKash/Nagad receiving number, expenses, reviews, a coupon `SAMPLE200`, …).
All sample sign-ins use the password **`Sample-Pass-2026`**:

| Where | Sign in with |
|---|---|
| Admin (secret link printed by `npm run sample:reset`) | `sample.owner` (Super Admin), `sample.admin`, `sample.manager`, `sample.accounts` (Accountant), `sample.desk` (Booking Staff), `sample.counter` (Sales Staff), `sample.viewer` |
| Customer `/login.html` | mobiles `01900000001` … `01900000006` (`…06` is a blocked sample account) |

**Before going live, remove all of it:**

```bash
npm run reset:clean      # backup -> wipe -> empty database
npm run create-admin     # your real Super Admin
```

Both commands ask you to type `RESET` (add `-- --yes` to skip) and always write a backup into `backups/` first.
Uploaded photos and logos (`public/images/uploads`, `public/brand`) are kept.

## 5. Phones and tablets on the same Wi-Fi

1. Keep `HOST=0.0.0.0` in `.env` (default).
2. Find the PC's address: Windows `ipconfig` (IPv4, e.g. `192.168.0.105`); Mac `ipconfig getifaddr en0`; Linux `hostname -I`.
3. On the phone open `http://192.168.0.105:3000`.
4. Windows: when the firewall asks, allow **Node.js** on *Private networks* (or Windows Security → Firewall → Allow an app).
   Mac: System Settings → Network → Firewall → allow `node`.
5. To install the app: Android Chrome → menu → *Install app*; iPhone Safari → Share → *Add to Home Screen*.
   (Browsers only offer installation over HTTPS or on localhost; use the Cloudflare Tunnel address for that.)

Plain `http` on Wi-Fi is fine for testing on your own private network only.

**Phone can't open it? Check in this order:**
1. **Firewall (most common, Windows):** double-click **`allow-phone-windows.bat`** once and click *Yes*. It allows only devices on your
   own network to reach the app's port.
2. **Right address:** use the first "Phone on same Wi-Fi" line in the server window (or scan its QR code). Addresses marked
   *virtual* (WSL, Hyper-V, VirtualBox, VPN…) never work from a phone. Type `http://` — not `https://`.
3. **Same network:** the phone must be on the same Wi-Fi as the PC — not mobile data, not a *guest* Wi-Fi, and turn off any VPN on the
   phone. Some routers block devices from seeing each other ("AP/client isolation") — switch it off in the router or use the main Wi-Fi.
4. **Quick test:** on the PC, open the same `http://192.168.x.x:3000` address. If it works on the PC but not the phone, it is the firewall
   or the router (steps 1 and 3). If it fails on the PC too, the server window is closed or `HOST` in `.env` is not `0.0.0.0`.
5. **Still stuck:** use the Cloudflare quick tunnel below — it works on any network, even mobile data.

## 6. Put it online with Cloudflare Tunnel (no router changes)

**Easiest:** double-click `go-online-windows.bat` (or `npm run online`) — it opens a free HTTPS address, sets
`PUBLIC_BASE_URL`, `COOKIE_SECURE` and `TRUST_PROXY` for you and prints a QR code. Free hosting options: see **HOSTING.md**.
Manual steps:

1. Install `cloudflared`: https://developers.cloudflare.com/cloudflare-one/connections/connect-networks/downloads/
2. Quick test address (changes every run): `cloudflared tunnel --url http://localhost:3000` → prints `https://something.trycloudflare.com`.
3. Permanent address on your domain (domain must use Cloudflare DNS):
   ```bash
   cloudflared tunnel login
   cloudflared tunnel create nexus7
   cloudflared tunnel route dns nexus7 book.yourdomain.com
   cloudflared tunnel run --url http://localhost:3000 nexus7
   ```
4. In `.env` set `PUBLIC_BASE_URL=https://book.yourdomain.com`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`, then restart `npm start`.
   (Voucher QR codes and emails use `PUBLIC_BASE_URL`.)

Moving to a VPS later: copy the folder (with `data/`, `.env`, `public/brand`, `public/images/uploads`), run `npm install`, start it
with a process manager (`pm2 start server.js --name nexus7`) behind Nginx/Caddy with HTTPS, and set the same three `.env` values.

## 7. Backup and restore

- Automatic: with `BACKUP_DAILY=true` the server writes a backup once a day into `backups/` and keeps the last `BACKUP_KEEP` (30).
- Manual: `npm run backup` (safe while the server runs), or Admin → P. Security & Settings → Backup & recovery → *Back up now* / download.
- Restore: stop the server, then `npm run restore -- backups/nexus7-YYYYMMDD-HHMMSS.db`, then `npm start`.
- Also copy `public/brand/` and `public/images/uploads/` (your logo and photos) and keep `.env` safe — it holds the session secret.
- Keep one copy off the PC (USB drive or cloud folder).
- **Automatic copy to Google Drive (v8.29)** — every day, database + payment screenshots + photos, on Cloudflare and on a PC; and a one-click restore on a new host. Setup and moving guide: [BACKUP-GOOGLE-DRIVE.md](BACKUP-GOOGLE-DRIVE.md).

## 8. Change the logo, colours and photos (no code)

**Logo.** Your Nexus7 logo is installed, traced to sharp vector files in four styles: **Shield** (default), **Circle**, **Hexagon** and
**Open frame** (`public/brand/variants/`). The live logo files are in one place, `public/brand/`: `logo-mark.svg`, `logo-lockup-dark.svg`,
`logo-lockup-light.svg`, `favicon.svg`, `favicon-32.png`, `icon-192.png`, `icon-512.png`, `maskable-512.png`, `apple-touch-icon.png`,
`share.png`. Every page, the PWA manifest and app icons, vouchers (PDF + screen), invoices and emails read from there.

Admin → P. Security & Settings → **Brand (logo & colours)**:
- **Logo style:** one click switches the whole site, vouchers and app icons between the four styles.
- **Upload** a different logo (mark, wide versions for dark and light backgrounds, favicon) if you ever replace it; app icons and the
  share image are regenerated automatically. Uploads are converted to images on the server (uploaded SVG code is never served).
- **Brand colours** with a live preview. *Reset to default Nexus7 logo* brings back the shield style.

**Photos: upload and it's changed.** Two ways, both without code:
1. **On the website itself:** sign in to `/admin/` as Super Admin (or any role with *media.manage*), then open the public site. An
   **Edit photos** button appears bottom-left. Tap it: every photo on the page gets a **Change photo** button, and a panel lists all photos on
   that page. Pick a file — it is cropped to the right shape automatically, saved as WebP in 3 sizes, and replaces the photo instantly for
   everyone. Visitors never see the button.
2. **Admin → Media (all images):** every picture slot (hero slides, facility cards, sections, about, backgrounds). **Upload & replace** =
   one click, auto-cropped; **Crop & replace** lets you choose the visible part; plus alt text (English/Bangla), *Restore stock* and
   *Use illustration*.

The current pictures are licensed **stock photos marked "Stock photo"** — they are not your venue. Product photos are set on each product
(H. Additional Items → Products), tournament banners on each tournament. Photo credits: `CREDITS.md`.

## 9. Payments, SMS auto-match and messaging

- **Rules that never change:** a TrxID alone never verifies a payment; *payment verified* and *booking approved* are separate steps;
  payment, refund, stock, loyalty and audit records are append-only; the server calculates every price.
- Payment methods (bKash, Nagad, Rocket, bank, cash at venue): Admin → E. Payment Management → Payment methods. Enter your real
  receiving numbers; a method with no number is hidden from customers.
- After a customer submits a TrxID the slot is locked as *Pending verification* (the 15-minute hold stops). Staff verify in
  **Payment verification**, or the SMS auto-match does it when switched on.
- **SMS auto-match** (OFF by default, built and tested with SAMPLE messages only): a forwarder app on the business phone posts each
  payment SMS to `POST /api/sms-webhook` with header `X-Nexus7-Token: <token>` (create the token in Admin → SMS Inbox → SMS settings;
  shown once, stored hashed). Body: `{"sender":"[sms_number]","message":"[sms_message]"}` (MacroDroid) or
  `{"sender":"%SMSRF","message":"%SMSRB"}` (Tasker). Use the Wi-Fi URL only on your private Wi-Fi; the Cloudflare Tunnel URL works
  anywhere. A payment is auto-verified only when TrxID, provider, exact amount, limit and payer number all match; otherwise it goes
  to *Needs review*. Paste two or three real messages per provider into *SMS settings → Test a message* and send them to your developer
  so the patterns in `config/sms-parsers.json` can be confirmed before you switch auto-match on.
- **SMS / email / WhatsApp to customers:** Admin → N. Notifications → Automated messages & providers. Until a provider is configured
  and its test succeeds, messages are recorded as **"not connected"** (shown honestly in the outbox) and customers only get in-app
  notifications. OTP codes need an SMS provider after go-live; in test mode the code is shown on screen.
- **Bot check for OTP:** built-in arithmetic question by default; Cloudflare Turnstile can be switched on in Security settings.

## 10. Tests

```bash
npm test          # 56 automated tests (API + database rules, concurrency with real parallel processes)
npm run test:flow # real-browser journeys: register → book → pay → (hidden) admin verifies & approves → voucher; guest OTP → book → track
npm run test:ui   # opens every page and admin menu item at 360, 768 and 1440 px and checks every link, image and script found
npm run test:perf     # smoothness: dropped frames + "animation gaps" while scrolling (phone with 4x slower CPU, and desktop)
npm run test:contrast # colour accuracy: every text colour vs. the real pixels behind it, WCAG AA, dark + light themes
npm run test:a11y     # accessibility: axe-core WCAG 2.1 A/AA + best-practice rules on 30 public, customer and admin pages
npm run test:all      # everything above
```

`npm test` covers overlap and concurrency (8 parallel processes), shared-turf rules (Football / Cricket / Mini Bar 01–02), pool boards,
badminton, swimming capacity, pricing (peak split, coupons, loyalty), role permissions (including editing roles), customer data isolation,
guest OTP tracking, manual payments, SMS matching (duplicates, races, mismatches), refunds (72-hour rule, one live refund), recurring
series, POS shifts and stock, tournaments, append-only ledgers, backup/restore and the sample reset. Each run uses a throw-away database.
`npm run test:ui` needs Playwright + Chromium (`npm i -D playwright && npx playwright install chromium` on a new machine).

## 11. Pages and menus

Public: `/` home · `/facilities.html` · `/facility.html?code=football` (each facility) · `/availability.html` live board ·
`/book.html` booking · `/booking.html?ref=…` booking & payment · `/voucher.html?ref=…` · `/track.html` guest tracking ·
`/login.html` (log in · register · forgot password · guest) · `/shop.html` · `/tournaments.html` · `/tournament.html?code=…` ·
`/community.html` · `/about.html` (contact, location, directions) · `/offline.html` · `/styleguide` (hidden design system).
Customer panel: `/account/` (dashboard, bookings, recurring, payments, vouchers, notifications, player profile, tournaments, loyalty,
profile, settings). Admin (hidden, via the secret link): menus A–P plus SMS Inbox, Media, Brand, Audit log, Backups, My account.

## 12. How it works (short)

- **One reservation mechanism:** online, guest, admin/phone/walk-in, recurring, tournament matches, maintenance and closures all reserve
  through one function inside a write-locked transaction (`BEGIN IMMEDIATE`). The shared turf has two halves (Mini Bar 01 and 02);
  Football and Cricket take both, Mini Bar takes one. Pool boards and the badminton court are single units; the pool has a capacity.
- **Business day 06:00–03:00:** a 1 AM slot belongs to the previous day's schedule, reports and cash drawer.
- **IDs:** `N7-BKG-YYYYMMDD-0001`, `N7-PAY-…`, `N7-VCH-…`, `N7-CUS-…`, `N7-INV-…`, `N7-TUR-…`, `N7-REC-…`, `N7-PUR-…`.
- **Security:** bcrypt passwords, server sessions, CSRF tokens, strict Content-Security-Policy, rate limits, permissions checked on the
  server for every admin call, audit log of every change, optional staff 2FA, customers only ever see their own records.

## 13. Go-live checklist

1. `npm run reset:clean` and create your real Super Admin (section 4). 2. Brand: upload your logo (section 8).
3. Media: replace stock photos with real ones. 4. Settings: business name, address, map location, phone, social links, opening hours.
5. Pricing for every facility (Mini Bar, Badminton, Pool and Swimming have no real rates yet). 6. Payment methods with your real numbers.
7. SMS/email provider configured and *Test* succeeded (needed for OTP after go-live). 8. Review the Bangla text with a native speaker.
9. HTTPS via Cloudflare Tunnel or VPS, `COOKIE_SECURE=true`. 10. Make a backup. 11. Bookmark the hidden admin link on staff devices (or generate a fresh one). 12. `npm run autostart:on`. 13. Then switch on "Online booking is live".

## 14. Upgrading from v1.x

Stop the server, back up `data/`, copy the new files over the old folder (keep `data/`, `.env`, `backups/`), then `npm install` and
`npm run migrate`. The migration keeps all bookings, payments and staff (old role `staff` becomes `booking_staff`; Half A/B become
Mini Bar 01/02). Guest tracking now uses a one-time code to the guest's mobile instead of the old PIN.

**Offline preview (no server):** open `standalone/index.html` by double-click. It holds static snapshots of the real v2 pages
(public site, customer panel, admin) rendered with SAMPLE data; nothing can be booked or paid there. Rebuild it with
`node scripts/build-preview.js` (needs Playwright).

## 15. Design & performance notes (v2.3)

- **Liquid glass, without lag.** Real background blur is used only on floating chrome (header, tab bar, drawer, sheets, toasts,
  chips over photos). Cards, tiles and buttons get the same glass look from translucent fills, a specular top edge and a soft
  pointer light, which cost nothing while scrolling. The ambient colour behind the glass is still (a moving layer under a blurred
  header forces the blur to be recalculated every frame).
- **Measured:** 0 % dropped frames on a phone with a 4× slower CPU and on desktop, on Home, Facilities, Book, Shop and Tournaments
  (`npm run test:perf`). Reveal-on-scroll can no longer leave empty areas after a fast flick or at the very bottom of a page.
- **Colours:** all 5,944 text runs on 22 pages pass WCAG AA in both themes against the actual rendered background, photos included
  (`npm run test:contrast`). Lime is never used as text on light backgrounds (forest is used instead); status badges on photos get
  a frosted dark backing; the header over photo heroes gets a deeper tint.
- **Accessibility:** axe-core reports 0 issues on 30 pages (labels, button names, ARIA roles, heading order, landmarks).
- Low-end phones (2 CPU cores / ≤1 GB), "Reduce transparency" and the "Reduce animations" switch get solid surfaces and no motion.

## 16. Put the code on GitHub

The folder is already a git repository (branch `main`, history included; `.env`, the database, backups, logs, uploads and
`node_modules` are excluded by `.gitignore`). To publish it:
1. Create an **empty private** repository on github.com (no README), e.g. `nexus7-arena`.
2. In this folder: `git remote add origin https://github.com/<you>/nexus7-arena.git` then `git push -u origin main`.
   (GitHub Desktop: File → Add local repository → choose this folder → Publish.)
Keep it **private**: the code is safe to share, but your venue settings live only in `.env` and `data/`, which are never committed.

## 17. Continue with Google (optional)

1. Go to https://console.cloud.google.com → APIs & Services → Credentials → **Create credentials → OAuth client ID** →
   *Web application*.
2. Under **Authorised JavaScript origins** add every address customers use, e.g. `https://book.yourdomain.com` and
   `http://localhost:3000` (Google does not allow plain `http://192.168…` addresses — use the Cloudflare/HTTPS address).
3. Copy the Client ID (`….apps.googleusercontent.com`) into Admin → P → General settings → **Sign-in**. Save.
The **Continue with Google** button then appears on Log in and Register. First-time Google users add their mobile number once
(bookings, payments and OTP use it). The server checks every Google token with Google before signing anyone in.

## 18. Install it as a mobile app (PWA)

Nexus7 is an installable app — no app store needed. It opens full screen from the home-screen icon with a gradient-glass
app bar and tab bar, keeps working on a weak signal (public pages open offline; personal pages are never stored), and updates
itself: when a new version is ready a small **Update** bar appears.

- **Android (Chrome):** after a couple of pages an **Install the app** sheet slides up → *Install app*. (Or menu ⋮ → *Install app*,
  or the install icon in the header.) Long-press the icon for shortcuts: Book now · Live availability · My bookings · Track.
- **iPhone / iPad (Safari):** the sheet shows the steps: Share → **Add to Home Screen** → Add.
- **Desktop (Chrome / Edge):** the install icon in the address bar.

Installing needs **HTTPS** (your Cloudflare Tunnel / domain address) or `localhost` on the PC itself — phones on plain
`http://192.168…` Wi-Fi addresses can use the site but browsers will not offer to install it. "Not now" hides the sheet for 14 days.
The install-screen screenshots are in `public/brand/screenshots/`; regenerate them after design changes with `npm run pwa:screenshots`.
`npm run test:pwa` checks installability the way Chrome does (manifest, icons, screenshots, service worker, offline, app mode).

## 19. Admin panel (v3.2)

A flat, minimal admin: one sidebar with the 16 modules from your AI Studio admin (Dashboard · Booking Management · Facility & Pricing ·
Customers · Payments & Refunds · Recurring · Vouchers · Additional Items & POS · Tournaments · Player Community · Discounts & Loyalty ·
Revenue & Expenses · Staff & Roles · Notifications · Reports & Analytics · Security & Settings). Each module's pages are tabs at the top.
Red/amber numbers next to a module are things waiting for you; they refresh every 30 seconds (or press **Sync**).

Features carried over from your AI Studio admin:
- **Facility & Pricing → Rates & capacity** on each facility: normal, peak (e.g. 19 → 26 = 7 PM to 2 AM), weekend (Fri & Sat), capacity, open/closed.
- **POS:** type a member's mobile → **Find** shows tier and points; redeem points; enter **Cash tendered** to see the change.
  Voiding a sale gives back redeemed points and removes earned points.
- **Products:** **+10** restock, **−1** damaged write-off, eye button to show/hide on the website.
- **Customers:** points pool and tier counts at the top, **Points** button per customer (award or redeem with a reason), **Loyalty CSV**.
- **Reports:** All time / Today / 7D / 30D, CSV, JSON and **Print / PDF**.
- **Backup DB** and **Download code** in the header (Super Admin and Admin only).

**Menu photos.** 16 food & drink items come with free stock photos (Unsplash licence, credits in `public/assets/menu/CREDITS.md`),
marked "Stock photo" on the website. To use your own, open Admin → Additional Items & POS → Products & menu → the image button on
the item, then upload and crop. Your photo replaces the stock one at once and the tag disappears.

## 20. Design (v3.3) and editing the menu

The website and the installed app share one minimal, classic design: pitch green, ivory and a small lime accent, serif headlines,
and the "pitch" mark (a halfway line and centre spot) on section labels.

**Add or edit menu items:** Admin → Additional Items & POS → **Menu & products**.
- **Add menu item:** name (English/Bangla), category, prices, stock and description. After saving, you're asked for a photo (you can skip it).
- **Edit description** under any item changes the English and Bangla text shown on the website Shop page.
- The image button replaces the photo, the eye button hides or shows the item, and **Edit** changes everything else.

**Page backgrounds (v3.4).** Each page shows a softly blurred venue photo behind the content (turf, café, tournaments…).
They're made automatically from the photos in Admin → Media, so when you upload real venue photos, the backgrounds change too.

## 21. Design v4 — "Floodlight"

Warm black and cream with a floodlight-orange accent, a golden spotlight on the home hero, condensed uppercase headlines and small
monospace labels. Colours are still yours to change in Admin → Brand (primary, accent, dark, light). The whole site, the installed
app and the blurred page backgrounds follow them.

**Staff login link (v4.4).** Every public page has a small "Staff login" link at the bottom. It opens the admin login
(username + password, and 2-step code if switched on). Since v8.22 it is the sign-in for every role, the Super Admin
included. Turn the link off in Admin → Settings if you want the admin hidden again; everyone then uses the private address shown
in Security.

## 22. Motion & admin studio look (v5)

**Website motion** — smooth scrolling (Lenis), a fullscreen hero with depth, parallax banners, slow reveals, a photo that expands
to full screen as you scroll, and a soft cursor ring on desktop. It is built with GSAP + ScrollTrigger + Lenis, served from your own
server (no outside scripts). Visitors who turn on "Reduce motion" on their device — or the switch in the website footer — get the
calm, static version, and so do very low-end phones.

**Admin** — a light "studio" dashboard look by default (white cards, one dark highlight card, black pill buttons). The moon button
switches to the dark studio look; the admin remembers its own choice separately from the website.

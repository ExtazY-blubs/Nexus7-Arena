# Nexus7 Arena v3.2 — delivery status

Legend: **Working** = built, wired to the server and checked by the automated crawl at 360 / 768 / 1440 px ·
**Needs outside service** = full screen and server logic built; shows an honest "not connected" state until you add the provider ·
**Placeholder** = works, but uses temporary content you should replace (logo, stock photos, sample prices).

## Public website (English + বাংলা, dark + light)

| Page / menu | Status | Notes |
|---|---|---|
| Look & feel (v2.1) — Liquid-glass material on every surface, floating glass header and tab bar, pointer light, ambient colour; solid fallback on low-end devices / reduced transparency | Working |
| Nightly self-check at 02:05 (integrity, verified backup, tidy-up, logo/photo/page files) with results in Admin → Backup & recovery | Working |
| Installable mobile app (PWA): gradient-glass app bar & tab bar, install sheet (Android/iPhone), shortcuts, offline, update prompt | Working (install needs HTTPS or localhost) |
| Auto-start after PC restart + auto-restart if it stops (`npm run autostart:on`, or double-click `autostart-on-windows.bat`) | Working (Windows Startup / macOS LaunchAgent / Linux systemd) |
| Your logo (4 styles, switch in Admin → Brand) on every page, voucher, email, app icon and share image | Working |
| On-site **Edit photos** (staff with media rights): change any photo where it appears, auto-cropped, live at once | Working |
| Home (`/`) — hero slideshow, overview counters, sports, featured services, CTA, tournaments, shop, community, reviews, location & map, social, footer | Working · Placeholder photos | Stock photos tagged "Stock photo"; social links show "not added yet" until set in Settings |
| Onboarding (first visit, replay from footer) | Working | |
| Facilities list, Facility detail (×6: Football, Cricket, Mini Bar Football, Badminton, 8-Ball Pool, Swimming) | Working | Mini Bar / Badminton / Pool / Swimming prices are SAMPLE until you set real rates |
| Availability board | Working | No personal data shown |
| Book Now (facility → date → time → unit → details → summary) | Working | Server pricing, overlap-safe, 15-minute hold, coupons, loyalty points, success confetti/check |
| Booking & payment page (`/booking.html`) | Working | Manual TrxID flow; payment status and booking status separate |
| Voucher (screen, print, PDF, QR) | Working | Issued only after approval |
| Guest mode + Track booking | Working (test mode) · Needs outside service after go-live | OTP is shown on screen in test mode; after go-live it needs an SMS provider |
| Log in · Register · Forgot / reset password · Verify mobile & email | Working · Needs outside service for delivery | Your own login/register HTML was never supplied; a matching stand-in is used |
| Shop & Refreshments | Working | Order at counter (no online ordering) |
| Tournaments list / detail (fixtures, points table, teams, leaderboard, registration) | Working | |
| Player community (requests, join, profiles) | Working | Ratings off by default (Settings) |
| About / Contact / Location & directions | Working · Placeholder | Address, map pin and phone must be set in Settings |
| PWA install, offline page, 404, `/styleguide` (hidden) | Working | Install prompt needs HTTPS or localhost |

## Customer panel (`/account/`)

| Menu | Status |
|---|---|
| Dashboard · My Bookings (upcoming / pending / history / all) · Recurring (list, new, change request, cancel, pay) · My Payments · My Vouchers · Notifications · Player Profile · Community · My Tournaments · Loyalty · Settings (profile, photo, password, language, theme, reduce animations, verify mobile/email, link guest bookings) · Log out | Working |
| Mobile bottom nav with central Book Now | Working |

## Admin panel — hidden: `/admin` and the admin API answer 404 until the browser has opened the staff sign-in (footer "Staff login", the one door for every role including the Super Admin, v8.22); permissions enforced on the server for every call

| Section | Menu items | Status |
|---|---|---|
| A. Dashboard | Overview (KPIs, quick actions, charts, live units, coming up) | Working |
| B. Booking Management | All bookings · New booking · Booking calendar · Slot management · Booking approval · Booking history · Cancellations · booking detail (approve / reject / hold / reschedule / no-show / complete / payments / refunds) | Working |
| C. Facility Management | Facilities · Resource management · Maintenance schedule · Holidays & events · Pricing | Working |
| D. Customer Management | All customers · Guest customers · customer detail (history, verify, block/unblock, reset link, points) | Working |
| E. Payment Management | All payments · Payment verification · Due payments · Refund management · Payment methods · Payment reports | Working · Placeholder numbers (SAMPLE receiving numbers in sample data only) |
| F. Recurring Booking | Recurring bookings · New recurring · Recurring reports · series detail | Working |
| G. Voucher & Receipt | All vouchers · Voucher approval · QR check-in | Working (type or paste the voucher code, or use a USB/Bluetooth QR scanner that types into the field) |
| H. Additional Items | POS / sales entry · Products · Categories · Sales history · Inventory · Purchases · Suppliers · Shifts & cash drawer · Sales reports · Profit & loss | Working |
| I. Tournaments | All tournaments · Create tournament · detail (teams, players, fixtures generator, schedule, results, points table, winner, fees/refunds) | Working |
| J. Player Community | Player requests · Player profiles · Rating & review · Booking reviews | Working |
| K. Discount & Loyalty | Discounts · Coupons · Loyalty points · Rewards | Working |
| L. Financial Management | Revenue & profit · Expenses · Other revenue · Financial reports | Working |
| M. Staff & Roles | Staff (invite, edit, salary, reset link, reset 2FA) · Roles & permissions (editable matrix) · Staff activity | Working · invite e-mail needs outside service (link is shown to copy) |
| N. Notifications | Inbox · Send to customers · Automated messages & providers | Working · SMS / e-mail / WhatsApp = Needs outside service ("not connected" until configured and tested) |
| O. Reports & Analytics | All reports with CSV export | Working |
| P. Security & Settings | General settings · Brand (logo & colours, live preview) · Media (upload / crop / replace / restore) · Payment settings · Notification settings · SMS inbox · SMS auto-match · Security (2FA, sessions, OTP limits, Turnstile) · Audit logs · Backup & recovery · My account | Working · SMS auto-match parsers are placeholders until real SMS samples are checked; Turnstile needs your Cloudflare keys |
| v3.2 clean admin: flat 16-module sidebar + tabs, live badges, owner-style dashboard; merged AI Studio features (quick rates, POS points & change, quick stock, loyalty KPIs/CSV, report presets/JSON/print) | Working |

## Test results (this build)

- `npm test`: **60 / 60 passed** (includes real multi-process concurrency and the merged AI Studio admin features).
- `npm run test:perf`: **0 % dropped frames, 0 animation gaps** on 5 key pages, phone (4× slower CPU) and desktop, dark and light.
- `npm run test:contrast`: **5,254 text runs on 22 pages × 2 themes, all WCAG AA** (measured against rendered pixels).
- `npm run test:a11y`: **axe-core, 30 pages, 0 findings** (WCAG 2.1 A/AA + best practice).
- `npm run test:flow`: **11 / 11 real-browser journey steps** (register → book → TrxID → hidden admin login → verify → approve → voucher PDF/QR; guest OTP → book → track; theme, Bangla, staff-only photo editing), 0 browser errors.
- `npm run test:ui`: **384 page views + 261 distinct links/images/scripts checked** (every public page, every customer-panel section, every admin menu item + detail pages, menus,
  theme/language toggles) at 360, 768 and 1440 px — **0 console errors, 0 failed requests, 0 broken links, 0 dead anchors, 0 horizontal overflow**.
- Clean-folder install from the README steps: see PROGRESS.md (last section).

## Assumptions made (change any of them in Settings, no code)

1. Business name "Nexus7 Arena"; your logo sheet traced to vectors (shield style by default; circle, hexagon and open frame selectable).
2. Operating day 06:00–03:00 (Asia/Dhaka); slots of 1 hour; bookings open 14 days ahead; 15-minute payment hold; 50 % advance.
3. Football ৳1,500/h (peak 7–11 PM ৳1,800) and Cricket ৳1,200/h (peak 2–7 PM ৳1,500) kept from v1; other facilities have **no real price**
   (sample data adds SAMPLE rates; a clean install shows "Price not set yet" and blocks booking for them).
4. Swimming capacity 30 people, charged per person; Badminton has one court; 8-Ball Pool has Board 01 and Board 02.
5. Refunds: customer cancellation 72 h or more before start creates a refund request; staff approve. Less than 72 h: no refund.
6. Loyalty: 5 points per ৳100 paid on completed bookings, 1 point = ৳1, min 50 to redeem, max 50 % of a booking, expire after 365 days.
7. Recurring: minimum advance = the first 3 sessions; every occurrence is its own booking.
8. POS requires an open shift (cash drawer count) for every sale.
9. Guest tracking requires the booking ID plus a mobile verified by one-time code (replaces v1's PIN).
10. Password minimum 8 characters (Security settings); the command-line Super Admin needs 12. Staff 2FA optional (can be made required).

## What you still need to provide

1. (Done) Logo — installed from your sheet. If you have the original vector/AI file, upload it in Admin → Brand for a pixel-perfect version.
2. **Real venue photos** — use **Edit photos** on the website or Admin → Media (upload and it's live) (current ones are licensed stock placeholders; see CREDITS.md).
3. **Venue details:** address, map location (lat/lng), phone, e-mail, social links, exact opening hours.
4. **Real rates** for Mini Bar Football, Badminton, 8-Ball Pool and Swimming (and confirm Football/Cricket, peak hours, holiday rates).
5. **Swimming capacity** and whether it is charged per person or per lane/slot.
6. **Payment receiving numbers** (bKash / Nagad / Rocket / bank) and account names.
7. **Real payment SMS samples** (2–3 per provider, private numbers blurred) to confirm the SMS auto-match patterns.
8. **SMS / e-mail provider** account (for OTP after go-live, reminders, receipts) — then press *Test* in Admin → N.
9. **Cloudflare Turnstile keys** only if you want Turnstile instead of the built-in question.
10. **Your own login / register / guest HTML**, if you still want it used (a matching stand-in is in place).
11. **Bangla review** of all customer-facing text by a native speaker.

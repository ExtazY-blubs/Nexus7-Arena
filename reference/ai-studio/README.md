# Owner's AI Studio site (reference copy)

These 30 files are the **complete, unchanged source** of the NEXUS 7 site the owner built in Google AI Studio
(React 19 + Vite + Tailwind, Express + Drizzle/Postgres, Firebase Google sign-in), exported as
`nexus7-complete-codebase.md` and split back into files here so nothing is lost.

They are **not run** by this project. Every feature and all of the venue content were merged into the main
Nexus7 Arena platform (Node + SQLite, runs on the venue PC with no cloud accounts). This folder is kept for
reference and so the original design can be compared or re-used.

Running this copy on its own would need what AI Studio provided automatically: a Postgres database
(`SQL_HOST`, `SQL_USER`, `SQL_PASSWORD`, `SQL_DB_NAME`), a Firebase project config (`firebase-applet-config.json`,
not included in the export) and `npm install`.

## What was merged and where it lives now

| From the AI Studio site | In the merged platform |
|---|---|
| Facility names, descriptions, rules, features (EN/BN) | `db/migrations/007_ai_studio_merge.js` → Facilities pages, booking flow, admin |
| Normal / peak / **weekend (Fri & Sat)** rates + peak hours for all 6 facilities | Pricing rules (Admin → C → Pricing); weekend rule matches `calculateSlotPrice` |
| Swimming pool capacity 25, per-person pricing | Resource capacity + `swimming_mode = per_person` |
| Contact info, Uttara address, map | Settings (Admin → P → General settings) |
| bKash / Nagad / Rocket / bank receiving accounts | Payment methods (Admin → E → Payment methods) |
| Refreshment menu (8 items, categories, stock) | Products (Admin → H), Shop page |
| Promo codes NEXUS10 / NIGHT200 / TOURNEY15 | Coupons, shown in the new **Offers** section on the home page |
| Loyalty tiers Bronze Member / Silver Squad / Gold Captain (0 / 250 / 500 pts) | Customer panel → Loyalty (tier + progress), home page, Admin → Customers (tier filter & counts) |
| Google sign-in (Firebase) | **Continue with Google** (Google Identity Services, no Firebase) — on after adding a Client ID |
| Export codebase (.md) / Export database (.json) | Admin → P → Backup & recovery (Super Admin) |
| "Collect due" on a booking | Booking detail → **Collect full due (cash)** |
| Hero text "Six Sports. One Championship Arena." | Home page hero |
| Typography: Outfit + Plus Jakarta Sans + Hind Siliguri | Design tokens (self-hosted fonts) |
| Customer / admin / public sections, KPIs, reports, POS, tournaments, community, recurring, vouchers | Already present in the platform (same blueprint), kept |

Not carried over (and why): `@google/genai` was listed as a dependency but not used anywhere in the code;
the AI-Studio-generated facility photos were not included in the export (binary files are omitted) — use
**Edit photos** on the website or Admin → Media to upload them.

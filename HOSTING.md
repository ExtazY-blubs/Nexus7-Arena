# Hosting Nexus7 Arena for free

The app keeps all bookings, payments and photos in files on the machine it runs on (`data/`, `storage/`, `backups/`).
So the host must keep those files. That rules out most "free website" services: their free plans sleep, or wipe the disk on
every restart, which would delete bookings.

| Option | Cost | Your data | Good for |
|---|---|---|---|
| **Your PC + Cloudflare Tunnel** (recommended now) | Free, no card | Stays on your PC | Testing with local customers; also fine long-term if the PC stays on |
| Oracle Cloud "Always Free" server — **step-by-step guide: [ORACLE-CLOUD.md](ORACLE-CLOUD.md)** | Free, card needed to sign up | On the server | When the PC cannot stay on 24/7 (all features work) |
| Render / Railway / Vercel / Netlify free plans | Free | **Lost** on restart / no Node server with a database | Not suitable |

(Free plans change; check the provider's current terms before relying on one.)

## A. Free test address from your PC (5 minutes)

1. One time: install the free Cloudflare program. Windows: open **PowerShell** and run
   `winget install --id Cloudflare.cloudflared` (Mac: `brew install cloudflared`). Close and reopen the window.
2. One time: double-click `start-windows.bat` (installs everything, creates the Super Admin), then close it.
3. Double-click **`go-online-windows.bat`** (or run `npm run online`).
   It prints **`https://something.trycloudflare.com`** plus a QR code. Anyone can open it on any phone or network.
4. Keep the window open. Ctrl+C stops it. The address changes each time you start it — fine for testing.

Everything that needs the address (QR vouchers, bKash return link, e-mail confirmation links) uses it automatically.
Tip: `npm run autostart:on` starts the plain server when the PC boots; for the public address use `go-online-windows.bat`.

## B. Permanent free address on your domain (when you are ready)

Needs the domain (e.g. nexus7arena.com) added to a free Cloudflare account (Cloudflare shows which two name servers to set at
your domain seller). Then, once:

```
cloudflared tunnel login
cloudflared tunnel create nexus7
cloudflared tunnel route dns nexus7 nexus7arena.com
```

In `.env` set `PUBLIC_BASE_URL=https://nexus7arena.com`, then start with `npm run online -- --name nexus7`.
Same PC, same data — only the address becomes permanent. No data moves.

## C. Laptop as the 24/7 server (your plan: buy only the domain)

A low-end laptop is enough: the app uses about 100–200 MB of memory, and a 256 GB SSD holds many years of bookings.

1. Do part B once (domain on Cloudflare). For the permanent connection use the dashboard way: Zero Trust → Networks →
   Tunnels → Create → run its `cloudflared.exe service install …` command as administrator → Public Hostname
   `nexus7arena.com` → `HTTP localhost:3000`. It then starts with Windows by itself.
2. In `.env`: `PUBLIC_BASE_URL=https://nexus7arena.com`, `COOKIE_SECURE=true`, `TRUST_PROXY=1`,
   and (recommended) `BACKUP_COPY_DIR=C:\Nexus7-offsite` for an off-laptop copy: in **Google Drive for desktop** →
   Preferences → *My Computer* → *Add folder* → `C:\Nexus7-offsite` → *Sync with Google Drive*. (Use a C:\ folder, not the
   G:\ drive: the site starts before anyone signs in, when G:\ does not exist yet.)
3. Right-click **`laptop-server-windows.bat` → Run as administrator** (once). It sets: no sleep / hibernate while plugged in,
   lid closed keeps running, and Nexus7 starts at power-on (before sign-in) and restarts itself if it stops.
   Check any time: `node scripts/laptop-server.js status`. Undo: `node scripts/laptop-server.js off`.

**Checklist for a laptop that never switches off**

| Risk | What to do |
|---|---|
| Power cuts / load-shedding | The laptop battery covers the laptop; put the **Wi-Fi router on a small mini-UPS** (cheap, common in BD) or the site drops with the router. After a long cut the site starts again by itself. |
| Internet outage | Keep a phone hotspot as a backup connection; the site comes back as soon as the internet does. |
| Heat | Keep it on a hard surface or a cooling pad, vents free; lid can stay closed. |
| Battery wear | If the laptop's own app offers "battery charge limit / conservation mode" (Lenovo, ASUS, Dell, HP…), set it to ~60–80 %. |
| Windows Update restarts | Settings → Windows Update → Active hours (Windows allows up to 18 h): e.g. 8 AM – 2 AM. A restart is fine — the site starts again by itself — just not during the busy evening. |
| Theft / loss | Windows sign-in password + BitLocker (if available); off-laptop backup copy (step 2). |
| Someone switching it off | A note on it: "Booking server — do not switch off". |

## D. Before real customers

- Admin → Security → **Backup now**, and keep a weekly copy off the PC (Google Drive / USB).
- Windows: the laptop setup (part C) stops sleep while plugged in; without it, set Settings → System → Power → Sleep: Never.
- The yellow "Test mode" banner stays until you switch **Go live** in Admin → Security.

## E. Automatic updates from GitHub (v8.3.1)

Your PC can fetch each new version from GitHub by itself. Only the program files change: bookings, payments, photos, settings and `.env` are never touched, and a backup is made before every update.

1. Install **Git** once from <https://git-scm.com> (Next → Next → Finish, default options).
2. In the `C:\Nexus7` folder, double-click **`update-windows.bat`**. The first time, it connects the folder to GitHub (about 10 MB) and installs the newest version.
3. Right-click **`laptop-server-windows.bat`** → *Run as administrator* once more, so the background server can restart itself after updates.

After that:
- **Every hour** the site asks GitHub for a new version. If there is one, it backs up, installs it and restarts (about 10 seconds offline). If not, nothing happens. To change the interval, add `UPDATE_EVERY_HOURS=6` (1–24) to `.env`.
- **Any time**: Admin → Backup & recovery → *Software updates* → **Update now**, or double-click `update-windows.bat`.
- You can turn automatic updates off on the same card.
- If you edited program files on the PC yourself, the update stops instead of overwriting them, and the card says which files.

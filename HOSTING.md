# Hosting Nexus7 Arena for free

The app keeps all bookings, payments and photos in files on the machine it runs on (`data/`, `storage/`, `backups/`).
So the host must keep those files. That rules out most "free website" services: their free plans sleep, or wipe the disk on
every restart, which would delete bookings.

| Option | Cost | Your data | Good for |
|---|---|---|---|
| **Your PC + Cloudflare Tunnel** (recommended now) | Free, no card | Stays on your PC | Testing with local customers; also fine long-term if the PC stays on |
| Oracle Cloud "Always Free" server | Free, card needed to sign up | On the server | When the PC cannot stay on 24/7 |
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

## C. Before real customers

- Admin → Security → **Backup now**, and keep a weekly copy off the PC (Google Drive / USB).
- Windows: stop the PC from sleeping (Settings → System → Power → Sleep: Never) while it hosts the site.
- The yellow "Test mode" banner stays until you switch **Go live** in Admin → Security.

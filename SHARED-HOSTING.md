# Nexus7 on cheap shared hosting (cPanel "Setup Node.js App")

For hosts like HostSeba's ৳1,350 plan. **Untested on a real host** — try it inside the host's money-back window
(HostSeba shows "30 Days Money-Back"). Nothing here needs SSH.

## What is different on shared hosting
- The app may **sleep** when nobody visits. The host's scheduler (cron) wakes it every 5 minutes and runs reminders,
  expiry of unpaid holds and the nightly check.
- The **bKash screenshot reader is switched off** (`SHARED_HOSTING=1`). Every bKash payment goes to staff for manual
  review; the 10-character TrxID rule still applies.
- **Automatic updates are off** (no Git there). To update: upload the new `nexus7-vX.Y.zip` (File Manager → Upload → Extract)
  over the app folder, then **Restart** the app. `data/`, `storage/` and `.env` stay as they are — do not delete them.
- Live chat may not work on some hosts (WebSockets). Everything else does not need it.

## Steps (cPanel)
1. **File Manager** → create a folder **outside `public_html`**, e.g. `nexus7`. Upload and extract `nexus7-vX.Y.zip` into it.
2. **Setup Node.js App → Create Application**
   - Node.js version: the newest offered (22 or higher is best; 20 works)
   - Application mode: **Production**
   - Application root: `nexus7`
   - Application URL: your domain (e.g. nexus7arena.com)
   - Application startup file: **`app.js`**
3. Add these **Environment variables** (same page). Make up your own long random values; never share or paste them in chat:

   | Name | Value |
   |---|---|
   | `NODE_ENV` | `production` |
   | `SESSION_SECRET` | 64+ random characters |
   | `PUBLIC_BASE_URL` | `https://nexus7arena.com` |
   | `COOKIE_SECURE` | `true` |
   | `TRUST_PROXY` | `1` |
   | `SHARED_HOSTING` | `1` |
   | `CRON_TOKEN` | 32+ random characters |
   | `DB_PATH` | `/home/YOURUSER/nexus7-data/nexus7.db` (outside the web folder) |
   | `BACKUP_DIR` | `/home/YOURUSER/nexus7-backups` |
   | `UPLOAD_DIR` | `/home/YOURUSER/nexus7-data/uploads` |

4. Click **Run NPM Install**. If it reports an error for `better-sqlite3` or `sharp`, copy the message and send it to
   Claude (without any values from step 3) — this is the likeliest problem on shared hosting.
5. Click **Restart**. Open your domain: the site should load. Create the first Super Admin from the host's
   **Terminal** if it has one; without SSH ask the host's support to run `npm run create-admin` in the app folder.
6. **Cron Jobs** → add one that runs every 5 minutes (replace the domain and the token):
   ```
   */5 * * * * curl -s -H "X-Cron-Token: YOUR_CRON_TOKEN" https://nexus7arena.com/api/cron >/dev/null 2>&1
   ```
7. **Backups:** the nightly backup is saved on the same host. Download one from Admin → Backups every week or so.

## Moving your data from the PC
Stop the PC copy, then upload `data/nexus7.db` and `storage/uploads/` into the folders you set for `DB_PATH` and
`UPLOAD_DIR`, and restart the app.

## If it does not work
Ask for the refund inside the money-back window. Nothing on your PC is changed by trying.

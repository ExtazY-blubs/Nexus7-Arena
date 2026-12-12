# Google Drive backup and moving to a new host (v8.29)

Nexus7 Arena copies everything to **your own Google Drive** every day, so the venue can move to a paid host (or recover
from any accident) without the developer.

## What is backed up

| What | Where in Drive | When |
|---|---|---|
| The whole database: bookings, customers, payments, refunds, staff, shop, tournaments, settings, audit history | folder **Nexus7 Arena backups**, one file per day: `nexus7-database-YYYYMMDD-HHMMSS.json.gz` | every day after 03:30 (Dhaka), and when you press *Back up to Drive now* |
| Payment screenshots, chat files, uploaded photos, logo files | its sub-folder **files** (an exact mirror) | same run; only new or changed files are uploaded |

- The newest **30** database copies are kept (7–365, changeable); older ones are deleted from Drive automatically.
- A payment screenshot deleted here after its 30 days (privacy rule) is deleted from the Drive mirror too.
- Not copied: sign-in sessions and one-time codes (everyone simply signs in again after a restore), and the Google
  Drive keys themselves.
- The database copy contains the venue's own settings, including e-mail/SMS keys saved in the admin. Keep the Google
  account safe (password + 2-step verification).
- If a backup fails (no internet, Google problem), it is tried again every 30 minutes and the staff get a notification.

## One-time setup (about 10 minutes, the owner does it once)

You need: the Google account that should keep the backups. The admin screen shows the same steps:
**Admin → Backup & recovery → Google Drive backup**.

1. Open **console.cloud.google.com** with that Google account → create a project (any name) →
   **APIs & Services → Library** → search **Google Drive API** → **Enable**.
2. **APIs & Services → OAuth consent screen**: User type *External*, app name *Nexus7 Arena*, your e-mail. Add your own
   Google address under *Test users* (or press *Publish app* so it does not expire).
3. **Credentials → Create credentials → OAuth client ID** → *Web application* → under **Authorized JavaScript origins**
   add the site address exactly as shown on the admin screen (for example `https://nexus7-98r.pages.dev`; add your own
   domain too if you use one).
4. Copy the **Client ID** and **Client secret** into the admin screen and press **Save**. (Type them only there — never
   send them in chat or e-mail.)
5. Press **Connect Google Drive**, choose the account, and allow *"See, edit, create and delete only the specific Google
   Drive files you use with this app"*. The app cannot see anything else in your Drive.
6. The first backup starts within a minute. Check *Last backup* on the same screen, and the folder in Google Drive.

> If "Publish app" was not pressed, Google stops test apps after 7 days — then just press **Connect Google Drive** again,
> or publish the app once.

## Moving to a new host (premium hosting / your own server)

1. On the **old** site press **Back up to Drive now** once more (so the newest data is in Drive).
2. Install Nexus7 on the new host (see `HOSTING.md` / `SHARED-HOSTING.md`), start it and create the first Super Admin.
3. In Google Cloud → Credentials → your OAuth client, add the **new site address** to *Authorized JavaScript origins*.
4. On the new site: **Admin → Backup & recovery → Google Drive backup** → paste the same Client ID + secret → **Connect
   Google Drive** with the **same Google account**.
5. Press **Restore from Drive**, pick the newest backup, press **Restore**. Everything — bookings, customers, payments,
   staff, settings, screenshots and photos — comes back. The new installation's own (empty) database is kept as a file in
   `data/backups/before-restore-…db`.
6. Sign in again (with the staff usernames and passwords from the old site). The daily backup continues from the new host.
7. Point the domain to the new host. Stop or delete the old site only after checking the new one.

Restoring is only possible on a PC / Node host (Cloudflare already holds its data). If the database there already has
real customers, bookings or payments, the Super Admin must type **REPLACE ALL DATA** to continue. Only the Super Admin
can restore.

### Without the admin screen (offline)

1. In Google Drive download the newest `nexus7-database-….json.gz` (and the **files** folder, unzipped, for screenshots
   and photos).
2. Stop the server, then run `node scripts/restore-backup.js nexus7-database-….json.gz path/to/files`.
3. Start the server again.

## For developers

- Code: `src/driveBackup.js` (backup, schedule, restore), routes in `src/routes/adminSystem.js`
  (`/api/admin/backups/drive*`), screen in `public/admin/admin-system.js`.
- Runs from the minute maintenance tick: PC timer, `/api/cron` on shared hosting, and the Cloudflare Durable Object alarm.
- Tests: `node --test tests/drive_backup.test.js` and `cloudflare/test/drive.test.ts`, both against a fake Google
  (`tests/helpers/fakeGoogle.js`). They have **not** been run against a real Google account; the first real connection
  is the venue's own.

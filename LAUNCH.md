# Local launch checklist (Nexus7 Arena)

For the first launch on your own laptop/PC, for local customers. Takes about 30–45 minutes. Tick each line.
Nothing secret (passwords, Gmail App Password, keys) is ever written in this file, the code or GitHub.

## 1. Install (once)
- [ ] Install **Node.js LTS** from nodejs.org.
- [ ] Unzip `nexus7-vX.Y.zip` into a folder that stays, e.g. `C:\Nexus7` (not Downloads, not the Desktop).
- [ ] Double-click **`start-windows.bat`**. First run installs everything, makes `.env` with a random secret and builds the database.
- [ ] It asks for the first **Super Admin**: type your own username and a strong password (12+ characters, not one written in any chat).
- [ ] It prints the **hidden admin link** (`/manage-…/`). Bookmark it and keep it private. `/admin` shows "not found" without it.

## 2. Venue details (Admin → Settings)
- [ ] Name, phone, WhatsApp, address, Facebook — check they are right (pre-filled from the Facebook page).
- [ ] **Opening hours** of each facility (Facility & Pricing → each facility). The site shows 6 AM – 3 AM; Facebook says "Always open".
- [ ] **Map pin**: paste the exact Google Maps link of the venue (Settings).
- [ ] Logo / photos: Settings → Brand and Media (optional).

## 3. Prices and facilities (Facility & Pricing)
- [ ] Each facility: **Rates & capacity** — real prices. A facility without a price cannot be booked.
- [ ] Status: Available / On hold / Coming soon for each. Add any missing facility with **Add facility**.

## 4. Payments (Payments & Refunds → Payment accounts)
- [ ] **bKash** merchant 01989388088 is on. Check the name shown to customers.
- [ ] **Nagad, Rocket, Bank** are OFF (they had placeholder numbers). Turn one on only with your real number.
- [ ] Remember: a TrxID alone never confirms a payment — staff verify it, then approve the booking.

## 5. Shop
- [ ] Sports Gear shows "Price at the counter" until you set a price (Products → each item). The counter cannot sell an item without a price.
- [ ] Check the Food & Drinks prices and stock.

## 6. Staff
- [ ] Staff & Roles → **Add staff** with their own username/password and Gmail. Counter people: role **Counter Staff**.
- [ ] Use **Access** on a staff member to switch single permissions on/off.
- [ ] Optional: Security → require two-step sign-in for staff.

## 7. E-mail (optional but recommended)
- [ ] Settings → Notifications → Gmail: the Super Admin's Gmail + a Google **App Password** (typed only into the admin, never in chat). Send a test e-mail.
- [ ] SMS / WhatsApp sending stays off until a provider is set up and tested.

## 7b. "Continue with Google" (optional, free)
- [ ] Admin → Settings → **Sign-in**: open "How to get the Google Client ID" and follow the 5 steps (Google Cloud console,
      Web application, add your site addresses as Authorized JavaScript origins), paste the Client ID, Save.
- [ ] The button then shows on Log in and Register. It works on **https://** addresses (your domain / go-online link) and on
      `http://localhost:3000`; on a plain `http://192.168…` Wi-Fi address it stays hidden (Google's rule).

## 8. Test like a customer (on your phone, same Wi-Fi)
- [ ] Open the site on a phone (Admin shows the local address; `allow-phone-windows.bat` opens the firewall once).
- [ ] Create an account → book a slot → pay with bKash (small real amount) → staff verify + approve → QR voucher → check in at the gate.
- [ ] Cancel a test booking and check the refund screens.

## 9. Backups
- [ ] Security → **Backup now**. Set `BACKUP_COPY_DIR=C:\Nexus7-offsite` in `.env` and sync that folder with Google Drive (see HOSTING.md).

## 10. Go live
- [ ] A new install is already **live** (no "Test mode" bar). If you loaded SAMPLE data earlier, remove it, then Security → **Go live**.
- [ ] For the laptop server (always on, starts by itself): run `laptop-server-windows.bat` as administrator once (HOSTING.md part C).
- [ ] Public address: `go-online-windows.bat` (free temporary link) or your domain via Cloudflare (HOSTING.md part B).

## After launch: upgrading
Unzip a new version over the old folder **keeping `data\`, `storage\`, `backups\` and `.env`**, then double-click `start-windows.bat`.
The database is upgraded automatically; nothing is lost. Take a backup first.

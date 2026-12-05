# Nexus7 on Oracle Cloud "Always Free" (৳0 a month)

A real Linux server that stays on 24/7, free for life. **Every feature works**: bKash screenshot reader, automatic updates
from GitHub (every hour), automatic restart, live chat, nightly check and backups. Your domain keeps working through the
same free Cloudflare Tunnel you use now, so no ports, router or SSL setup.

You need: an international Visa/Mastercard (Oracle holds about $1 to check it and gives it back), and your PC **once**,
for about an hour, to set it up and move the data. After that the PC can stay off.

Never paste passwords, the tunnel token or `.env` values into chat.

---

## 1. Create the account
1. Go to **oracle.com/cloud/free** → *Start for free*.
2. **Home region:** choose **Singapore** (closest to Bangladesh; Mumbai or Hyderabad also fine). It cannot be changed later.
3. Enter the card. Oracle shows "Always Free" — nothing is charged as long as you only use resources marked *Always Free*.

> Tip: Oracle may delete *idle* free servers on a free account. Nexus7 runs all day so this is unlikely, but to be safe you can
> later click **Upgrade to Pay As You Go** (Billing). Always Free resources stay free; only create things marked "Always Free".

## 2. Create the server
**Menu → Compute → Instances → Create instance**
- **Name:** `nexus7`
- **Image:** *Change image* → **Canonical Ubuntu 22.04** (or 24.04)
- **Shape:** *Change shape* → **Ampere** → `VM.Standard.A1.Flex` → **2 OCPU, 12 GB memory** (Always Free allows up to 4 / 24)
  - If it says **"Out of capacity"**: try again later / another *Availability domain*, or pick **AMD → VM.Standard.E2.1.Micro**
    (also free, but only 1 GB memory — then do step 4b).
- **SSH keys:** *Generate a key pair for me* → **Save private key** (keep this file safe — it is the key to your server).
- **Boot volume:** leave default (≈47 GB, free up to 200 GB).
- **Create.** After 1–2 minutes copy the **Public IP address**.

## 3. Connect from your PC (Windows PowerShell)
Put the downloaded key in `C:\Nexus7-key\` then, in PowerShell:
```
ssh -i C:\Nexus7-key\ssh-key.key ubuntu@YOUR_PUBLIC_IP
```
Type `yes` the first time. (If Windows complains the key is "too open": right-click the key file → Properties → Security →
Advanced → Disable inheritance → remove everyone except your own user.)

All the following commands are typed **on the server** (the prompt shows `ubuntu@nexus7`).

## 4. Install Node.js 22, Git and the app
```
sudo apt update && sudo apt -y upgrade
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs git build-essential
git clone https://github.com/ExtazY-blubs/Nexus7-Arena.git ~/nexus7
cd ~/nexus7
npm install --omit=dev
```

### 4b. Only on the 1 GB AMD server: add swap memory
```
sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile && sudo mkswap /swapfile && sudo swapon /swapfile
echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
```

## 5. Move your data from the PC
1. On the PC, **stop Nexus7** (close the window / `npm run autostart:off`) so nothing changes while copying.
2. In a **new PowerShell on the PC** (not the server), from your Nexus7 folder (e.g. `cd C:\Nexus7`):
```
scp -i C:\Nexus7-key\ssh-key.key .env ubuntu@YOUR_PUBLIC_IP:~/nexus7/
scp -i C:\Nexus7-key\ssh-key.key -r data storage ubuntu@YOUR_PUBLIC_IP:~/nexus7/
```
(Starting fresh instead? Skip this and on the server run `cp .env.example .env`, then fill in your own random
`SESSION_SECRET`.)

3. Back on the server, open the settings: `nano ~/nexus7/.env` and make sure these lines read:
```
NODE_ENV=production
HOST=127.0.0.1
PORT=3000
PUBLIC_BASE_URL=https://nexus7arena.com
COOKIE_SECURE=true
TRUST_PROXY=1
```
Save with **Ctrl+O, Enter**, exit with **Ctrl+X**. Do **not** set `SHARED_HOSTING` here.

4. Start it and make it start at every boot (and restart after updates):
```
cd ~/nexus7
npm run migrate
npm run autostart:on
curl -sI localhost:3000 | head -1
```
The last line should print `HTTP/1.1 200 OK`. Logs: `journalctl --user -u nexus7 -f` (Ctrl+C to leave).

New install only: create the first Super Admin with `npm run create-admin`.

## 6. Point nexus7arena.com at the server (Cloudflare Tunnel)
1. **Cloudflare dashboard → Zero Trust → Networks → Tunnels → Create a tunnel → Cloudflared**, name `nexus7-oracle`.
2. Choose **Debian**, **arm64** (Ampere) or **64-bit** (AMD). Cloudflare shows two commands — copy them **one by one into the
   server** (they install `cloudflared` and start it as a service with your private token; never paste the token in chat).
3. **Public hostname:** domain `nexus7arena.com`, service **HTTP** → `localhost:3000`. Save.
   - If Cloudflare says a DNS record already exists: **DNS → Records**, delete the old `nexus7arena.com` CNAME
     (it points to the PC's tunnel), then save the hostname again.
4. Open **https://nexus7arena.com** — it is now served by Oracle. Log in to the admin as usual.

The PC copy should stay **off** from now on (two copies would split the bookings). Keep it as an old backup only.

## 7. Everyday
- **Updates:** automatic every hour from GitHub, or Admin → Backup & recovery → *Software updates* → **Update now**.
- **Backups:** made every night on the server. Download one from Admin → Backups every week or so (if the server were ever
  lost, that file restores everything).
- **Restart by hand:** `systemctl --user restart nexus7` · **Status:** `systemctl --user status nexus7`
- **Server reboot:** Nexus7 and the tunnel start by themselves.

## If something fails
Copy the **error lines** (not passwords, tokens or `.env` values) and send them to Claude.

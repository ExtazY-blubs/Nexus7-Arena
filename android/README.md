# Nexus7 Arena — Android app

A small native Android app (`com.nexus7arena.app`) that opens the live Nexus7 Arena website in a fast, full-screen
WebView. Same pages, accounts and data as the website — nothing is duplicated, so every website update reaches the
app at once.

## Build a release APK

```bash
sudo apt-get install android-sdk android-sdk-platform-23 dalvik-exchange   # once (Ubuntu / Debian)
npm run apk                                                                 # -> dist/android/nexus7-arena-v<version>.apk
NX7_APP_URL=https://your-venue-site.com npm run apk                         # app opens that address directly
```

Without `NX7_APP_URL` the app asks for the website address on first start (it must be `https://`). It can be
changed later from the "No connection" screen.

## Signing (important)

The APK is signed in release mode (APK signature schemes v1, v2 and v3). Updates to an installed app **must** be
signed with the same key.

* Your own key: `NX7_KEYSTORE=/safe/place/release.keystore NX7_KEY_ALIAS=nexus7 NX7_KS_PASS=… npm run apk`
* No key given: one is created once in `~/.nexus7/` on the machine that builds (outside the repository). Back it up
  privately. A key is a secret: never put it in the repository, a zip or a chat.
* Make your own key: `keytool -genkeypair -keystore release.keystore -storetype PKCS12 -alias nexus7 -keyalg RSA -keysize 4096 -validity 10000`

For Google Play you would upload an `.aab` with Play App Signing; this build makes an `.apk` for direct install.

## What the app does natively

* **Camera** (chat camera, staff QR scanner): the page asks → Android asks for the Camera permission once → granted
  or denied. Every request is answered, so a permission pop-up can never hang.
* **Photos**: the system photo picker (no storage permission needed).
* **Location** (share location in chat): asked only when used.
* **Downloads** (voucher PDFs): Android download manager, signed-in.
* **Links**: phone, WhatsApp, maps, e-mail and other websites open in their own apps.
* **Back button** goes back through pages; no white flash at start (brand background).
* **Smoother feel** (app only, same design): page-to-page transitions, press feedback, chat messages glide in,
  sheets slide up — all switched off by "Remove animations" in Android settings or "Reduce animations" on the site.

## Known limits

* Web push notifications do not exist inside an Android WebView; game reminders still show inside the app.
* Built against Android API 23 (target API 34): runs on Android 6.0 and newer.

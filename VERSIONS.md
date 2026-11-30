# Nexus7 Arena — versions

Nothing is ever thrown away. Every change is saved in the GitHub history, and every version below links to its exact saved
point, so you can download or go back to it at any time.

- **All zips in one place:** the [`versions/`](versions/) folder has `nexus7-vX.Y.zip` for every version below — click one, then *Download raw file*.
- **See the full history on GitHub:** https://github.com/ExtazY-blubs/nexus7-arena/commits/main
- **Download one:** click its *Download zip* link below. Unzip it, then run `npm install` and `npm start`.
- **Your data is separate:** bookings, customers, photos you uploaded and settings live in the `data/` and `storage/` folders
  (and the database backup in `backups/`), not in the code. Switching code versions does not delete them — but always make a
  backup first (Admin → Security & Settings → Backup & recovery → Backup now).
- **Go back on the PC that runs the site:** stop the server, download the older zip, copy your `data/`, `storage/` and `.env`
  from the current folder into it, then `npm install` and `npm start`. (Developers: `git checkout <commit>` — the code is in each Download link, e.g. `git checkout 269e17a` for v4.2.)

| Version | What changed | Get it |
|---|---|---|
| **v5.2** | bKash merchant payments: merchant 01631607484 (Payment only, Send Money not accepted), editable account type/rules/wording, optional bKash checkout API (off until keys + live test) | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/f88ed630cc0718bcabf0f0f68b044b9cfb438e82.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/f88ed630cc0718bcabf0f0f68b044b9cfb438e82) |
| **v5.1.2** | Keep every version: release command, VERSIONS.md list, CLAUDE.md rules | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/46b18e9abc9e80840ba7cb3d517aa531b62e53bf.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/46b18e9abc9e80840ba7cb3d517aa531b62e53bf) |
| **v5.1.1** | Fix: Staff login goes straight to the login page | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/f7e53cbd26701f3eb2302ef080f3d378ad4ece8c.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/f7e53cbd26701f3eb2302ef080f3d378ad4ece8c) |
| **v5.1** | Richer motion (word reveals, photo wipes, layered hero, marquee) + colourful admin | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/2efa8d26dd9bad758d1f6b1c486ded056d6662b3.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/2efa8d26dd9bad758d1f6b1c486ded056d6662b3) |
| **v5.0** | Cinematic website motion (GSAP, ScrollTrigger, Lenis) + studio admin | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/aea058f18bc549876b86c4bb255f622e24c0aaef.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/aea058f18bc549876b86c4bb255f622e24c0aaef) |
| **v4.4** | Staff login link at the bottom of every page | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/0d4821646976afe55908d3ae29e8826f0b9526b1.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/0d4821646976afe55908d3ae29e8826f0b9526b1) |
| **v4.3** | Owner's Gemini banners, picture labels removed | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/5792112f5c7c3cef5178ebc0c7e4caa783a55f83.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/5792112f5c7c3cef5178ebc0c7e4caa783a55f83) |
| **v4.2** | Bigger everything | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/269e17a355e22ad041f031e45789f8236f966538.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/269e17a355e22ad041f031e45789f8236f966538) |
| **v4.1** | Cleaner header and phone dock, logo in brand colours, new banners | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/bce61d01a99e4afd3ee0d76ccf236c9707fb5814.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/bce61d01a99e4afd3ee0d76ccf236c9707fb5814) |
| **v4.0** | Floodlight redesign: warm black/cream/orange, condensed headlines, spotlight hero | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/e8a0805775846399d121fc708d723c470be7beb0.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/e8a0805775846399d121fc708d723c470be7beb0) |
| **v3.5** | Bigger professional facility cards and section headers | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/f6988a7e242ed9df35b83d87ecc9a577a24b0462.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/f6988a7e242ed9df35b83d87ecc9a577a24b0462) |
| **v3.4.1** | Fix: session security token expired | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/d0ffad5b857b776bc94ee5588fc4cd5b6ebb4a80.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/d0ffad5b857b776bc94ee5588fc4cd5b6ebb4a80) |
| **v3.4** | Blurred venue-photo page backgrounds, wider desktop layout | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/0fd48e809891e81e929707a0a54ba0edfa4077e9.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/0fd48e809891e81e929707a0a54ba0edfa4077e9) |
| **v3.3** | Minimal classic design (web + app), classic dark menu photos, menu item editing | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/b77a41abfc905e20e282d3a4bc6c0427a2f67517.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/b77a41abfc905e20e282d3a4bc6c0427a2f67517) |
| **v3.2.1** | Menu food & drink photos (16 items) | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/dcdd12ee9cdd3586d7f78ad17e73a371535e053a.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/dcdd12ee9cdd3586d7f78ad17e73a371535e053a) |
| **v3.2** | Clean flat admin + owner's AI Studio admin features merged | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/c6b3aa6c96a4bd49ca8a037dab80bd99e61d02f7.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/c6b3aa6c96a4bd49ca8a037dab80bd99e61d02f7) |
| **v3.1** | Installable mobile app (PWA) with gradient-glass app mode | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/f9c07e6296cbf0b65c93b384160e48c91ad35cd5.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/f9c07e6296cbf0b65c93b384160e48c91ad35cd5) |
| **v3.0** | Owner's Google AI Studio site merged into the platform | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/3529f536c74524fb1bd1c3fecf4937a92fd791b4.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/3529f536c74524fb1bd1c3fecf4937a92fd791b4) |
| **v2.3.2** | Header nav: frosted-glass pill keeps hovered links readable | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/e561729ec418192d86d72e04b0d721ecb815a1b8.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/e561729ec418192d86d72e04b0d721ecb815a1b8) |
| **v2.3.1** | Phone access on Wi-Fi: correct address, QR code, firewall helper | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/c9247ac6cf10b91df13f08d3c59fafec07747206.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/c9247ac6cf10b91df13f08d3c59fafec07747206) |
| **v2.3** | Nexus7 Arena v2.3: booking platform, admin panel, glass UI, full test suite | [Download zip](https://github.com/ExtazY-blubs/nexus7-arena/archive/911a10376ecde03378c1bf64d4d21fa8e96799d3.zip) · [View code](https://github.com/ExtazY-blubs/nexus7-arena/tree/911a10376ecde03378c1bf64d4d21fa8e96799d3) |

Newest first. Small fixes are numbered like 5.1.1; bigger updates like 5.1 or 5.0.

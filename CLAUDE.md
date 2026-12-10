# Nexus7 Arena — rules for working on this repository

## Keep every version (owner's standing instruction)
- Never delete, overwrite or rewrite history: no `git push --force`, no `git reset --hard` on pushed commits, no rebasing or
  squashing published commits, no deleting tags or branches, no removing rows from VERSIONS.md.
- Every release is recorded: run `npm run release -- X.Y "what changed"` (bumps package.json, commits, tags, adds a
  VERSIONS.md row with Download zip / View code links to the exact commit), then `git push origin main`.
- Fixes are new versions too (e.g. 5.1.1). Never reuse a version number.
- To undo something, make a new commit/version that reverts it — the old one stays in the history and in VERSIONS.md.

## Working style the owner asked for
- Don't ask questions for routine choices — decide, do it, test everything, push to GitHub, and send a runnable zip
  (copy of `git ls-files ':!versions'`, named `nexus7-vX.Y.zip`) plus screenshots of what changed.
- Deploy without asking (owner's standing instruction): once a release's relevant tests pass, push it straight to `main`
  (`git push origin HEAD:main`, fast-forward only, never force) so it goes live at once, then check CI and the live site
  (sw.js version, `/admin` still 404). Minor updates and fixes included — do not ask "Shall I push?". If a push is refused
  or CI fails, say so and fix it.
- `versions/` holds a zip of every release (the release command adds the new one). Never delete or replace them.
- Test suites: `npm test`, `npm run test:flow`, `npm run test:ui`, `npm run test:perf`, `npm run test:contrast`,
  `npm run test:a11y`, `npm run test:pwa` (or `npm run test:all`). Owner's rule (saves session limits): run only the tests for the parts that changed (e.g. `node --test tests/clock.test.js`); the full suite only when asked.

## Product rules (do not break)
- The admin stays protected: `/admin` and `/api/admin` answer 404 until the browser has opened the staff sign-in (the footer
  "Staff login" link, or the private STAFF_PATH address). Since v8.22 that one sign-in is for every role, the Super Admin included
  (owner's decision; no separate Super Admin address). Staff still sign in with password (+2FA if on).
- Payments: a TrxID alone never verifies a payment; payment verification and booking approval are separate steps.
- Sample data is always labelled SAMPLE. Never claim SMS / WhatsApp / e-mail / payment gateways work until configured and tested.
- Never use photos of real athletes or celebrities. Customers only see their own records; staff follow least privilege.
- Payment and audit history are append-only.
- Never put secrets (API keys, passwords) in the code, the zip, GitHub or chat logs.

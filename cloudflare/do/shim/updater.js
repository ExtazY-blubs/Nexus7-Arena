'use strict';
// Cloudflare replacement for src/updater.js. On Cloudflare there is no PC to update: every push to GitHub `main` is
// tested and deployed by GitHub Actions (.github/workflows/cloudflare.yml), so Admin > System shows that instead.
const { version } = require('../files.gen.js').__meta;
const EVERY_H = () => 0;
const note = 'On Cloudflare, updates are deployed from GitHub automatically after the tests pass. Nothing to do here.';
async function status() {
  const settings = require('../../../src/settings');
  return { version, git: false, connected: false, commit: null, latest: null, latest_version: null, available: false, auto: true, every_hours: 0,
    supervised: false, busy: false, last: settings.get('update_last') || null, repo: '', platform: 'cloudflare', note };
}
async function apply() { throw Object.assign(new Error(note), { status: 400 }); }
module.exports = {
  status, apply, auto: async () => null, autoTick: () => undefined, EVERY_H, isConnected: () => false, supervised: () => false,
  requestRestart: () => false, checkRestart: () => undefined, DEFAULT_REPO: '',
};

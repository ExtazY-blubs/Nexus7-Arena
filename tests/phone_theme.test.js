'use strict';
// v8.19.1 Phones: the light theme is never repainted dark by the browser's "dark mode for websites", and a new
// version replaces the cached one on its own (no stale home page without the newest sections).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const read = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');

test('light theme opts out of forced dark; dark theme declares dark', () => {
  const tk = read('public/assets/css/tokens.css');
  assert.match(tk, /\[data-theme="light"\] \{[^}]*color-scheme: only light;/);
  assert.match(tk, /color-scheme: dark;/);
});

test('service worker takes over right after install; pages reload into the new version', () => {
  const sw = read('public/sw.js');
  assert.match(sw, /c\.addAll\(SHELL\)\)\.then\(\(\) => self\.skipWaiting\(\)\)/);
  assert.match(sw, /clients\.claim\(\)/);
  const app = read('public/assets/js/app.js');
  assert.match(app, /if \(!typing\(\)\) \{ wantUpdate = true; w\.postMessage\('skipWaiting'\); return; \}/);
  assert.match(app, /reg\.update\(\)\.catch/);
});

test('home gallery + live snapshots have no phone-only hiding rule', () => {
  const css = read('public/assets/css/app.css');
  assert.doesNotMatch(css, /#gallery[^{]*\{[^}]*display: none/);
  assert.doesNotMatch(css, /\.gal-split[^{]*\{[^}]*display: none/);
  assert.match(read('public/assets/js/home.js'), /<section class="band" id="gallery"/);
});

test('desktop hero spans the full width and grows with its content (no height cap pushing text under the header)', () => {
  const css = read('public/assets/css/app.css');
  assert.match(css, /#main > \.hero \{ width: 100%; max-width: none; \}/);
  assert.match(css, /#main > \.hero \{ aspect-ratio: auto; max-height: none; height: auto; min-height: max\(560px, min\(88vh, 56\.25vw\)\); \}/);
});

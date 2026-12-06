'use strict';
// v8.18 Venue location: one shared config; map provider by device; no old coordinates or map links anywhere live.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const V = require('../public/assets/js/venue.js');

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15';
const ANDROID = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Mobile Safari/537.36';
const WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/158.0 Safari/537.36';
const LINUX = 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';

test('map provider: Apple only on iPhone / iPad (incl. iPadOS desktop mode), Google everywhere else', () => {
  const p = V.getPreferredMapProvider;
  assert.equal(p(IPHONE, 'iPhone', 5), 'apple');
  assert.equal(p(MAC, 'MacIntel', 5), 'apple', 'iPadOS Safari reports Macintosh + touch');
  assert.equal(p(MAC, 'MacIntel', 0), 'google', 'a real Mac has no touch screen');
  assert.equal(p(ANDROID, 'Linux armv8l', 5), 'google');
  assert.equal(p(WIN, 'Win32', 0), 'google');
  assert.equal(p(WIN, 'Win32', 10), 'google', 'Windows touch laptop');
  assert.equal(p(LINUX, 'Linux x86_64', 0), 'google');
  assert.equal(p(undefined, undefined, undefined), 'google');
});

test('every map link uses the new coordinates and Plus Code', () => {
  const { VENUE } = V;
  assert.equal(VENUE.name, 'Nexus7 Arena'); assert.equal(VENUE.plusCode, 'XCQJ+JJQ Gazipur');
  assert.equal(VENUE.lat, 23.9890879); assert.equal(VENUE.lng, 90.4316026);
  assert.equal(V.mapUrl('google', 'place'), 'https://maps.app.goo.gl/uCRPNjwc67SQvssPA?g_st=ac');
  assert.equal(V.mapUrl('google', 'directions'), 'https://www.google.com/maps/dir/?api=1&destination=23.9890879,90.4316026');
  assert.equal(V.mapUrl('apple', 'place'), 'https://maps.apple.com/?q=Nexus7+Arena&ll=23.9890879,90.4316026&z=16');
  assert.equal(V.mapUrl('apple', 'directions'), 'https://maps.apple.com/?daddr=23.9890879,90.4316026&q=Nexus7+Arena&dirflg=d');
  assert.match(VENUE.google.embed, /q=23\.9890879,90\.4316026&z=16&output=embed/);
  assert.equal(V.label('apple', 'place', 'en'), 'Open in Apple Maps'); assert.equal(V.label('apple', 'place', 'bn'), 'অ্যাপল ম্যাপে দেখুন');
  assert.equal(V.label('google', 'place', 'en'), 'Open in Google Maps'); assert.equal(V.label('google', 'place', 'bn'), 'গুগল ম্যাপে দেখুন');
  assert.equal(V.label('apple', 'directions', 'en'), 'Directions (Apple Maps)'); assert.equal(V.label('google', 'directions', 'en'), 'Directions (Google Maps)');
});

test('no stale coordinates or old map links in live code (history migrations and generated files excluded)', () => {
  const root = path.join(__dirname, '..');
  const skip = (rel) => /^(node_modules|versions|\.git|tests|cloudflare\/(node_modules|dist|dist-worker|migrations|\.wrangler)|cloudflare\/do\/migrations\.gen\.js|cloudflare\/seed\.sql|public\/images)/.test(rel)
    || (/^db\/migrations\/(\d{3})_/.test(rel) && +/^db\/migrations\/(\d{3})_/.exec(rel)[1] < 37); // append-only history
  const files = [];
  (function walk(d) {
    for (const e of fs.readdirSync(d, { withFileTypes: true })) {
      const abs = path.join(d, e.name), rel = path.relative(root, abs).split(path.sep).join('/');
      if (skip(rel)) continue;
      if (e.isDirectory()) walk(abs); else if (/\.(js|mjs|html|css|json|sql|md)$/.test(e.name) && !/VERSIONS\.md|CHANGELOG/.test(e.name)) files.push([rel, abs]);
    }
  })(root);
  const stale = /23\.78\d{2}|90\.41[05]\d|23\.875\d|90\.379\d|23\.9999|90\.4203|maps\.google\.com\/(maps)?\?q=|google\.com\/maps\?q=(?!(23\.9890879|\$\{LAT\})(,|%2C)(90\.4316026|\$\{LNG\}))|Uttara,Dhaka/;
  const hits = files.filter(([, abs]) => stale.test(fs.readFileSync(abs, 'utf8'))).map(([rel]) => rel);
  assert.deepEqual(hits, []);
});

test('bottom "Open Map" button and every map link resolve through the device helper', () => {
  const live = fs.readFileSync(path.join(__dirname, '../public/assets/js/live-photos.js'), 'utf8');
  assert.match(live, /class="live-bar"[\s\S]*data-map="place"/, 'Open Map button is a data-map link');
  const venue = fs.readFileSync(path.join(__dirname, '../public/assets/js/venue.js'), 'utf8');
  assert.match(venue, /function apply[\s\S]*getPreferredMapProvider\(nav\.userAgent, nav\.platform, nav\.maxTouchPoints\)[\s\S]*a\.href = mapUrl\(provider, kind\)/);
  // Every page loads venue.js before app.js, and no inline handlers were added.
  const pub = path.join(__dirname, '../public');
  for (const f of fs.readdirSync(pub).filter((x) => x.endsWith('.html'))) {
    const html = fs.readFileSync(path.join(pub, f), 'utf8');
    if (!html.includes('/assets/js/app.js')) continue;
    assert.ok(html.indexOf('/assets/js/venue.js') > -1 && html.indexOf('/assets/js/venue.js') < html.indexOf('/assets/js/app.js'), f);
    assert.doesNotMatch(html, /\son[a-z]+="/, f);
  }
});

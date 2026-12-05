'use strict';
// v8.5 shared hosting mode: the host's scheduler calls /api/cron with a secret header (404 otherwise), and the screenshot
// reader is switched off (payments go to manual review) when SHARED_HOSTING=1.
process.env.CRON_TOKEN = 'test-cron-token-'.padEnd(32, 'c');
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const agent = require('../src/paymentVerificationAgent');

before(() => T.start());
after(() => { delete process.env.SHARED_HOSTING; T.stop(); });

test('/api/cron: 404 without or with a wrong token, 200 with the right one, never in the URL', async () => {
  const c = new T.Client();
  assert.equal((await c.req('GET', '/api/cron')).status, 404);
  assert.equal((await c.req('GET', '/api/cron', undefined, { 'x-cron-token': 'wrong' })).status, 404);
  assert.equal((await c.req('GET', '/api/cron/' + process.env.CRON_TOKEN)).status, 404);
  const ok = await c.req('GET', '/api/cron', undefined, { 'x-cron-token': process.env.CRON_TOKEN });
  assert.equal(ok.status, 200); assert.equal(ok.data.ok, true); assert.equal(typeof ok.data.nightly, 'boolean');
  assert.equal((await c.req('POST', '/api/cron', {}, { 'x-cron-token': process.env.CRON_TOKEN })).status, 200, 'POST works too (no CSRF for the scheduler)');
});

test('SHARED_HOSTING=1: the screenshot reader is off, so the payment is accepted for manual review', async () => {
  process.env.SHARED_HOSTING = '1';
  try {
    const r = await agent.verify(Buffer.from('not even an image'), 'ABCDEFGHIJ');
    assert.equal(r.status, 'unavailable'); assert.match(r.error, /shared hosting/);
  } finally { delete process.env.SHARED_HOSTING; }
});

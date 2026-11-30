'use strict';
// v5.7: picture code on new customer accounts.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const T = require('./helpers/setup');
const { Client } = T;
const captcha = require('../src/captcha');

before(async () => { await T.start(); });
after(() => T.stop());

const form = (n) => ({ full_name: 'Sample Captcha ' + n, mobile: '0181' + String(1000000 + n).slice(-7), password: 'sample-pass-123', confirm_password: 'sample-pass-123', terms: true });

test('at least 1,000,000 different codes, drawn without any letters in the picture file', () => {
  assert.ok(captcha.COMBINATIONS >= 1e6); assert.equal(captcha.COMBINATIONS, 31 ** 5);
  assert.equal(new Set(captcha.SET).size, 31);
  for (const bad of ['0', 'O', '1', 'I', 'L']) assert.ok(!captcha.SET.includes(bad), bad + ' is easy to misread');
  const seen = new Set();
  for (let i = 0; i < 300; i++) {
    const c = captcha.issue(); seen.add(c._answer);
    const svg = Buffer.from(c.image.split(',')[1], 'base64').toString();
    assert.doesNotMatch(svg, /<text|<script|on\w+=/i);
  }
  assert.ok(seen.size > 290, 'codes repeat too often');
});

test('a new account needs the right picture code; each picture works once', async () => {
  const c = new Client();
  let r = await c.post('/api/auth/register', form(1));
  assert.equal(r.status, 400); assert.equal(r.data.error, 'captcha_failed');

  let cap = (await c.get('/api/auth/captcha')).data;
  r = await c.post('/api/auth/register', { ...form(2), captcha_token: cap.token, captcha_answer: 'ZZZZZ' === cap._answer ? 'YYYYY' : 'ZZZZZ' });
  assert.equal(r.data.error, 'captcha_failed');
  // The same picture cannot be tried again after a wrong answer.
  r = await c.post('/api/auth/register', { ...form(2), captcha_token: cap.token, captcha_answer: cap._answer });
  assert.equal(r.data.error, 'captcha_failed');

  cap = (await c.get('/api/auth/captcha')).data;
  r = await c.post('/api/auth/register', { ...form(3), captcha_token: cap.token, captcha_answer: ' ' + cap._answer.toLowerCase() + ' ' }); // small letters + spaces are fine
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // A used picture cannot create a second account.
  const c2 = new Client();
  r = await c2.post('/api/auth/register', { ...form(4), captcha_token: cap.token, captcha_answer: cap._answer });
  assert.equal(r.data.error, 'captcha_failed');
  // A forged token does not work.
  r = await c2.post('/api/auth/register', { ...form(5), captcha_token: `${Math.floor(Date.now() / 1000) + 600}.abc.forged`, captcha_answer: 'ABCDE' });
  assert.equal(r.data.error, 'captcha_failed');
});

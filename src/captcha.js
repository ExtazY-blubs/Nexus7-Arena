'use strict';
// Picture code for new customer accounts (no packages, no outside service).
// 5 characters from 31 easy-to-read symbols (no 0/O, 1/I/L) = 31^5 = 28,629,151 different codes.
// The picture is an SVG drawn on the server with per-letter tilt, offset, colour and light noise: easy for people,
// not a plain text a bot can copy. The answer is never sent to the browser (except NODE_ENV=test, for the test suite):
// the token carries an HMAC of the answer, it expires after 10 minutes and each token works once.
const crypto = require('crypto');
const db = require('./db');
const config = require('./config');
const { fail } = require('./util');

// A–Z without I, L, O (23) + digits 2–9 (8) = 31 symbols.
const SET = [...'ABCDEFGHJKMNPQRSTUVWXYZ23456789'];
const LEN = 5;
const TTL = 600;
const COMBINATIONS = SET.length ** LEN;

const sig = (v) => crypto.createHmac('sha256', config.sessionSecret).update('cap:' + v).digest('base64url').slice(0, 24);
const rnd = (a, b) => a + crypto.randomInt(0, 1e6) / 1e6 * (b - a);

// Each symbol is drawn as hand-made strokes in a 10 x 14 box (no <text>: the picture file contains no letters).
const G = {
  A: 'M0 14 L5 0 L10 14 M2 9 L8 9', B: 'M0 0 L0 14 L6 14 Q10 14 10 10.5 Q10 7 6 7 L0 7 M0 0 L5 0 Q9 0 9 3.5 Q9 7 6 7',
  C: 'M10 2 Q8 0 5 0 Q0 0 0 7 Q0 14 5 14 Q8 14 10 12', D: 'M0 0 L0 14 L4 14 Q10 14 10 7 Q10 0 4 0 L0 0',
  E: 'M10 0 L0 0 L0 14 L10 14 M0 7 L7 7', F: 'M10 0 L0 0 L0 14 M0 7 L7 7', G: 'M10 2 Q8 0 5 0 Q0 0 0 7 Q0 14 5 14 Q10 14 10 8 L6 8',
  H: 'M0 0 L0 14 M10 0 L10 14 M0 7 L10 7', J: 'M10 0 L10 10 Q10 14 5 14 Q1 14 0 11', K: 'M0 0 L0 14 M10 0 L0 8 M3 6 L10 14',
  M: 'M0 14 L0 0 L5 8 L10 0 L10 14', N: 'M0 14 L0 0 L10 14 L10 0', P: 'M0 14 L0 0 L6 0 Q10 0 10 3.5 Q10 7 6 7 L0 7',
  Q: 'M5 0 Q0 0 0 7 Q0 14 5 14 Q10 14 10 7 Q10 0 5 0 M6 10 L10 14', R: 'M0 14 L0 0 L6 0 Q10 0 10 3.5 Q10 7 6 7 L0 7 M5 7 L10 14',
  S: 'M10 2 Q8 0 5 0 Q0 0 0 3.5 Q0 7 5 7 Q10 7 10 10.5 Q10 14 5 14 Q2 14 0 12', T: 'M0 0 L10 0 M5 0 L5 14',
  U: 'M0 0 L0 10 Q0 14 5 14 Q10 14 10 10 L10 0', V: 'M0 0 L5 14 L10 0', W: 'M0 0 L2.5 14 L5 5 L7.5 14 L10 0',
  X: 'M0 0 L10 14 M10 0 L0 14', Y: 'M0 0 L5 7 L10 0 M5 7 L5 14', Z: 'M0 0 L10 0 L0 14 L10 14',
  2: 'M0 3 Q1 0 5 0 Q10 0 10 4 Q10 7 0 14 L10 14', 3: 'M0 1 Q2 0 5 0 Q10 0 10 3.5 Q10 7 5 7 Q10 7 10 10.5 Q10 14 5 14 Q2 14 0 13 M3 7 L5 7',
  4: 'M8 14 L8 0 L0 10 L10 10', 5: 'M10 0 L1 0 L0 6 Q2 5 5 5 Q10 5 10 9.5 Q10 14 5 14 Q2 14 0 12',
  6: 'M9 1 Q7 0 5 0 Q0 0 0 8 Q0 14 5 14 Q10 14 10 9.5 Q10 5 5 5 Q1 5 0 8', 7: 'M0 0 L10 0 L4 14',
  8: 'M5 7 Q0 7 0 3.5 Q0 0 5 0 Q10 0 10 3.5 Q10 7 5 7 Q0 7 0 10.5 Q0 14 5 14 Q10 14 10 10.5 Q10 7 5 7',
  9: 'M10 6 Q9 9 5 9 Q0 9 0 4.5 Q0 0 5 0 Q10 0 10 6 Q10 14 5 14 Q3 14 1 13',
};
// Every number gets a small random wobble, so the same symbol never has the same shape twice.
const wobble = (d) => d.replace(/-?\d+(\.\d+)?/g, (n) => (+n + rnd(-0.45, 0.45)).toFixed(2));
function picture(code) {
  const W = 200, H = 64;
  const hue = crypto.randomInt(0, 360);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  s += `<rect width="${W}" height="${H}" rx="12" fill="hsl(${hue},30%,95%)"/>`;
  for (let i = 0; i < 5; i++) {
    s += `<path d="M${rnd(0, 40).toFixed(1)} ${rnd(8, H - 8).toFixed(1)} C ${rnd(40, 90).toFixed(1)} ${rnd(0, H).toFixed(1)}, ${rnd(100, 160).toFixed(1)} ${rnd(0, H).toFixed(1)}, ${rnd(160, W).toFixed(1)} ${rnd(8, H - 8).toFixed(1)}" stroke="hsl(${(hue + i * 60) % 360},45%,${rnd(55, 75).toFixed(0)}%)" stroke-width="${rnd(1, 2.2).toFixed(1)}" fill="none"/>`;
  }
  for (let i = 0; i < 28; i++) s += `<circle cx="${rnd(0, W).toFixed(1)}" cy="${rnd(0, H).toFixed(1)}" r="${rnd(0.6, 1.8).toFixed(1)}" fill="hsl(${crypto.randomInt(0, 360)},40%,60%)"/>`;
  const step = (W - 30) / LEN;
  const glyphs = [...code].map((ch, i) => {
    const x = 16 + i * step + rnd(-3, 3), y = rnd(10, 18), rot = rnd(-18, 18), sx = rnd(2.0, 2.4), sy = rnd(2.4, 2.9);
    return `<path d="${wobble(G[ch])}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)} 5 7) scale(${sx.toFixed(2)} ${sy.toFixed(2)})" fill="none" stroke="hsl(${(hue + 180 + crypto.randomInt(-40, 40)) % 360},55%,${rnd(22, 34).toFixed(0)}%)" stroke-width="${rnd(1.1, 1.4).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" vector-effect="none"/>`;
  });
  // Drawn in a random order, so the file order does not give the reading order either.
  for (let i = glyphs.length - 1; i > 0; i--) { const j = crypto.randomInt(0, i + 1); [glyphs[i], glyphs[j]] = [glyphs[j], glyphs[i]]; }
  s += glyphs.join('');
  s += `<path d="M5 ${rnd(20, 44).toFixed(1)} Q ${W / 2} ${rnd(0, H).toFixed(1)} ${W - 5} ${rnd(20, 44).toFixed(1)}" stroke="hsl(${hue},35%,45%)" stroke-width="1.4" fill="none" opacity=".7"/>`;
  return s + '</svg>';
}

function issue() {
  const code = Array.from({ length: LEN }, () => SET[crypto.randomInt(0, SET.length)]).join('');
  const exp = db.now() + TTL;
  const nonce = crypto.randomBytes(9).toString('base64url');
  const out = {
    token: `${exp}.${nonce}.${sig(`${code}.${exp}.${nonce}`)}`,
    image: 'data:image/svg+xml;base64,' + Buffer.from(picture(code)).toString('base64'),
    length: LEN,
  };
  if (process.env.NODE_ENV === 'test') out._answer = code;
  return out;
}

const used = new Map();
function verify(token, answer) {
  const [exp, nonce, s] = String(token || '').split('.');
  const a = String(answer || '').trim().toUpperCase().replace(/\s+/g, '');
  if (!exp || !nonce || !s || +exp < db.now()) fail(400, 'captcha_failed', 'The picture code expired. Please type the new one.', { fields: { captcha_answer: 'Type the code from the new picture.' } });
  if (used.has(nonce)) fail(400, 'captcha_failed', 'Please type the code from the new picture.', { fields: { captcha_answer: 'Type the code from the new picture.' } });
  const want = Buffer.from(sig(`${a}.${exp}.${nonce}`)), got = Buffer.from(s);
  const ok = a.length === LEN && want.length === got.length && crypto.timingSafeEqual(want, got); // a forged token of another length is just wrong
  used.set(nonce, +exp); // one try per picture, right or wrong
  if (used.size > 20000) for (const [k, v] of used) if (v < db.now()) used.delete(k);
  if (!ok) fail(400, 'captcha_failed', 'The picture code is not right. Please try the new picture.', { fields: { captcha_answer: 'That code is not right.' } });
  return true;
}

module.exports = { issue, verify, COMBINATIONS, LEN, SET };

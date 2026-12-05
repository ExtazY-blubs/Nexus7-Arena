// Port of src/captcha.js — picture code for new customer accounts (no packages, no outside service).
// 5 symbols from 31 easy-to-read ones = 28,629,151 codes; SVG drawn from strokes (no <text>); the token carries an HMAC
// of the answer, expires after 10 minutes and works once. Workers keep no memory between requests, so "used once" is
// recorded in D1 (rate_limits row "capn:<nonce>", removed by the daily sweep) instead of an in-memory Map.
import { hmac, randomToken, safeEqual } from './crypto';
import { now, run } from './db';
import { fail } from './http';

const SET = [...'ABCDEFGHJKMNPQRSTUVWXYZ23456789'];
export const LEN = 5;
const TTL = 600;

/** Uniform random integer in [a, b) — like crypto.randomInt. */
function randomInt(a: number, b: number): number {
  const range = b - a, lim = Math.floor(0x100000000 / range) * range;
  const u = new Uint32Array(1);
  do crypto.getRandomValues(u); while (u[0] >= lim);
  return a + (u[0] % range);
}
const rnd = (a: number, b: number) => a + (randomInt(0, 1e6) / 1e6) * (b - a);

const G: Record<string, string> = {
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
const wobble = (d: string) => d.replace(/-?\d+(\.\d+)?/g, (n) => (+n + rnd(-0.45, 0.45)).toFixed(2));

function picture(code: string): string {
  const W = 200, H = 64;
  const hue = randomInt(0, 360);
  let s = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`;
  s += `<rect width="${W}" height="${H}" rx="12" fill="hsl(${hue},30%,95%)"/>`;
  for (let i = 0; i < 5; i++) {
    s += `<path d="M${rnd(0, 40).toFixed(1)} ${rnd(8, H - 8).toFixed(1)} C ${rnd(40, 90).toFixed(1)} ${rnd(0, H).toFixed(1)}, ${rnd(100, 160).toFixed(1)} ${rnd(0, H).toFixed(1)}, ${rnd(160, W).toFixed(1)} ${rnd(8, H - 8).toFixed(1)}" stroke="hsl(${(hue + i * 60) % 360},45%,${rnd(55, 75).toFixed(0)}%)" stroke-width="${rnd(1, 2.2).toFixed(1)}" fill="none"/>`;
  }
  for (let i = 0; i < 28; i++) s += `<circle cx="${rnd(0, W).toFixed(1)}" cy="${rnd(0, H).toFixed(1)}" r="${rnd(0.6, 1.8).toFixed(1)}" fill="hsl(${randomInt(0, 360)},40%,60%)"/>`;
  const step = (W - 30) / LEN;
  const glyphs = [...code].map((ch, i) => {
    const x = 16 + i * step + rnd(-3, 3), y = rnd(10, 18), rot = rnd(-18, 18), sx = rnd(2.0, 2.4), sy = rnd(2.4, 2.9);
    return `<path d="${wobble(G[ch])}" transform="translate(${x.toFixed(1)} ${y.toFixed(1)}) rotate(${rot.toFixed(1)} 5 7) scale(${sx.toFixed(2)} ${sy.toFixed(2)})" fill="none" stroke="hsl(${(hue + 180 + randomInt(-40, 40) + 360) % 360},55%,${rnd(22, 34).toFixed(0)}%)" stroke-width="${rnd(1.1, 1.4).toFixed(2)}" stroke-linecap="round" stroke-linejoin="round" vector-effect="none"/>`;
  });
  for (let i = glyphs.length - 1; i > 0; i--) { const j = randomInt(0, i + 1); [glyphs[i], glyphs[j]] = [glyphs[j], glyphs[i]]; }
  s += glyphs.join('');
  s += `<path d="M5 ${rnd(20, 44).toFixed(1)} Q ${W / 2} ${rnd(0, H).toFixed(1)} ${W - 5} ${rnd(20, 44).toFixed(1)}" stroke="hsl(${hue},35%,45%)" stroke-width="1.4" fill="none" opacity=".7"/>`;
  return s + '</svg>';
}

const sig = async (secret: string, v: string) => (await hmac(secret, 'cap:' + v)).slice(0, 24);

export async function issue(secret: string, revealAnswer = false) {
  const code = Array.from({ length: LEN }, () => SET[randomInt(0, SET.length)]).join('');
  const exp = now() + TTL;
  const nonce = randomToken(9);
  const out: { token: string; image: string; length: number; _answer?: string } = {
    token: `${exp}.${nonce}.${await sig(secret, `${code}.${exp}.${nonce}`)}`,
    image: 'data:image/svg+xml;base64,' + btoa(picture(code)),
    length: LEN,
  };
  if (revealAnswer) out._answer = code; // test environment only (same as NODE_ENV=test in Node)
  return out;
}

/** One-use nonce for captcha / human-check tokens. Returns false when it was used before. */
export async function useNonce(db: D1Database, kind: string, nonce: string): Promise<boolean> {
  const r = await run(db, 'INSERT INTO rate_limits(bucket, count, window_start) VALUES (?, 1, ?) ON CONFLICT(bucket) DO NOTHING', `${kind}:${nonce}`, now());
  return (r.meta.changes ?? 0) > 0;
}

export async function verify(db: D1Database, secret: string, token: unknown, answer: unknown): Promise<true> {
  const [exp, nonce, s] = String(token || '').split('.');
  const a = String(answer || '').trim().toUpperCase().replace(/\s+/g, '');
  const again = { fields: { captcha_answer: 'Type the code from the new picture.' } };
  if (!exp || !nonce || !s || +exp < now()) fail(400, 'captcha_failed', 'The picture code expired. Please type the new one.', again);
  if (!(await useNonce(db, 'capn', nonce))) fail(400, 'captcha_failed', 'Please type the code from the new picture.', again); // one try per picture
  const ok = a.length === LEN && safeEqual(await sig(secret, `${a}.${exp}.${nonce}`), s);
  if (!ok) fail(400, 'captcha_failed', 'The picture code is not right. Please try the new picture.', { fields: { captcha_answer: 'That code is not right.' } });
  return true;
}

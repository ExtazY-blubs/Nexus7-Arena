'use strict';
// v8.4 In-app payment verification agent: reads the bKash TrxID from the customer's screenshot (offline OCR, no external
// service) and compares it with the TrxID the customer typed. It NEVER approves anything: a match only stamps the payment
// "Agent Verified" so staff can check it faster; payment verification and booking approval stay separate staff steps.
//
//   match       -> the payment is stored with agent_verified = 1, agent_extracted_trx_id, agent_verified_at
//   mismatch    -> 422, nothing stored ("Transaction ID mismatch ...")
//   unreadable  -> 422, nothing stored ("Could not verify TrxID from the screenshot ...")
//   unavailable -> the OCR engine itself failed (not the customer's fault): stored for normal manual review, agent_verified = 0
//
// Engine: tesseract.js with the English model shipped in node_modules (@tesseract.js-data/eng), ONE worker reused for every
// request, a semaphore so only one recognition runs at a time, and a 15 s timeout per recognition. Pass 1 reads a cleaned
// image (EXIF auto-orient, upscaled to >= 1400 px wide, grayscale + normalise, inverted when the screenshot is dark);
// pass 2 (only if pass 1 found no matching TrxID) reads a hard black / white threshold of the same image.
const path = require('path');

const TRX_RE = /^[A-Z0-9]{10}$/;
const MIN_WIDTH = 1400;
const TIMEOUT_MS = 15000;
const MSG = {
  trx_mismatch: 'Transaction ID mismatch: The TrxID in your screenshot does not match the TrxID you entered.',
  trx_unreadable: 'Could not verify TrxID from the screenshot. Please upload a clear, uncropped bKash screenshot.',
};

// ------------------------------------------------------------ engine (tesseract.js, one shared worker)
let worker = null, starting = null;
async function getWorker() {
  if (worker) return worker;
  if (!starting) {
    starting = (async () => {
      const { createWorker, OEM } = require('tesseract.js');
      const data = path.dirname(require.resolve('@tesseract.js-data/eng/package.json'));
      const w = await createWorker('eng', OEM.LSTM_ONLY, { langPath: path.join(data, '4.0.0_best_int'), gzip: true, cacheMethod: 'none' });
      worker = w;
      return w;
    })().finally(() => { starting = null; });
  }
  return starting;
}
async function resetWorker() {
  const w = worker; worker = null;
  if (w) try { await w.terminate(); } catch { /* already gone */ }
}
const tesseractEngine = {
  async recognize(png) { const w = await getWorker(); return (await w.recognize(png)).data.text || ''; },
  reset: resetWorker,
};
let engine = tesseractEngine;
/** Tests swap in a mock engine: { recognize(pngBuffer, { original }) -> Promise<string> }. null restores tesseract. */
function setEngine(e) { engine = e || tesseractEngine; }

// ------------------------------------------------------------ semaphore + timeout
let busy = false;
const waiting = [];
async function withLock(fn) {
  if (busy) await new Promise((r) => waiting.push(r));
  busy = true;
  try { return await fn(); } finally { busy = false; const next = waiting.shift(); if (next) next(); }
}
function withTimeout(p, ms) {
  let timer;
  return Promise.race([p, new Promise((_, rej) => { timer = setTimeout(() => rej(Object.assign(new Error('ocr_timeout'), { timeout: true })), ms); })])
    .finally(() => clearTimeout(timer));
}

// ------------------------------------------------------------ preprocessing (sharp)
async function preprocess(buf) {
  const sharp = require('sharp');
  const rot = await sharp(buf, { failOn: 'none' }).rotate().png().toBuffer({ resolveWithObject: true }); // EXIF auto-orient
  let img = sharp(rot.data);
  const w = rot.info.width;
  if (w && w < MIN_WIDTH) img = img.resize({ width: MIN_WIDTH, kernel: 'lanczos3' });
  img = img.flatten({ background: '#ffffff' }).grayscale().normalise();
  const gray = await img.png().toBuffer();
  const mean = (await sharp(gray).stats()).channels[0].mean;
  const base = mean < 128 ? await sharp(gray).negate({ alpha: false }).png().toBuffer() : gray; // dark mode -> dark text on light
  return {
    pass1: base,
    pass2: () => sharp(base).threshold(150).png().toBuffer(), // high-contrast fallback, built only when needed
  };
}

// ------------------------------------------------------------ TrxID extraction
// OCR commonly confuses O/0 and I/L/1: compare on a folded form so "BGT4K9XZ2O" still matches "BGT4K9XZ20".
const fold = (s) => String(s || '').toUpperCase().replace(/O/g, '0').replace(/[IL]/g, '1');
const LABEL = /(TRX\s*\.?\s*ID|TRXID|TRANSACTION\s*ID|TXN\s*ID|ট্রানজেকশন\s*আইডি)/i;
/** Candidate TrxIDs, best first: tokens right after (or on the line after) a TrxID label, then any standalone 10-char token. */
function extract(text) {
  const src = String(text || '').replace(/\r/g, '');
  const lines = src.split('\n').map((l) => l.trim()).filter(Boolean);
  const out = [];
  const add = (tok) => { const t = tok.toUpperCase(); if (TRX_RE.test(t) && /[A-Z]/.test(t) && !out.includes(t)) out.push(t); };
  const tokens = (s) => s.toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);
  lines.forEach((l, i) => {
    const m = l.match(LABEL);
    if (!m) return;
    const after = l.slice(m.index + m[0].length);
    tokens(after).forEach(add);
    if (lines[i + 1]) tokens(lines[i + 1]).forEach(add);
  });
  const labelled = out.length;
  for (const l of lines) for (const t of tokens(l)) {
    if (t.length === 10 && /\d/.test(t)) add(t); // standalone: 10 chars, letters AND digits (skips words and phone numbers)
  }
  return { candidates: out, labelled };
}
function decide(text, entered) {
  const { candidates, labelled } = extract(text);
  const want = fold(entered);
  const hit = candidates.find((c) => fold(c) === want);
  if (hit) return { status: 'match', extracted: hit };
  if (candidates.length) return { status: 'mismatch', extracted: candidates[0], labelled: labelled > 0 };
  return { status: 'unreadable', extracted: null };
}

/**
 * Verify one screenshot against the TrxID the customer entered.
 * Returns { status: 'match' | 'mismatch' | 'unreadable' | 'unavailable', extracted, passes, ms }.
 */
async function verify(buffer, enteredTrx) {
  const t0 = Date.now();
  // shared hosting (SHARED_HOSTING=1): too little memory for OCR; the payment goes to normal manual review
  if (process.env.SHARED_HOSTING === '1') return { status: 'unavailable', extracted: null, passes: 0, ms: 0, error: 'disabled on shared hosting' };
  const entered = String(enteredTrx || '').toUpperCase().replace(/\s+/g, '');
  let prep;
  try { prep = await preprocess(buffer); } catch { return { status: 'unreadable', extracted: null, passes: 0, ms: Date.now() - t0 }; }
  try {
    return await withLock(async () => {
      const r1 = decide(await withTimeout(engine.recognize(prep.pass1, { original: buffer, pass: 1 }), TIMEOUT_MS), entered);
      if (r1.status === 'match') return { ...r1, passes: 1, ms: Date.now() - t0 };
      const r2 = decide(await withTimeout(engine.recognize(await prep.pass2(), { original: buffer, pass: 2 }), TIMEOUT_MS), entered);
      if (r2.status === 'match') return { ...r2, passes: 2, ms: Date.now() - t0 };
      const best = r1.status === 'mismatch' ? r1 : r2; // a TrxID was read but differs -> mismatch; nothing read -> unreadable
      return { ...best, passes: 2, ms: Date.now() - t0 };
    });
  } catch (e) {
    if (e && e.timeout && engine.reset) await engine.reset(); // a stuck worker is replaced on the next request
    return { status: 'unavailable', extracted: null, passes: 0, ms: Date.now() - t0, error: e && e.message };
  }
}

module.exports = { verify, extract, decide, fold, preprocess, setEngine, terminate: resetWorker, MSG, TRX_RE, TIMEOUT_MS, MIN_WIDTH };

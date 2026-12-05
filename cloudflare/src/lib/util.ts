// Port of src/util.js (same rules, same output).
import { first, run } from './db';

/** Bangladesh mobile: accepts 01XXXXXXXXX, +8801XXXXXXXXX, 8801XXXXXXXXX. Returns 01XXXXXXXXX or null. */
export function normMobile(v: unknown): string | null {
  if (typeof v !== 'string') return null;
  let s = v.replace(/[\s-]/g, '');
  s = s.replace(/[০-৯]/g, (c) => String(c.charCodeAt(0) - 0x09e6)); // Bangla digits -> ASCII
  if (s.startsWith('+880')) s = s.slice(3);
  else if (s.startsWith('880')) s = s.slice(2);
  return /^01[3-9]\d{8}$/.test(s) ? s : null;
}

/** null = empty, undefined = invalid, string = normalised address. */
export function normEmail(v: unknown): string | null | undefined {
  if (v == null || v === '') return null;
  const s = String(v).trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s) && s.length <= 200 ? s : undefined;
}

export function str(v: unknown, max = 200): string {
  if (v == null) return '';
  return String(v).trim().slice(0, max);
}

export function int(v: unknown): number | null {
  const n = typeof v === 'number' ? v : parseInt(String(v), 10);
  return Number.isSafeInteger(n) ? n : null;
}

/** Atomic counter: one statement, so two requests can never get the same number. */
export async function nextSeq(db: D1Database, name: string): Promise<number> {
  const r = await first<{ value: number }>(db, `INSERT INTO sequences(name, value) VALUES (?, 1)
    ON CONFLICT(name) DO UPDATE SET value = value + 1 RETURNING value`, name);
  return r!.value;
}

// Crockford-style alphabet without ambiguous characters.
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function randomCode(len: number): string {
  const bytes = crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (let i = 0; i < len; i++) out += ALPHA[bytes[i] % ALPHA.length];
  return out;
}

/** Blueprint §26 record IDs: N7-<TYPE>-YYYYMMDD-XXXX (unique per day and type). */
export async function makeId(db: D1Database, type: string, ymd: string): Promise<string> {
  const day = String(ymd).replace(/-/g, '');
  const n = await nextSeq(db, `id:${type}:${day}`);
  return `N7-${type}-${day}-${String(n).padStart(4, '0')}`;
}

export { run };

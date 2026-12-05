// Port of src/time.js. Asia/Dhaka is UTC+6 all year (no daylight saving since 2009), so a fixed offset is exact.
export const OFFSET = 6 * 3600;
export const pad = (n: number, w = 2) => String(n).padStart(w, '0');

/** Local business date + minute-of-day -> Unix seconds. minute may exceed 1440 (next day). */
export function toEpoch(dateStr: string, minute: number): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr || '');
  if (!m) throw new Error('bad date');
  return Date.UTC(+m[1], +m[2] - 1, +m[3]) / 1000 + minute * 60 - OFFSET;
}

export function parts(epoch: number) {
  const d = new Date((epoch + OFFSET) * 1000);
  return {
    date: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
    ymd: `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}`,
    minute: d.getUTCHours() * 60 + d.getUTCMinutes(),
    dow: d.getUTCDay(),
    hh: d.getUTCHours(),
    mm: d.getUTCMinutes(),
  };
}

export const today = (nowSec = Math.floor(Date.now() / 1000)) => parts(nowSec).date;
export const addDays = (dateStr: string, n: number) => parts(toEpoch(dateStr, 0) + n * 86400).date;
export function isValidDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s || '')) return false;
  return parts(toEpoch(s, 0)).date === s;
}
export function fmtTime(epoch: number): string {
  const p = parts(epoch);
  return `${((p.hh + 11) % 12) + 1}:${pad(p.mm)} ${p.hh < 12 ? 'AM' : 'PM'}`;
}
/** v8.2 The ONE date format of the platform: dd/mm/yy in Asia/Dhaka. */
export function fmtDate(epoch: number): string {
  const d = new Date((epoch + OFFSET) * 1000);
  return `${pad(d.getUTCDate())}/${pad(d.getUTCMonth() + 1)}/${pad(d.getUTCFullYear() % 100)}`;
}
export function fmtYmd(s: string): string { const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s || ''); return m ? `${m[3]}/${m[2]}/${m[1].slice(2)}` : (s || ''); }
export const fmtDateTime = (epoch: number) => `${fmtDate(epoch)} ${fmtTime(epoch)}`;
/** Business day: 06:00 to 02:59 next morning counts as one day. */
export const BUSINESS_DAY_START_MIN = 6 * 60;
export const businessDate = (epoch = Math.floor(Date.now() / 1000)) => parts(epoch - BUSINESS_DAY_START_MIN * 60).date;
export function businessRange(dateStr: string): [number, number] { const s = toEpoch(dateStr, BUSINESS_DAY_START_MIN); return [s, s + 86400]; }
export const fmtMinute = (m: number) => fmtTime(toEpoch('2026-01-01', m));

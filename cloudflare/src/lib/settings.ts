// Port of src/settings.js. Defaults and key lists are GENERATED from the Node file (src/generated/settings-data.ts).
import { DEFAULTS, PUBLIC_KEYS, SECRET_KEYS } from '../generated/settings-data';
import { all, first, now, run } from './db';

type Settings = Record<string, unknown>;

export async function getAll(db: D1Database): Promise<Settings> {
  const out: Settings = { ...DEFAULTS };
  for (const r of await all<{ key: string; value: string }>(db, 'SELECT key, value FROM settings')) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* ignore corrupt */ }
  }
  return out;
}

export async function get<T = unknown>(db: D1Database, key: string): Promise<T> {
  const r = await first<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key);
  if (!r) return (DEFAULTS as Settings)[key] as T;
  return JSON.parse(r.value) as T;
}

export async function set(db: D1Database, key: string, value: unknown, staffId: number | null = null): Promise<void> {
  await run(db, `INSERT INTO settings(key, value, updated_at, updated_by) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at, updated_by = excluded.updated_by`,
  key, JSON.stringify(value), now(), staffId);
}

export async function publicSettings(db: D1Database): Promise<Settings> {
  const a = await getAll(db);
  const out: Settings = {};
  for (const k of PUBLIC_KEYS) out[k] = a[k];
  return out;
}

export async function adminSettings(db: D1Database): Promise<Settings> {
  const a = await getAll(db);
  for (const k of SECRET_KEYS) delete a[k];
  return a;
}

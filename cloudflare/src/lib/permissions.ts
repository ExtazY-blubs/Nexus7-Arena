// Port of src/permissions.js. Role -> permission sets live in the database (roles, role_permissions) plus per-staff
// switches (staff_permissions). Super Admin always has every permission. Workers keep no memory between requests, so the
// sets are read per request (two small indexed queries) and cached on the request.
import { ALL } from '../generated/permissions-data';
import { all } from './db';

export { ALL };
export type StaffRow = { id: number; role: string; full_name?: string; username?: string; email?: string | null; status?: string; totp_enabled?: number };

export async function permsOfStaff(db: D1Database, staff: StaffRow): Promise<Set<string>> {
  if (staff.role === 'super_admin') return new Set(ALL);
  const [role, own] = await db.batch([
    db.prepare('SELECT perm FROM role_permissions WHERE role = ?').bind(staff.role),
    db.prepare('SELECT perm, allow FROM staff_permissions WHERE staff_id = ?').bind(staff.id),
  ]);
  const set = new Set((role.results as { perm: string }[]).map((r) => r.perm));
  for (const r of own.results as { perm: string; allow: number }[]) { if (r.allow) set.add(r.perm); else set.delete(r.perm); }
  return new Set([...set].filter((p) => ALL.includes(p)));
}

export async function permsOfRole(db: D1Database, role: string): Promise<string[]> {
  if (role === 'super_admin') return ALL.slice();
  return (await all<{ perm: string }>(db, 'SELECT perm FROM role_permissions WHERE role = ?', role)).map((r) => r.perm);
}

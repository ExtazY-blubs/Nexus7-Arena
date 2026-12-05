// Port of src/audit.js. audit_logs is append-only (database triggers refuse UPDATE/DELETE).
import { now } from './db';

export type Actor = { type: 'staff' | 'customer' | 'guest' | 'system'; id: number | null };

/** The statement, so callers can put it in the same atomic batch() as the change it records. */
export function logStmt(db: D1Database, actor: Actor | null, action: string, entity: string, entityId: unknown,
  oldValues?: unknown, newValues?: unknown, reason?: string | null, ip?: string | null): D1PreparedStatement {
  return db.prepare(`INSERT INTO audit_logs(actor_type, actor_id, action, entity, entity_id, old_values, new_values, reason, ip, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).bind(
    actor?.type || 'system', actor?.id ?? null, action, entity, entityId == null ? null : String(entityId),
    oldValues == null ? null : JSON.stringify(oldValues), newValues == null ? null : JSON.stringify(newValues),
    reason || null, ip || null, now());
}

export async function log(db: D1Database, ...a: Parameters<typeof logStmt> extends [D1Database, ...infer R] ? R : never): Promise<void> {
  await logStmt(db, ...a).run();
}

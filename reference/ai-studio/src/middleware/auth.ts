import { Request, Response, NextFunction } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';

export interface AuthUserRecord {
  id: number;
  uid: string;
  customerCode: string;
  email: string;
  fullName: string;
  mobile: string;
  avatarUrl: string;
  role: string;
  loyaltyPoints: number;
  status: string;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  dbUser?: AuthUserRecord;
}

const INITIAL_SUPER_ADMIN_EMAIL = 'a51mahfuj@gmail.com';

export const STAFF_ROLES = [
  'super_admin',
  'admin',
  'manager',
  'accountant',
  'booking_staff',
  'sales_staff',
  'viewer',
];

function generateCode(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `${prefix}-${y}${m}${d}-${rand}`;
}

export async function syncFirebaseUser(decoded: DecodedIdToken): Promise<AuthUserRecord> {
  const email = (decoded.email || '').toLowerCase();
  const fullName = decoded.name || email.split('@')[0] || 'NEXUS Player';
  const avatarUrl = decoded.picture || '';
  const initialRole = email === INITIAL_SUPER_ADMIN_EMAIL ? 'super_admin' : 'customer';

  const existing = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);
  if (existing.length > 0) {
    const row = existing[0];
    // Ensure owner always retains super_admin if email matches
    if (email === INITIAL_SUPER_ADMIN_EMAIL && row.role !== 'super_admin') {
      const updated = await db
        .update(users)
        .set({ role: 'super_admin', email, avatarUrl: avatarUrl || row.avatarUrl })
        .where(eq(users.id, row.id))
        .returning();
      return updated[0];
    }
    return row;
  }

  const inserted = await db
    .insert(users)
    .values({
      uid: decoded.uid,
      customerCode: generateCode('N7-CUS'),
      email,
      fullName,
      avatarUrl,
      role: initialRole,
      isVerified: true,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email,
        fullName,
        avatarUrl,
      },
    })
    .returning();

  return inserted[0];
}

export const optionalAuth = async (req: AuthRequest, _res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return next();
  }
  const token = authHeader.split('Bearer ')[1];
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.dbUser = await syncFirebaseUser(decoded);
  } catch {
    // Ignore invalid optional token
  }
  return next();
};

export const requireAuth = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Authentication required' });
  }
  const token = authHeader.split('Bearer ')[1];
  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    req.dbUser = await syncFirebaseUser(decoded);
    if (req.dbUser.status === 'suspended') {
      return res.status(403).json({ error: 'Account is suspended' });
    }
    return next();
  } catch (error) {
    console.error('Firebase token verification failed:', error);
    return res.status(401).json({ error: 'Invalid or expired authentication token' });
  }
};

export const requireStaff = (allowedRoles?: string[]) => {
  return async (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.dbUser) {
      return res.status(401).json({ error: 'Authentication required' });
    }
    const role = req.dbUser.role;
    if (!STAFF_ROLES.includes(role)) {
      return res.status(403).json({ error: 'Staff authorization required' });
    }
    if (allowedRoles && role !== 'super_admin' && !allowedRoles.includes(role)) {
      return res.status(403).json({ error: 'Insufficient role permissions for this module' });
    }
    return next();
  };
};

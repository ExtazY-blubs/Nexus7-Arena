import fs from 'fs';
import path from 'path';
import { Router, Request, Response } from 'express';
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../db/index.ts';
import {
  auditLogs,
  bookings,
  discounts,
  expenses,
  facilities,
  guestOtps,
  itemCategories,
  loyaltyTransactions,
  maintenanceSchedules,
  notifications,
  payments,
  playerRequests,
  posShifts,
  products,
  purchases,
  recurringBookings,
  refunds,
  resources,
  rolePermissions,
  sales,
  settings,
  stockMovements,
  tournamentMatches,
  tournaments,
  tournamentTeams,
  users,
  vouchers,
} from '../db/schema.ts';
import { ensureSeeded } from '../db/seed.ts';
import {
  AuthRequest,
  optionalAuth,
  requireAuth,
  requireStaff,
  STAFF_ROLES,
} from '../middleware/auth.ts';
import {
  calculateSlotPrice,
  checkSlotAvailability,
  generateRecurringDates,
  generateUniqueCode,
  getCurrentBusinessDate,
  getPublicSlotGrid,
  isEligibleFor72HourRefund,
  releaseExpiredHolds,
} from './bookingEngine.ts';

export const apiRouter = Router();

// Lazy idempotent initialization middleware
apiRouter.use(async (_req, res, next) => {
  try {
    await ensureSeeded();
    next();
  } catch (error) {
    console.error('Initialization failed:', error);
    res.status(503).json({ error: 'Service temporarily unavailable. Please retry shortly.' });
  }
});

async function logAudit(
  actorEmail: string,
  actorRole: string,
  action: string,
  entityType: string,
  entityId: string,
  details: string
) {
  try {
    await db.insert(auditLogs).values({
      actorEmail,
      actorRole,
      action,
      entityType,
      entityId,
      details,
    });
  } catch (e) {
    console.error('Audit log write failed:', e);
  }
}

async function createNotification(params: {
  userId?: number | null;
  audience: 'customer' | 'admin';
  type: string;
  title: string;
  message: string;
}) {
  try {
    await db.insert(notifications).values({
      userId: params.userId ?? null,
      audience: params.audience,
      type: params.type,
      title: params.title,
      message: params.message,
    });
  } catch (e) {
    console.error('Notification write failed:', e);
  }
}

function computeProductStatus(stock: number, threshold: number, currentStatus: string): string {
  if (currentStatus === 'temporarily_unavailable') return 'temporarily_unavailable';
  if (stock <= 0) return 'sold_out';
  if (stock <= threshold) return 'low_stock';
  return 'available';
}

/* ============================================================================
 * 0. HIGH-CONCURRENCY CACHING & WRITE RATE LIMITING (1,000+ concurrent visitors)
 * ========================================================================== */

interface CacheEntry<T> {
  data: T;
  expiresAt: number;
}

const OVERVIEW_CACHE_TTL_MS = 12_000;
const AVAILABILITY_CACHE_TTL_MS = 6_000;
const MAX_AVAILABILITY_CACHE_KEYS = 250;

let overviewCache: CacheEntry<unknown> | null = null;
let overviewInFlight: Promise<unknown> | null = null;

const availabilityCache = new Map<string, CacheEntry<unknown>>();
const availabilityInFlight = new Map<string, Promise<unknown>>();

export function invalidatePublicCache(): void {
  overviewCache = null;
  availabilityCache.clear();
}

// Lightweight per-IP sliding window limiter for mutating requests (protects against abuse/floods)
const writeHitsByIp = new Map<string, { count: number; resetAt: number }>();
const WRITE_WINDOW_MS = 60_000;
const MAX_WRITES_PER_MIN = 80;

apiRouter.use((req: Request, res: Response, next) => {
  if (req.method === 'POST' || req.method === 'PUT' || req.method === 'PATCH' || req.method === 'DELETE') {
    const ip = req.ip || req.socket.remoteAddress || 'unknown';
    const now = Date.now();
    const record = writeHitsByIp.get(ip);
    if (!record || now > record.resetAt) {
      writeHitsByIp.set(ip, { count: 1, resetAt: now + WRITE_WINDOW_MS });
      if (writeHitsByIp.size > 5000) {
        for (const [k, v] of writeHitsByIp) {
          if (now > v.resetAt) writeHitsByIp.delete(k);
        }
      }
    } else {
      record.count += 1;
      if (record.count > MAX_WRITES_PER_MIN) {
        res.status(429).json({ error: 'Too many requests. Please wait a moment and try again.' });
        return;
      }
    }

    // Automatically invalidate public read caches after any successful write
    res.on('finish', () => {
      if (res.statusCode < 400) {
        invalidatePublicCache();
      }
    });
  }
  next();
});

/* ============================================================================
 * 1. PUBLIC ENDPOINTS (No login required; never leaks customer PII or admin data)
 * ========================================================================== */

async function computePublicOverview() {
  await releaseExpiredHolds();
  const todayDate = getCurrentBusinessDate();
  const [
    allFacilities,
    allResources,
    allCategories,
    visibleProducts,
    allTournaments,
    openRequests,
    allSettings,
    activeDiscounts,
    todayBookings,
  ] = await Promise.all([
    db.select().from(facilities).orderBy(facilities.id),
    db.select().from(resources).orderBy(resources.id),
    db.select().from(itemCategories).where(eq(itemCategories.isActive, true)).orderBy(itemCategories.id),
    db.select().from(products).where(eq(products.isHidden, false)).orderBy(desc(products.isFeatured), products.id),
    db.select().from(tournaments).orderBy(desc(tournaments.createdAt)),
    db.select().from(playerRequests).where(eq(playerRequests.status, 'open')).orderBy(desc(playerRequests.createdAt)),
    db.select().from(settings),
    db.select().from(discounts).where(eq(discounts.isActive, true)).orderBy(discounts.id),
    db.select().from(bookings).where(eq(bookings.businessDate, todayDate)),
  ]);

  const settingsMap: Record<string, unknown> = {};
  for (const s of allSettings) {
    settingsMap[s.key] = s.valueJson;
  }

  const catById = new Map(allCategories.map((c) => [c.id, c]));
  const publicProducts = visibleProducts.map((p) => ({
    id: p.id,
    categoryId: p.categoryId,
    categoryNameEn: catById.get(p.categoryId)?.nameEn || 'Others',
    categoryNameBn: catById.get(p.categoryId)?.nameBn || 'অন্যান্য',
    nameEn: p.nameEn,
    nameBn: p.nameBn,
    description: p.description,
    imageUrl: p.imageUrl,
    sellingPrice: p.sellingPrice,
    unit: p.unit,
    availabilityStatus: p.availabilityStatus,
    isFeatured: p.isFeatured,
  }));

  const activeTodayBookings = todayBookings.filter(
    (b) => b.bookingStatus !== 'cancelled' && b.bookingStatus !== 'rejected'
  );
  const nowHourRaw = new Date().getHours();
  const currentBizHour = nowHourRaw < 3 ? nowHourRaw + 24 : nowHourRaw;

  const facilityStatus = allFacilities.map((f) => {
    const fBookings = activeTodayBookings.filter((b) =>
      f.slug === 'football' || f.slug === 'cricket'
        ? b.resourceCode === 'shared_turf'
        : b.facilitySlug === f.slug
    );
    const isActiveNow = fBookings.some(
      (b) => currentBizHour >= b.startHour && currentBizHour < b.endHour
    );
    const upcoming = fBookings
      .filter((b) => b.startHour >= currentBizHour)
      .sort((a, b) => a.startHour - b.startHour)[0];
    return {
      slug: f.slug,
      bookedToday: fBookings.length,
      isActiveNow,
      nextBookedHour: upcoming ? upcoming.startHour : null,
    };
  });

  const totalResourceSlotsToday = Math.max(allResources.filter((r) => r.isActive).length * 21, 21);
  const bookedSlotHoursToday = activeTodayBookings.reduce(
    (sum, b) => sum + Math.max(1, b.endHour - b.startHour),
    0
  );

  return {
    businessDate: todayDate,
    serverTimestamp: new Date().toISOString(),
    facilities: allFacilities,
    resources: allResources,
    categories: allCategories,
    products: publicProducts,
    tournaments: allTournaments,
    playerRequests: openRequests,
    discounts: activeDiscounts.map((d) => ({
      id: d.id,
      code: d.code,
      name: d.name,
      type: d.type,
      value: d.value,
      category: d.category,
      validUntil: d.validUntil,
    })),
    livePulse: {
      todayBookingsCount: activeTodayBookings.length,
      activeHoldsCount: activeTodayBookings.filter((b) => b.bookingStatus === 'temporary_hold').length,
      openSlotsToday: Math.max(0, totalResourceSlotsToday - bookedSlotHoursToday),
      facilityStatus,
    },
    settings: settingsMap,
  };
}

apiRouter.get('/public/overview', async (_req: Request, res: Response) => {
  try {
    const now = Date.now();
    if (overviewCache && now < overviewCache.expiresAt) {
      res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=10');
      return res.json(overviewCache.data);
    }

    if (!overviewInFlight) {
      overviewInFlight = computePublicOverview()
        .then((payload) => {
          overviewCache = { data: payload, expiresAt: Date.now() + OVERVIEW_CACHE_TTL_MS };
          return payload;
        })
        .finally(() => {
          overviewInFlight = null;
        });
    }

    const payload = await overviewInFlight;
    res.setHeader('Cache-Control', 'public, max-age=5, stale-while-revalidate=10');
    res.json(payload);
  } catch (error) {
    console.error('GET /public/overview failed:', error);
    res.status(500).json({ error: 'Unable to load facility overview' });
  }
});

apiRouter.get('/public/availability', async (req: Request, res: Response) => {
  try {
    const facilitySlug = String(req.query.facility || 'football');
    const businessDate = String(req.query.date || getCurrentBusinessDate());
    const cacheKey = `${facilitySlug}:${businessDate}`;
    const now = Date.now();

    const cached = availabilityCache.get(cacheKey);
    if (cached && now < cached.expiresAt) {
      res.setHeader('Cache-Control', 'public, max-age=3, stale-while-revalidate=6');
      return res.json(cached.data);
    }

    let pending = availabilityInFlight.get(cacheKey);
    if (!pending) {
      pending = getPublicSlotGrid(facilitySlug, businessDate)
        .then((grid) => {
          if (availabilityCache.size >= MAX_AVAILABILITY_CACHE_KEYS) {
            const firstKey = availabilityCache.keys().next().value;
            if (firstKey !== undefined) availabilityCache.delete(firstKey);
          }
          availabilityCache.set(cacheKey, { data: grid, expiresAt: Date.now() + AVAILABILITY_CACHE_TTL_MS });
          return grid;
        })
        .finally(() => {
          availabilityInFlight.delete(cacheKey);
        });
      availabilityInFlight.set(cacheKey, pending);
    }

    const grid = await pending;
    res.setHeader('Cache-Control', 'public, max-age=3, stale-while-revalidate=6');
    res.json(grid);
  } catch (error) {
    console.error('GET /public/availability failed:', error);
    res.status(400).json({ error: 'Failed to load availability grid' });
  }
});

apiRouter.get('/public/tournaments/:id', async (req: Request, res: Response) => {
  try {
    const id = Number(req.params.id);
    if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid tournament ID' });
    const [tournament] = await db.select().from(tournaments).where(eq(tournaments.id, id)).limit(1);
    if (!tournament) return res.status(404).json({ error: 'Tournament not found' });

    const [teams, matches] = await Promise.all([
      db.select().from(tournamentTeams).where(eq(tournamentTeams.tournamentId, id)).orderBy(desc(tournamentTeams.points)),
      db.select().from(tournamentMatches).where(eq(tournamentMatches.tournamentId, id)).orderBy(tournamentMatches.id),
    ]);

    res.json({
      tournament,
      teams: teams.map((t) => ({
        id: t.id,
        teamName: t.teamName,
        captainName: t.captainName,
        playersJson: t.playersJson,
        played: t.played,
        won: t.won,
        drawn: t.drawn,
        lost: t.lost,
        points: t.points,
      })),
      matches,
    });
  } catch (error) {
    console.error('GET /public/tournaments/:id failed:', error);
    res.status(500).json({ error: 'Unable to load tournament details' });
  }
});

/* ============================================================================
 * 2. AUTH & PROFILE
 * ========================================================================== */

apiRouter.get('/auth/me', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const user = req.dbUser!;
    const [rolePerm] = await db
      .select()
      .from(rolePermissions)
      .where(eq(rolePermissions.role, user.role))
      .limit(1);

    const [fullUser] = await db.select().from(users).where(eq(users.id, user.id)).limit(1);

    res.json({
      user: fullUser,
      isStaff: STAFF_ROLES.includes(user.role),
      permissions: rolePerm?.modulesJson || [],
    });
  } catch (error) {
    console.error('GET /auth/me failed:', error);
    res.status(500).json({ error: 'Failed to load profile' });
  }
});

apiRouter.put('/customer/profile', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const schema = z.object({
      fullName: z.string().min(2).max(80).optional(),
      mobile: z.string().max(25).optional(),
      preferredSport: z.string().max(40).optional(),
      playingPosition: z.string().max(40).optional(),
      experience: z.string().max(40).optional(),
      availableTime: z.string().max(60).optional(),
      location: z.string().max(80).optional(),
      contactPreference: z.string().max(60).optional(),
    });
    const parsed = schema.parse(req.body);
    const [updated] = await db
      .update(users)
      .set(parsed)
      .where(eq(users.id, req.dbUser!.id))
      .returning();
    res.json({ user: updated });
  } catch (error) {
    console.error('PUT /customer/profile failed:', error);
    res.status(400).json({ error: 'Invalid profile update data' });
  }
});

/* ============================================================================
 * 3. GUEST OTP VERIFICATION (Rate-limited + Human Verification Challenge)
 * ========================================================================== */

const otpIpHits = new Map<string, number[]>();

apiRouter.post('/guest/otp/request', async (req: Request, res: Response) => {
  try {
    const schema = z.object({
      mobile: z.string().min(8).max(20),
      captchaExpected: z.number(),
      captchaAnswer: z.number(),
    });
    const { mobile, captchaExpected, captchaAnswer } = schema.parse(req.body);

    const clientIp = String(req.ip || req.socket.remoteAddress || 'unknown');
    const nowMs = Date.now();
    const recentIpHits = (otpIpHits.get(clientIp) || []).filter((ts) => nowMs - ts < 10 * 60 * 1000);
    if (recentIpHits.length >= 8) {
      return res.status(429).json({ error: 'Too many OTP requests from this network. Please retry in 10 minutes.' });
    }
    otpIpHits.set(clientIp, [...recentIpHits, nowMs]);

    if (captchaExpected !== captchaAnswer) {
      return res.status(400).json({ error: 'Human verification check failed. Please solve the math prompt.' });
    }

    const cleanMobile = mobile.replace(/\s+/g, '');
    const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000);
    const recentOtps = await db
      .select()
      .from(guestOtps)
      .where(and(eq(guestOtps.mobile, cleanMobile), gte(guestOtps.createdAt, tenMinAgo)));

    if (recentOtps.length >= 3) {
      return res.status(429).json({
        error: 'Too many OTP requests for this number. Please wait 10 minutes before requesting again.',
      });
    }

    const code = String(Math.floor(100000 + Math.random() * 900000));
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000);

    await db.insert(guestOtps).values({
      mobile: cleanMobile,
      code,
      expiresAt,
      verified: false,
    });

    // Note: In preview without an external SMS gateway secret, we return previewOtp so guests can test full OTP flow.
    res.json({
      success: true,
      expiresInSeconds: 600,
      previewOtp: code,
      message: 'OTP generated and valid for 10 minutes.',
    });
  } catch (error) {
    console.error('POST /guest/otp/request failed:', error);
    res.status(400).json({ error: 'Invalid mobile number or verification fields' });
  }
});

apiRouter.post('/guest/otp/verify', async (req: Request, res: Response) => {
  try {
    const schema = z.object({
      mobile: z.string().min(8).max(20),
      code: z.string().length(6),
    });
    const { mobile, code } = schema.parse(req.body);
    const cleanMobile = mobile.replace(/\s+/g, '');
    const now = new Date();

    const matches = await db
      .select()
      .from(guestOtps)
      .where(
        and(
          eq(guestOtps.mobile, cleanMobile),
          eq(guestOtps.code, code),
          gte(guestOtps.expiresAt, now)
        )
      )
      .orderBy(desc(guestOtps.createdAt))
      .limit(1);

    if (matches.length === 0) {
      return res.status(400).json({ error: 'Invalid or expired OTP code.' });
    }

    await db.update(guestOtps).set({ verified: true }).where(eq(guestOtps.id, matches[0].id));
    res.json({ verified: true, mobile: cleanMobile });
  } catch (error) {
    console.error('POST /guest/otp/verify failed:', error);
    res.status(400).json({ error: 'Failed to verify OTP' });
  }
});

apiRouter.post('/guest/track', async (req: Request, res: Response) => {
  try {
    const schema = z.object({
      bookingCode: z.string().min(6),
      mobile: z.string().min(8).max(20),
      otpCode: z.string().length(6),
    });
    const { bookingCode, mobile, otpCode } = schema.parse(req.body);
    const cleanMobile = mobile.replace(/\s+/g, '');
    const now = new Date();

    const [otp] = await db
      .select()
      .from(guestOtps)
      .where(
        and(
          eq(guestOtps.mobile, cleanMobile),
          eq(guestOtps.code, otpCode),
          gte(guestOtps.expiresAt, now)
        )
      )
      .orderBy(desc(guestOtps.createdAt))
      .limit(1);

    if (!otp) {
      return res.status(403).json({ error: 'OTP verification is required to track guest bookings.' });
    }

    await db.update(guestOtps).set({ verified: true }).where(eq(guestOtps.id, otp.id));

    const [booking] = await db
      .select()
      .from(bookings)
      .where(
        and(
          eq(bookings.bookingCode, bookingCode.trim().toUpperCase()),
          eq(bookings.guestMobile, cleanMobile)
        )
      )
      .limit(1);

    if (!booking) {
      return res.status(404).json({ error: 'No booking matched that Booking ID and verified mobile number.' });
    }

    const [voucher] = await db.select().from(vouchers).where(eq(vouchers.bookingId, booking.id)).limit(1);
    const bookingPayments = await db.select().from(payments).where(eq(payments.bookingId, booking.id));

    res.json({ booking, voucher: voucher || null, payments: bookingPayments });
  } catch (error) {
    console.error('POST /guest/track failed:', error);
    res.status(400).json({ error: 'Invalid guest tracking request' });
  }
});

apiRouter.post('/customer/claim-guest-bookings', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const schema = z.object({
      mobile: z.string().min(8).max(20),
      otpCode: z.string().length(6),
    });
    const { mobile, otpCode } = schema.parse(req.body);
    const cleanMobile = mobile.replace(/\s+/g, '');
    const now = new Date();

    const [otp] = await db
      .select()
      .from(guestOtps)
      .where(
        and(
          eq(guestOtps.mobile, cleanMobile),
          eq(guestOtps.code, otpCode),
          gte(guestOtps.expiresAt, now)
        )
      )
      .orderBy(desc(guestOtps.createdAt))
      .limit(1);

    if (!otp) {
      return res.status(403).json({ error: 'Valid OTP verification required before claiming guest bookings.' });
    }

    const claimed = await db
      .update(bookings)
      .set({ userId: req.dbUser!.id, isGuest: false })
      .where(and(eq(bookings.isGuest, true), eq(bookings.guestMobile, cleanMobile)))
      .returning();

    res.json({ claimedCount: claimed.length, bookings: claimed });
  } catch (error) {
    console.error('POST /customer/claim-guest-bookings failed:', error);
    res.status(400).json({ error: 'Unable to claim guest bookings' });
  }
});

/* ============================================================================
 * 4. BOOKING ENGINE (15-Min Hold, Conflict Checks, Payment Submission, Recurring)
 * ========================================================================== */

apiRouter.post('/bookings/hold', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const schema = z.object({
      facilitySlug: z.string(),
      resourceCode: z.string(),
      businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      startHour: z.number().int().min(6).max(26),
      durationHours: z.number().int().min(1).max(4).default(1),
      playerCount: z.number().int().min(1).max(30).default(1),
      couponCode: z.string().optional(),
      notes: z.string().max(240).optional(),
      isGuest: z.boolean().optional(),
      guestName: z.string().max(80).optional(),
      guestMobile: z.string().max(20).optional(),
    });

    const body = schema.parse(req.body);
    const endHour = body.startHour + body.durationHours;
    if (endHour > 27) {
      return res.status(400).json({ error: 'Booking extends beyond 3:00 AM operating closing time.' });
    }

    let userId: number | null = req.dbUser?.id ?? null;
    let isGuest = !userId || Boolean(body.isGuest);
    let guestName = (body.guestName || '').trim();
    let guestMobile = (body.guestMobile || '').replace(/\s+/g, '');
    let guestVerified = false;

    if (isGuest) {
      if (!guestName || guestMobile.length < 8) {
        return res.status(400).json({ error: 'Guest name and verified mobile number are required.' });
      }
      // Verify OTP was confirmed within last 30 minutes (Swimming Pool open to all visitors also verifies mobile)
      const thirtyMinAgo = new Date(Date.now() - 30 * 60 * 1000);
      const [verifiedOtp] = await db
        .select()
        .from(guestOtps)
        .where(
          and(
            eq(guestOtps.mobile, guestMobile),
            eq(guestOtps.verified, true),
            gte(guestOtps.createdAt, thirtyMinAgo)
          )
        )
        .limit(1);

      if (!verifiedOtp && body.facilitySlug !== 'swimming_pool') {
        return res.status(403).json({
          error: 'Please complete Mobile OTP verification before placing a Guest Booking.',
        });
      }
      guestVerified = Boolean(verifiedOtp);
    }

    const availability = await checkSlotAvailability({
      facilitySlug: body.facilitySlug,
      resourceCode: body.resourceCode,
      businessDate: body.businessDate,
      startHour: body.startHour,
      endHour,
      playerCount: body.playerCount,
    });

    if (!availability.available) {
      return res.status(409).json({ error: availability.reason || 'Selected slot is unavailable.' });
    }

    const pricing = await calculateSlotPrice({
      facilitySlug: body.facilitySlug,
      resourceCode: body.resourceCode,
      businessDate: body.businessDate,
      startHour: body.startHour,
      endHour,
      playerCount: body.playerCount,
      couponCode: body.couponCode,
    });

    if (pricing.appliedCoupon) {
      await db
        .update(discounts)
        .set({ usageCount: sql`${discounts.usageCount} + 1` })
        .where(eq(discounts.code, pricing.appliedCoupon));
    }

    const holdExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const bookingCode = generateUniqueCode('N7-BKG');

    const [created] = await db
      .insert(bookings)
      .values({
        bookingCode,
        userId,
        isGuest,
        guestName: isGuest ? guestName : req.dbUser?.fullName || '',
        guestMobile: isGuest ? guestMobile : req.dbUser?.mobile || '',
        guestVerified,
        facilitySlug: body.facilitySlug,
        resourceCode: body.resourceCode,
        businessDate: body.businessDate,
        startHour: body.startHour,
        endHour,
        playerCount: body.playerCount,
        bookingStatus: 'temporary_hold',
        paymentStatus: 'unpaid',
        totalAmount: pricing.totalAmount,
        discountAmount: pricing.discountAmount,
        advancePaid: 0,
        dueAmount: pricing.totalAmount,
        couponCode: pricing.appliedCoupon,
        holdExpiresAt,
        notes: body.notes || '',
      })
      .returning();

    await createNotification({
      audience: 'admin',
      type: isGuest ? 'new_guest_booking' : 'new_booking',
      title: isGuest ? 'New Guest Booking Hold' : 'New Booking Hold Created',
      message: `${bookingCode} (${body.facilitySlug} · ${body.businessDate}) placed on 15-minute hold.`,
    });

    if (userId) {
      await createNotification({
        userId,
        audience: 'customer',
        type: 'booking_confirmation',
        title: 'Slot Held for 15 Minutes',
        message: `Booking ${bookingCode} is reserved for 15 minutes. Submit your advance payment to lock the slot.`,
      });
    }

    res.status(201).json({ booking: created, pricing });
  } catch (error) {
    console.error('POST /bookings/hold failed:', error);
    res.status(400).json({ error: 'Unable to reserve slot. Please check your selection.' });
  }
});

apiRouter.post('/bookings/:id/payment', optionalAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookingId = Number(req.params.id);
    const schema = z.object({
      method: z.enum(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']),
      amount: z.number().int().min(100),
      transactionId: z.string().min(4).max(64).optional(),
      senderNumber: z.string().max(25).optional(),
      guestMobile: z.string().max(20).optional(),
    });
    const body = schema.parse(req.body);

    const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    if (!booking) return res.status(404).json({ error: 'Booking not found' });

    // Ownership verification
    const isStaff = req.dbUser && STAFF_ROLES.includes(req.dbUser.role);
    const isOwner = req.dbUser && booking.userId === req.dbUser.id;
    const isMatchingGuest =
      booking.isGuest &&
      body.guestMobile &&
      body.guestMobile.replace(/\s+/g, '') === booking.guestMobile;

    if (!isStaff && !isOwner && !isMatchingGuest) {
      return res.status(403).json({ error: 'Not authorized to submit payment for this booking.' });
    }

    if (booking.bookingStatus === 'cancelled' || booking.bookingStatus === 'rejected') {
      return res.status(400).json({ error: 'Cannot submit payment for a cancelled or rejected booking.' });
    }

    if (body.method !== 'cash' && (!body.transactionId || body.transactionId.trim().length < 4)) {
      return res.status(400).json({ error: 'Transaction ID is required for digital or bank payments.' });
    }

    const txnId = body.transactionId ? body.transactionId.trim().toUpperCase() : `CASH-${Date.now()}-${bookingId}`;

    // Unique Transaction ID validation (Section 25.3)
    const duplicateTxn = await db
      .select()
      .from(payments)
      .where(eq(payments.transactionId, txnId))
      .limit(1);

    if (duplicateTxn.length > 0) {
      return res.status(409).json({ error: 'This Transaction ID has already been submitted.' });
    }

    const paymentCode = generateUniqueCode('N7-PAY');
    const [payment] = await db
      .insert(payments)
      .values({
        paymentCode,
        bookingId: booking.id,
        userId: booking.userId,
        method: body.method,
        amount: body.amount,
        transactionId: txnId,
        senderNumber: (body.senderNumber || '').trim(),
        status: 'pending', // NEVER auto-verified from client!
        businessDate: getCurrentBusinessDate(),
      })
      .returning();

    // Blueprint Section 32.1: Immediately lock slot into pending_verification & stop 15-min timer
    const [updatedBooking] = await db
      .update(bookings)
      .set({
        bookingStatus: 'pending_verification',
        paymentStatus: 'pending',
        holdExpiresAt: null,
      })
      .where(eq(bookings.id, booking.id))
      .returning();

    await createNotification({
      audience: 'admin',
      type: 'payment_verification_required',
      title: 'Payment Verification Required',
      message: `${paymentCode} (৳${body.amount} via ${body.method.toUpperCase()} · TxID: ${txnId}) submitted for ${booking.bookingCode}.`,
    });

    if (booking.userId) {
      await createNotification({
        userId: booking.userId,
        audience: 'customer',
        type: 'payment_received',
        title: 'Payment Submitted for Verification',
        message: `We received payment reference ${txnId} for ${booking.bookingCode}. Your slot is now locked pending Admin verification.`,
      });
    }

    res.status(201).json({ payment, booking: updatedBooking });
  } catch (error) {
    console.error('POST /bookings/:id/payment failed:', error);
    res.status(400).json({ error: 'Failed to submit payment details' });
  }
});

apiRouter.post('/bookings/recurring', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const schema = z.object({
      facilitySlug: z.string(),
      resourceCode: z.string(),
      frequency: z.enum(['daily', 'weekly', 'biweekly', 'monthly', 'custom']),
      startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      startHour: z.number().int().min(6).max(26),
      durationHours: z.number().int().min(1).max(3).default(1),
      customDays: z.array(z.number().int().min(0).max(6)).optional(),
      playerCount: z.number().int().min(1).max(30).default(1),
    });

    const body = schema.parse(req.body);
    const dates = generateRecurringDates(body.startDate, body.endDate, body.frequency, body.customDays);

    if (dates.length < 2) {
      return res.status(400).json({ error: 'Recurring schedule must cover at least 2 occurrences.' });
    }
    if (dates.length > 30) {
      return res.status(400).json({ error: 'Maximum 30 occurrences per recurring booking batch.' });
    }

    const endHour = body.startHour + body.durationHours;
    if (endHour > 27) {
      return res.status(400).json({ error: 'Recurring slot exceeds 3:00 AM operating closing time.' });
    }

    // Check every occurrence for conflicts and compute total
    const occurrenceDetails = [];
    let totalAmount = 0;
    for (const d of dates) {
      const avail = await checkSlotAvailability({
        facilitySlug: body.facilitySlug,
        resourceCode: body.resourceCode,
        businessDate: d,
        startHour: body.startHour,
        endHour,
        playerCount: body.playerCount,
      });
      if (!avail.available) {
        return res.status(409).json({
          error: `Conflict on ${d}: ${avail.reason}`,
        });
      }
      const pricing = await calculateSlotPrice({
        facilitySlug: body.facilitySlug,
        resourceCode: body.resourceCode,
        businessDate: d,
        startHour: body.startHour,
        endHour,
        playerCount: body.playerCount,
      });
      totalAmount += pricing.totalAmount;
      occurrenceDetails.push({ date: d, amount: pricing.totalAmount });
    }

    // Read min advance slots setting (default 3 slots per Blueprint Section 10)
    const [policyRow] = await db.select().from(settings).where(eq(settings.key, 'booking_policy')).limit(1);
    const minSlots = Number((policyRow?.valueJson as Record<string, unknown>)?.recurringMinAdvanceSlots ?? 3);
    const effectiveMinSlots = Math.min(minSlots, occurrenceDetails.length);
    const minAdvanceRequired = occurrenceDetails
      .slice(0, effectiveMinSlots)
      .reduce((sum, o) => sum + o.amount, 0);

    const recurringCode = generateUniqueCode('N7-REC');
    const [rec] = await db
      .insert(recurringBookings)
      .values({
        recurringCode,
        userId: req.dbUser!.id,
        facilitySlug: body.facilitySlug,
        resourceCode: body.resourceCode,
        frequency: body.frequency,
        startDate: body.startDate,
        endDate: body.endDate,
        startHour: body.startHour,
        durationHours: body.durationHours,
        totalOccurrences: occurrenceDetails.length,
        totalAmount,
        minAdvanceRequired,
        status: 'pending_payment',
      })
      .returning();

    const holdExpiresAt = new Date(Date.now() + 15 * 60 * 1000);
    const createdBookings = [];
    for (const occ of occurrenceDetails) {
      const [b] = await db
        .insert(bookings)
        .values({
          bookingCode: generateUniqueCode('N7-BKG'),
          userId: req.dbUser!.id,
          isGuest: false,
          guestName: req.dbUser!.fullName,
          guestMobile: req.dbUser!.mobile,
          facilitySlug: body.facilitySlug,
          resourceCode: body.resourceCode,
          recurringId: rec.id,
          businessDate: occ.date,
          startHour: body.startHour,
          endHour,
          playerCount: body.playerCount,
          bookingStatus: 'temporary_hold',
          paymentStatus: 'unpaid',
          totalAmount: occ.amount,
          discountAmount: 0,
          advancePaid: 0,
          dueAmount: occ.amount,
          holdExpiresAt,
          notes: `Recurring schedule ${recurringCode}`,
        })
        .returning();
      createdBookings.push(b);
    }

    await createNotification({
      audience: 'admin',
      type: 'new_booking',
      title: 'New Recurring Schedule Created',
      message: `${recurringCode} (${occurrenceDetails.length} occurrences, min advance ৳${minAdvanceRequired}).`,
    });

    res.status(201).json({
      recurring: rec,
      occurrences: createdBookings,
      minAdvanceRequired,
    });
  } catch (error) {
    console.error('POST /bookings/recurring failed:', error);
    res.status(400).json({ error: 'Unable to create recurring booking schedule' });
  }
});

apiRouter.post('/bookings/:id/cancel', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const bookingId = Number(req.params.id);
    const reason = String(req.body?.reason || 'Cancelled by customer').slice(0, 240);
    const [booking] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
    if (!booking) return res.status(404).json({ error: 'Booking not found' });

    const isStaff = STAFF_ROLES.includes(req.dbUser!.role);
    if (!isStaff && booking.userId !== req.dbUser!.id) {
      return res.status(403).json({ error: 'You can only cancel your own bookings.' });
    }

    if (booking.bookingStatus === 'cancelled' || booking.bookingStatus === 'completed') {
      return res.status(400).json({ error: 'Booking is already finalized or cancelled.' });
    }

    const { eligible, hoursUntilStart } = isEligibleFor72HourRefund(
      booking.businessDate,
      booking.startHour,
      72
    );

    const [updated] = await db
      .update(bookings)
      .set({
        bookingStatus: 'cancelled',
        cancelledAt: new Date(),
        cancellationReason: reason,
        refundEligible: eligible && booking.advancePaid > 0,
      })
      .where(eq(bookings.id, booking.id))
      .returning();

    let refundRecord = null;
    if (eligible && booking.advancePaid > 0) {
      // Unique constraint on refunds.bookingId guarantees no duplicate refund can ever be created
      const existingRefund = await db
        .select()
        .from(refunds)
        .where(eq(refunds.bookingId, booking.id))
        .limit(1);
      if (existingRefund.length === 0) {
        const [ref] = await db
          .insert(refunds)
          .values({
            bookingId: booking.id,
            amount: booking.advancePaid,
            status: 'pending',
            reason: `Cancelled ${hoursUntilStart}h before start (>= 72h policy). ${reason}`,
          })
          .returning();
        refundRecord = ref;
      }
    }

    await createNotification({
      audience: 'admin',
      type: refundRecord ? 'refund_request' : 'cancellation_request',
      title: refundRecord ? 'Cancellation & Refund Request (72h Eligible)' : 'Booking Cancelled',
      message: `${booking.bookingCode} cancelled (${hoursUntilStart}h prior). ${
        refundRecord ? `Refund of ৳${booking.advancePaid} awaits Admin verification.` : 'Not eligible for refund (<72h).'
      }`,
    });

    if (booking.userId) {
      await createNotification({
        userId: booking.userId,
        audience: 'customer',
        type: 'booking_cancelled',
        title: 'Booking Cancelled',
        message: refundRecord
          ? `${booking.bookingCode} cancelled. Your ৳${booking.advancePaid} refund request is queued for Admin approval.`
          : `${booking.bookingCode} cancelled. Cancellations under 72 hours before kickoff are non-refundable.`,
      });
    }

    res.json({
      booking: updated,
      refundEligible: eligible && booking.advancePaid > 0,
      hoursUntilStart,
      refund: refundRecord,
    });
  } catch (error) {
    console.error('POST /bookings/:id/cancel failed:', error);
    res.status(400).json({ error: 'Unable to cancel booking' });
  }
});

/* ============================================================================
 * 5. CUSTOMER PANEL ENDPOINTS (Strictly scoped to logged-in customer)
 * ========================================================================== */

apiRouter.get('/customer/dashboard', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await releaseExpiredHolds();
    const uid = req.dbUser!.id;

    const [
      myBookings,
      myRecurring,
      myPayments,
      myNotifications,
      myLoyalty,
      myTeams,
      allTournaments,
      allFacilities,
    ] = await Promise.all([
      db.select().from(bookings).where(eq(bookings.userId, uid)).orderBy(desc(bookings.createdAt)),
      db.select().from(recurringBookings).where(eq(recurringBookings.userId, uid)).orderBy(desc(recurringBookings.createdAt)),
      db.select().from(payments).where(eq(payments.userId, uid)).orderBy(desc(payments.createdAt)),
      db.select().from(notifications).where(and(eq(notifications.audience, 'customer'), eq(notifications.userId, uid))).orderBy(desc(notifications.createdAt)).limit(30),
      db.select().from(loyaltyTransactions).where(eq(loyaltyTransactions.userId, uid)).orderBy(desc(loyaltyTransactions.createdAt)),
      db.select().from(tournamentTeams).where(eq(tournamentTeams.userId, uid)),
      db.select().from(tournaments).orderBy(desc(tournaments.createdAt)),
      db.select().from(facilities),
    ]);

    const bookingIds = myBookings.map((b) => b.id);
    const myVouchers =
      bookingIds.length > 0
        ? await db.select().from(vouchers).where(inArray(vouchers.bookingId, bookingIds)).orderBy(desc(vouchers.issuedAt))
        : [];

    const [freshUser] = await db.select().from(users).where(eq(users.id, uid)).limit(1);

    res.json({
      user: freshUser,
      bookings: myBookings,
      recurring: myRecurring,
      payments: myPayments,
      vouchers: myVouchers,
      notifications: myNotifications,
      loyaltyHistory: myLoyalty,
      myTournaments: myTeams,
      tournaments: allTournaments,
      facilities: allFacilities,
    });
  } catch (error) {
    console.error('GET /customer/dashboard failed:', error);
    res.status(500).json({ error: 'Unable to load customer dashboard' });
  }
});

apiRouter.post('/customer/notifications/read', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    await db
      .update(notifications)
      .set({ isRead: true })
      .where(and(eq(notifications.audience, 'customer'), eq(notifications.userId, req.dbUser!.id)));
    res.json({ success: true });
  } catch (error) {
    res.status(500).json({ error: 'Failed to update notifications' });
  }
});

apiRouter.post('/customer/loyalty/redeem', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const pointsToRedeem = Number(req.body?.points || 100);
    if (!Number.isInteger(pointsToRedeem) || pointsToRedeem < 100) {
      return res.status(400).json({ error: 'Minimum redemption is 100 loyalty points.' });
    }
    const [u] = await db.select().from(users).where(eq(users.id, req.dbUser!.id)).limit(1);
    if (!u || u.loyaltyPoints < pointsToRedeem) {
      return res.status(400).json({ error: 'Insufficient loyalty points balance.' });
    }

    const discountBdt = Math.floor(pointsToRedeem / 2); // 100 pts = ৳50 coupon
    const code = `LOYAL${Math.floor(1000 + Math.random() * 9000)}`;

    await db
      .update(users)
      .set({ loyaltyPoints: u.loyaltyPoints - pointsToRedeem })
      .where(eq(users.id, u.id));

    await db.insert(loyaltyTransactions).values({
      userId: u.id,
      pointsDelta: -pointsToRedeem,
      reason: `Redeemed for ৳${discountBdt} booking coupon (${code})`,
    });

    const [coupon] = await db
      .insert(discounts)
      .values({
        code,
        name: `Loyalty Reward ৳${discountBdt} Off`,
        type: 'fixed',
        value: discountBdt,
        category: 'loyalty',
        isActive: true,
        validUntil: '2027-12-31',
      })
      .returning();

    res.json({ coupon, remainingPoints: u.loyaltyPoints - pointsToRedeem });
  } catch (error) {
    console.error('POST /customer/loyalty/redeem failed:', error);
    res.status(400).json({ error: 'Unable to redeem loyalty points' });
  }
});

/* ============================================================================
 * 6. PLAYER COMMUNITY & TOURNAMENTS (Customer Actions)
 * ========================================================================== */

apiRouter.post('/community/requests', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const schema = z.object({
      sportName: z.string().min(2).max(40),
      requiredPlayers: z.number().int().min(1).max(20),
      playDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
      playTime: z.string().min(3).max(40),
      playingLevel: z.string().min(2).max(30),
      location: z.string().min(2).max(80),
      contactInfo: z.string().min(5).max(60),
      description: z.string().min(5).max(300),
    });
    const body = schema.parse(req.body);
    const [created] = await db
      .insert(playerRequests)
      .values({
        userId: req.dbUser!.id,
        creatorName: req.dbUser!.fullName,
        ...body,
        joinedPlayersJson: [],
        status: 'open',
      })
      .returning();
    res.status(201).json({ request: created });
  } catch (error) {
    res.status(400).json({ error: 'Please complete all player request fields.' });
  }
});

apiRouter.post('/community/requests/:id/join', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const id = Number(req.params.id);
    const [row] = await db.select().from(playerRequests).where(eq(playerRequests.id, id)).limit(1);
    if (!row || row.status !== 'open') {
      return res.status(404).json({ error: 'Player request is closed or not found.' });
    }
    const joined = Array.isArray(row.joinedPlayersJson) ? row.joinedPlayersJson : [];
    if (joined.some((p) => p.uid === req.dbUser!.uid)) {
      return res.status(400).json({ error: 'You have already joined this match request.' });
    }
    const updatedJoined = [
      ...joined,
      {
        uid: req.dbUser!.uid,
        name: req.dbUser!.fullName,
        mobile: req.dbUser!.mobile || req.dbUser!.email,
      },
    ];
    const nextStatus = updatedJoined.length >= row.requiredPlayers ? 'filled' : 'open';
    const [updated] = await db
      .update(playerRequests)
      .set({ joinedPlayersJson: updatedJoined, status: nextStatus })
      .where(eq(playerRequests.id, id))
      .returning();
    res.json({ request: updated });
  } catch (error) {
    res.status(400).json({ error: 'Unable to join player request' });
  }
});

apiRouter.post('/tournaments/:id/register', requireAuth, async (req: AuthRequest, res: Response) => {
  try {
    const tournamentId = Number(req.params.id);
    const schema = z.object({
      teamName: z.string().min(2).max(60),
      captainName: z.string().min(2).max(60),
      captainMobile: z.string().min(8).max(20),
      players: z.array(z.string().min(1)).min(1).max(16),
    });
    const body = schema.parse(req.body);
    const [t] = await db.select().from(tournaments).where(eq(tournaments.id, tournamentId)).limit(1);
    if (!t || t.status !== 'registration_open') {
      return res.status(400).json({ error: 'Tournament registration is closed.' });
    }

    const existingTeams = await db
      .select()
      .from(tournamentTeams)
      .where(eq(tournamentTeams.tournamentId, tournamentId));
    if (existingTeams.length >= t.maxTeams) {
      return res.status(400).json({ error: 'Tournament team capacity is full.' });
    }

    const [team] = await db
      .insert(tournamentTeams)
      .values({
        tournamentId,
        teamName: body.teamName,
        captainName: body.captainName,
        captainMobile: body.captainMobile,
        userId: req.dbUser!.id,
        playersJson: body.players,
        paymentStatus: 'pending',
      })
      .returning();

    await createNotification({
      audience: 'admin',
      type: 'tournament_registration',
      title: 'New Tournament Team Registration',
      message: `${body.teamName} registered for ${t.name} (Captain: ${body.captainName}).`,
    });

    res.status(201).json({ team });
  } catch (error) {
    res.status(400).json({ error: 'Unable to register team for tournament' });
  }
});

/* ============================================================================
 * 7. ADMIN PANEL ENDPOINTS (Role-Based Access Control via requireStaff)
 * ========================================================================== */

apiRouter.get('/admin/overview', requireAuth, requireStaff(), async (_req: AuthRequest, res: Response) => {
  try {
    await releaseExpiredHolds();
    const today = getCurrentBusinessDate();
    const monthPrefix = today.slice(0, 7);

    const [
      allBookings,
      allPayments,
      allRefunds,
      allVouchers,
      allUsers,
      allFacilities,
      allResources,
      allMaintenance,
      allCategories,
      allProducts,
      allStockMovements,
      allPurchases,
      allSales,
      allShifts,
      allTournaments,
      allTeams,
      allMatches,
      allRequests,
      allDiscounts,
      allExpenses,
      adminNotifications,
      allRoles,
      allAuditLogs,
      allSettings,
      allRecurring,
      allLoyaltyTransactions,
    ] = await Promise.all([
      db.select().from(bookings).orderBy(desc(bookings.createdAt)),
      db.select().from(payments).orderBy(desc(payments.createdAt)),
      db.select().from(refunds).orderBy(desc(refunds.createdAt)),
      db.select().from(vouchers).orderBy(desc(vouchers.issuedAt)),
      db.select().from(users).orderBy(desc(users.createdAt)),
      db.select().from(facilities).orderBy(facilities.id),
      db.select().from(resources).orderBy(resources.id),
      db.select().from(maintenanceSchedules).orderBy(desc(maintenanceSchedules.createdAt)),
      db.select().from(itemCategories).orderBy(itemCategories.id),
      db.select().from(products).orderBy(products.id),
      db.select().from(stockMovements).orderBy(desc(stockMovements.createdAt)).limit(60),
      db.select().from(purchases).orderBy(desc(purchases.createdAt)).limit(60),
      db.select().from(sales).orderBy(desc(sales.createdAt)).limit(100),
      db.select().from(posShifts).orderBy(desc(posShifts.openedAt)).limit(30),
      db.select().from(tournaments).orderBy(desc(tournaments.createdAt)),
      db.select().from(tournamentTeams).orderBy(desc(tournamentTeams.points)),
      db.select().from(tournamentMatches).orderBy(tournamentMatches.id),
      db.select().from(playerRequests).orderBy(desc(playerRequests.createdAt)),
      db.select().from(discounts).orderBy(desc(discounts.id)),
      db.select().from(expenses).orderBy(desc(expenses.createdAt)),
      db.select().from(notifications).where(eq(notifications.audience, 'admin')).orderBy(desc(notifications.createdAt)).limit(40),
      db.select().from(rolePermissions).orderBy(rolePermissions.id),
      db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(60),
      db.select().from(settings),
      db.select().from(recurringBookings).orderBy(desc(recurringBookings.createdAt)),
      db.select().from(loyaltyTransactions).orderBy(desc(loyaltyTransactions.createdAt)).limit(80),
    ]);

    // Financial KPI Calculations (No double-counting: only verified payments + completed POS sales + verified tournament fees)
    const verifiedPayments = allPayments.filter((p) => p.status === 'verified');
    const bookingById = new Map(allBookings.map((b) => [b.id, b]));

    const bookingRevenueTotal = verifiedPayments.reduce((s, p) => s + p.amount, 0);
    const todayBookingRevenue = verifiedPayments
      .filter((p) => p.businessDate === today)
      .reduce((s, p) => s + p.amount, 0);
    const monthlyBookingRevenue = verifiedPayments
      .filter((p) => p.businessDate.startsWith(monthPrefix))
      .reduce((s, p) => s + p.amount, 0);

    const completedSales = allSales.filter((s) => s.status === 'completed');
    const productSalesRevenue = completedSales.reduce((s, sale) => s + sale.totalAmount, 0);
    const productPurchaseCost = completedSales.reduce((s, sale) => s + sale.totalCost, 0);
    const todayProductSales = completedSales
      .filter((s) => s.businessDate === today)
      .reduce((s, sale) => s + sale.totalAmount, 0);
    const monthlyProductSales = completedSales
      .filter((s) => s.businessDate.startsWith(monthPrefix))
      .reduce((s, sale) => s + sale.totalAmount, 0);

    const tournamentById = new Map(allTournaments.map((t) => [t.id, t]));
    const tournamentRevenue = allTeams
      .filter((t) => t.paymentStatus === 'verified')
      .reduce((sum, team) => sum + (tournamentById.get(team.tournamentId)?.registrationFee || 0), 0);

    const totalExpenses = allExpenses.reduce((s, e) => s + e.amount, 0);
    const todayExpenses = allExpenses
      .filter((e) => e.businessDate === today)
      .reduce((s, e) => s + e.amount, 0);

    const outstandingDue = allBookings
      .filter((b) => ['approved', 'pending_approval', 'pending_verification'].includes(b.bookingStatus))
      .reduce((s, b) => s + Math.max(0, b.dueAmount), 0);

    const totalRefunds = allRefunds
      .filter((r) => r.status === 'approved' || r.status === 'processed')
      .reduce((s, r) => s + r.amount, 0);

    const facilityRevenueBreakdown: Record<string, number> = {
      football: 0,
      cricket: 0,
      mini_bar: 0,
      swimming_pool: 0,
      badminton: 0,
      eight_ball_pool: 0,
    };
    for (const p of verifiedPayments) {
      if (p.bookingId) {
        const b = bookingById.get(p.bookingId);
        if (b && facilityRevenueBreakdown[b.facilitySlug] !== undefined) {
          facilityRevenueBreakdown[b.facilitySlug] += p.amount;
        }
      }
    }

    const totalRevenue = bookingRevenueTotal + productSalesRevenue + tournamentRevenue;
    const grossProfit = totalRevenue - productPurchaseCost - totalRefunds;
    const netProfit = grossProfit - totalExpenses;

    const kpis = {
      businessDate: today,
      totalBookings: allBookings.length,
      todayBookings: allBookings.filter((b) => b.businessDate === today).length,
      todayRevenue: todayBookingRevenue + todayProductSales,
      monthlyRevenue: monthlyBookingRevenue + monthlyProductSales + tournamentRevenue,
      pendingApprovals: allBookings.filter((b) => b.bookingStatus === 'pending_approval').length,
      pendingPayments: allPayments.filter((p) => p.status === 'pending').length,
      totalCustomers: allUsers.filter((u) => u.role === 'customer').length,
      availableFacilities: allFacilities.filter((f) => f.isActive).length,
      activeBookings: allBookings.filter((b) => b.bookingStatus === 'approved').length,
      todayExpenses,
      additionalItemsSales: productSalesRevenue,
      upcomingTournaments: allTournaments.filter((t) => t.status !== 'completed').length,
      financials: {
        totalRevenue,
        bookingRevenueTotal,
        productSalesRevenue,
        productPurchaseCost,
        productGrossProfit: productSalesRevenue - productPurchaseCost,
        tournamentRevenue,
        totalExpenses,
        grossProfit,
        netProfit,
        outstandingDue,
        totalRefunds,
        facilityRevenueBreakdown,
      },
    };

    const settingsMap: Record<string, unknown> = {};
    for (const s of allSettings) settingsMap[s.key] = s.valueJson;

    res.json({
      kpis,
      bookings: allBookings,
      recurring: allRecurring,
      payments: allPayments,
      refunds: allRefunds,
      vouchers: allVouchers,
      users: allUsers,
      facilities: allFacilities,
      resources: allResources,
      maintenance: allMaintenance,
      categories: allCategories,
      products: allProducts,
      stockMovements: allStockMovements,
      purchases: allPurchases,
      sales: allSales,
      shifts: allShifts,
      tournaments: allTournaments,
      teams: allTeams,
      matches: allMatches,
      playerRequests: allRequests,
      discounts: allDiscounts,
      expenses: allExpenses,
      notifications: adminNotifications,
      roles: allRoles,
      auditLogs: allAuditLogs,
      loyaltyTransactions: allLoyaltyTransactions,
      settings: settingsMap,
    });
  } catch (error) {
    console.error('GET /admin/overview failed:', error);
    res.status(500).json({ error: 'Unable to load admin operations center' });
  }
});

// Admin Payment Verification (STRICTLY SEPARATE from Booking Approval!)
apiRouter.post(
  '/admin/payments/:id/verify',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'accountant']),
  async (req: AuthRequest, res: Response) => {
    try {
      const paymentId = Number(req.params.id);
      const schema = z.object({
        action: z.enum(['verify', 'reject']),
        rejectionReason: z.string().max(240).optional(),
      });
      const { action, rejectionReason } = schema.parse(req.body);

      const [pay] = await db.select().from(payments).where(eq(payments.id, paymentId)).limit(1);
      if (!pay) return res.status(404).json({ error: 'Payment record not found' });

      if (action === 'verify') {
        const [updatedPay] = await db
          .update(payments)
          .set({
            status: 'verified',
            verifiedBy: req.dbUser!.email,
            verifiedAt: new Date(),
            rejectionReason: '',
          })
          .where(eq(payments.id, paymentId))
          .returning();

        if (pay.bookingId) {
          const [b] = await db.select().from(bookings).where(eq(bookings.id, pay.bookingId)).limit(1);
          if (b) {
            const verifiedForBooking = await db
              .select()
              .from(payments)
              .where(and(eq(payments.bookingId, b.id), eq(payments.status, 'verified')));
            const totalPaid = verifiedForBooking.reduce((sum, p) => sum + p.amount, 0);
            const due = Math.max(0, b.totalAmount - totalPaid);
            const pStatus = totalPaid >= b.totalAmount ? 'verified' : totalPaid > 0 ? 'partial' : 'unpaid';

            await db
              .update(bookings)
              .set({
                advancePaid: totalPaid,
                dueAmount: due,
                paymentStatus: pStatus,
                // Move to pending_approval — Booking Approval still required separately!
                bookingStatus: b.bookingStatus === 'approved' ? 'approved' : 'pending_approval',
              })
              .where(eq(bookings.id, b.id));

            if (b.userId) {
              await createNotification({
                userId: b.userId,
                audience: 'customer',
                type: 'payment_received',
                title: 'Payment Verified',
                message: `Payment ${pay.paymentCode} (৳${pay.amount}) verified for ${b.bookingCode}. Awaiting final booking approval.`,
              });
            }
          }
        }

        await logAudit(
          req.dbUser!.email,
          req.dbUser!.role,
          'VERIFY_PAYMENT',
          'payment',
          pay.paymentCode,
          `Verified ৳${pay.amount} (${pay.method})`
        );
        return res.json({ payment: updatedPay });
      } else {
        const reason = rejectionReason?.trim() || 'Transaction ID could not be matched';
        const [updatedPay] = await db
          .update(payments)
          .set({
            status: 'rejected',
            rejectionReason: reason,
            verifiedBy: req.dbUser!.email,
            verifiedAt: new Date(),
          })
          .where(eq(payments.id, paymentId))
          .returning();

        if (pay.bookingId) {
          const [b] = await db.select().from(bookings).where(eq(bookings.id, pay.bookingId)).limit(1);
          if (b) {
            await db
              .update(bookings)
              .set({
                paymentStatus: 'rejected',
                bookingStatus: 'pending_payment',
              })
              .where(eq(bookings.id, b.id));

            if (b.userId) {
              await createNotification({
                userId: b.userId,
                audience: 'customer',
                type: 'payment_rejected',
                title: 'Payment Verification Rejected',
                message: `Payment ${pay.paymentCode} was rejected: ${reason}. Please resubmit a valid transaction.`,
              });
            }
          }
        }

        await logAudit(
          req.dbUser!.email,
          req.dbUser!.role,
          'REJECT_PAYMENT',
          'payment',
          pay.paymentCode,
          reason
        );
        return res.json({ payment: updatedPay });
      }
    } catch (error) {
      console.error('POST /admin/payments/:id/verify failed:', error);
      res.status(400).json({ error: 'Unable to update payment verification status' });
    }
  }
);

// Admin Booking Approval & Automatic Unique Voucher Generation (Blueprint Section 14 & 30.17)
apiRouter.post(
  '/admin/bookings/:id/decision',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'booking_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const bookingId = Number(req.params.id);
      const schema = z.object({
        action: z.enum(['approve', 'reject', 'complete', 'no_show']),
        note: z.string().max(240).optional(),
      });
      const { action, note } = schema.parse(req.body);

      const [b] = await db.select().from(bookings).where(eq(bookings.id, bookingId)).limit(1);
      if (!b) return res.status(404).json({ error: 'Booking not found' });

      if (action === 'approve') {
        const [updated] = await db
          .update(bookings)
          .set({
            bookingStatus: 'approved',
            approvedBy: req.dbUser!.email,
            approvedAt: new Date(),
            holdExpiresAt: null,
          })
          .where(eq(bookings.id, bookingId))
          .returning();

        // Generate Unique Voucher ONLY after Admin Approval
        let [voucher] = await db.select().from(vouchers).where(eq(vouchers.bookingId, bookingId)).limit(1);
        if (!voucher) {
          const voucherCode = generateUniqueCode('N7-VCH');
          const qrPayload = JSON.stringify({
            brand: 'NEXUS 7',
            voucherCode,
            bookingCode: b.bookingCode,
            facility: b.facilitySlug,
            resource: b.resourceCode,
            date: b.businessDate,
            slot: `${b.startHour}:00-${b.endHour}:00`,
            total: b.totalAmount,
            paid: b.advancePaid,
            due: b.dueAmount,
          });
          const [insertedVoucher] = await db
            .insert(vouchers)
            .values({
              voucherCode,
              bookingId,
              qrPayload,
              approvedBy: req.dbUser!.email,
            })
            .returning();
          voucher = insertedVoucher;
        }

        // Award Loyalty Points on approval if registered customer
        if (b.userId) {
          const earnedPoints = Math.max(10, Math.floor(b.totalAmount / 100) * 5);
          await db
            .update(users)
            .set({ loyaltyPoints: sql`${users.loyaltyPoints} + ${earnedPoints}` })
            .where(eq(users.id, b.userId));
          await db.insert(loyaltyTransactions).values({
            userId: b.userId,
            pointsDelta: earnedPoints,
            reason: `Approved booking ${b.bookingCode}`,
          });
          await createNotification({
            userId: b.userId,
            audience: 'customer',
            type: 'voucher_generated',
            title: 'Booking Approved & Voucher Issued',
            message: `${b.bookingCode} is approved! Voucher ${voucher.voucherCode} is ready to view/download (+${earnedPoints} loyalty points).`,
          });
        }

        await logAudit(
          req.dbUser!.email,
          req.dbUser!.role,
          'APPROVE_BOOKING',
          'booking',
          b.bookingCode,
          `Issued voucher ${voucher.voucherCode}`
        );
        return res.json({ booking: updated, voucher });
      }

      const nextStatus = action === 'reject' ? 'rejected' : action === 'complete' ? 'completed' : 'no_show';
      const [updated] = await db
        .update(bookings)
        .set({
          bookingStatus: nextStatus,
          cancellationReason: note || b.cancellationReason,
        })
        .where(eq(bookings.id, bookingId))
        .returning();

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        `BOOKING_${nextStatus.toUpperCase()}`,
        'booking',
        b.bookingCode,
        note || ''
      );
      res.json({ booking: updated });
    } catch (error) {
      console.error('POST /admin/bookings/:id/decision failed:', error);
      res.status(400).json({ error: 'Unable to update booking status' });
    }
  }
);

// Admin Refund Approval (Never automatic)
apiRouter.post(
  '/admin/refunds/:id/decision',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'accountant']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const action = req.body?.action === 'approve' ? 'approved' : 'rejected';
      const [ref] = await db.select().from(refunds).where(eq(refunds.id, id)).limit(1);
      if (!ref) return res.status(404).json({ error: 'Refund request not found' });

      const [updated] = await db
        .update(refunds)
        .set({
          status: action,
          reviewedBy: req.dbUser!.email,
          reviewedAt: new Date(),
        })
        .where(eq(refunds.id, id))
        .returning();

      if (action === 'approved') {
        await db
          .update(bookings)
          .set({ paymentStatus: 'refunded' })
          .where(eq(bookings.id, ref.bookingId));
      }

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        `REFUND_${action.toUpperCase()}`,
        'refund',
        String(id),
        `৳${ref.amount}`
      );
      res.json({ refund: updated });
    } catch (error) {
      res.status(400).json({ error: 'Unable to process refund decision' });
    }
  }
);

// Admin Facility & Pricing Configuration (All fees & capacities editable, ZERO hardcoding!)
apiRouter.put(
  '/admin/facilities/:id',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const schema = z.object({
        normalPrice: z.number().int().min(0),
        peakPrice: z.number().int().min(0),
        peakStartHour: z.number().int().min(6).max(26),
        peakEndHour: z.number().int().min(7).max(27),
        weekendPrice: z.number().int().min(0),
        sessionDurationMin: z.number().int().min(30).max(180),
        capacity: z.number().int().min(1).max(200),
        isActive: z.boolean(),
      });
      const body = schema.parse(req.body);

      const [updated] = await db
        .update(facilities)
        .set({ ...body, updatedAt: new Date() })
        .where(eq(facilities.id, id))
        .returning();

      if (updated.slug === 'swimming_pool') {
        await db
          .update(resources)
          .set({ capacity: body.capacity })
          .where(eq(resources.code, 'swimming_pool'));
      }

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        'UPDATE_FACILITY_PRICING',
        'facility',
        updated.slug,
        `Normal ৳${body.normalPrice}, Peak ৳${body.peakPrice}, Active=${body.isActive}`
      );
      res.json({ facility: updated });
    } catch (error) {
      res.status(400).json({ error: 'Invalid facility pricing parameters' });
    }
  }
);

apiRouter.post(
  '/admin/maintenance',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        resourceCode: z.string(),
        businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        startHour: z.number().int().min(6).max(26),
        endHour: z.number().int().min(7).max(27),
        reason: z.string().min(3).max(160),
      });
      const body = schema.parse(req.body);
      const [created] = await db
        .insert(maintenanceSchedules)
        .values({ ...body, createdByEmail: req.dbUser!.email })
        .returning();
      res.status(201).json({ maintenance: created });
    } catch (error) {
      res.status(400).json({ error: 'Unable to add maintenance schedule' });
    }
  }
);

/* ============================================================================
 * 8. ADDITIONAL ITEMS, INVENTORY, PURCHASES, POS & SHIFT HANDOVER
 * ========================================================================== */

apiRouter.post(
  '/admin/categories',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'sales_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        nameEn: z.string().min(2).max(50),
        nameBn: z.string().min(1).max(60),
      });
      const { nameEn, nameBn } = schema.parse(req.body);
      const slug = nameEn.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') + '-' + Math.floor(10 + Math.random() * 90);
      const [cat] = await db.insert(itemCategories).values({ nameEn, nameBn, slug }).returning();
      res.status(201).json({ category: cat });
    } catch (error) {
      res.status(400).json({ error: 'Unable to create product category' });
    }
  }
);

apiRouter.post(
  '/admin/products',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'sales_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        categoryId: z.number().int(),
        nameEn: z.string().min(2).max(80),
        nameBn: z.string().min(1).max(80),
        description: z.string().max(240),
        purchasePrice: z.number().int().min(0),
        sellingPrice: z.number().int().min(1),
        stockQuantity: z.number().int().min(0),
        lowStockThreshold: z.number().int().min(0).default(5),
        unit: z.string().min(1).max(20).default('pcs'),
        isFeatured: z.boolean().default(false),
        isHidden: z.boolean().default(false),
      });
      const body = schema.parse(req.body);
      const status = computeProductStatus(body.stockQuantity, body.lowStockThreshold, 'available');

      const [prod] = await db
        .insert(products)
        .values({ ...body, availabilityStatus: status })
        .returning();

      if (body.stockQuantity > 0) {
        await db.insert(stockMovements).values({
          productId: prod.id,
          type: 'purchase',
          quantityDelta: body.stockQuantity,
          note: 'Initial product stock entry',
          staffName: req.dbUser!.fullName,
        });
      }

      await logAudit(req.dbUser!.email, req.dbUser!.role, 'CREATE_PRODUCT', 'product', String(prod.id), prod.nameEn);
      res.status(201).json({ product: prod });
    } catch (error) {
      res.status(400).json({ error: 'Invalid product details' });
    }
  }
);

apiRouter.put(
  '/admin/products/:id',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'sales_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const schema = z.object({
        sellingPrice: z.number().int().min(1).optional(),
        purchasePrice: z.number().int().min(0).optional(),
        stockDelta: z.number().int().optional(),
        stockReason: z.enum(['purchase', 'adjustment', 'damaged']).optional(),
        stockNote: z.string().max(160).optional(),
        isHidden: z.boolean().optional(),
        isFeatured: z.boolean().optional(),
        availabilityStatus: z.enum(['available', 'low_stock', 'sold_out', 'temporarily_unavailable']).optional(),
      });
      const body = schema.parse(req.body);
      const [existing] = await db.select().from(products).where(eq(products.id, id)).limit(1);
      if (!existing) return res.status(404).json({ error: 'Product not found' });

      const newStock = Math.max(0, existing.stockQuantity + (body.stockDelta || 0));
      const desiredStatus = body.availabilityStatus ?? existing.availabilityStatus;
      const computedStatus =
        body.availabilityStatus === 'temporarily_unavailable' || body.availabilityStatus === 'sold_out'
          ? body.availabilityStatus
          : computeProductStatus(newStock, existing.lowStockThreshold, desiredStatus);

      const [updated] = await db
        .update(products)
        .set({
          sellingPrice: body.sellingPrice ?? existing.sellingPrice,
          purchasePrice: body.purchasePrice ?? existing.purchasePrice,
          stockQuantity: newStock,
          isHidden: body.isHidden ?? existing.isHidden,
          isFeatured: body.isFeatured ?? existing.isFeatured,
          availabilityStatus: computedStatus,
          updatedAt: new Date(),
        })
        .where(eq(products.id, id))
        .returning();

      if (body.stockDelta && body.stockDelta !== 0) {
        await db.insert(stockMovements).values({
          productId: id,
          type: body.stockReason || 'adjustment',
          quantityDelta: body.stockDelta,
          note: body.stockNote || 'Manual stock adjustment',
          staffName: req.dbUser!.fullName,
        });
      }

      await logAudit(req.dbUser!.email, req.dbUser!.role, 'UPDATE_PRODUCT', 'product', String(id), updated.nameEn);
      res.json({ product: updated });
    } catch (error) {
      res.status(400).json({ error: 'Unable to update product' });
    }
  }
);

apiRouter.post(
  '/admin/purchases',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'sales_staff', 'accountant']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        supplierName: z.string().min(2).max(80),
        supplierContact: z.string().max(40).optional(),
        productId: z.number().int(),
        quantity: z.number().int().min(1),
        unitCost: z.number().int().min(1),
        paymentStatus: z.enum(['paid', 'due']).default('paid'),
      });
      const body = schema.parse(req.body);
      const [prod] = await db.select().from(products).where(eq(products.id, body.productId)).limit(1);
      if (!prod) return res.status(404).json({ error: 'Product not found' });

      const totalCost = body.quantity * body.unitCost;
      const today = getCurrentBusinessDate();

      const [purchase] = await db
        .insert(purchases)
        .values({
          supplierName: body.supplierName,
          supplierContact: body.supplierContact || '',
          productId: body.productId,
          quantity: body.quantity,
          unitCost: body.unitCost,
          totalCost,
          paymentStatus: body.paymentStatus,
          businessDate: today,
          staffName: req.dbUser!.fullName,
        })
        .returning();

      const nextStock = prod.stockQuantity + body.quantity;
      await db
        .update(products)
        .set({
          stockQuantity: nextStock,
          purchasePrice: body.unitCost,
          availabilityStatus: computeProductStatus(nextStock, prod.lowStockThreshold, 'available'),
          updatedAt: new Date(),
        })
        .where(eq(products.id, prod.id));

      await db.insert(stockMovements).values({
        productId: prod.id,
        type: 'purchase',
        quantityDelta: body.quantity,
        note: `Supplier: ${body.supplierName}`,
        staffName: req.dbUser!.fullName,
      });

      await db.insert(expenses).values({
        category: 'product_purchase',
        title: `Stock Purchase: ${prod.nameEn} (${body.quantity} ${prod.unit})`,
        amount: totalCost,
        businessDate: today,
        notes: `Supplier: ${body.supplierName}`,
        recordedBy: req.dbUser!.fullName,
      });

      res.status(201).json({ purchase });
    } catch (error) {
      res.status(400).json({ error: 'Unable to record stock purchase' });
    }
  }
);

apiRouter.post(
  '/admin/pos/sales',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'sales_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        items: z.array(z.object({ productId: z.number().int(), quantity: z.number().int().min(1) })).min(1),
        discount: z.number().int().min(0).default(0),
        paymentMethod: z.enum(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']),
        customerId: z.number().int().positive().optional(),
        redeemPoints: z.number().int().min(0).default(0),
        customerName: z.string().max(80).optional(),
        customerMobile: z.string().max(20).optional(),
      });
      const body = schema.parse(req.body);
      const today = getCurrentBusinessDate();

      const lineItems = [];
      let subtotal = 0;
      let totalCost = 0;

      for (const item of body.items) {
        const [prod] = await db.select().from(products).where(eq(products.id, item.productId)).limit(1);
        if (!prod) return res.status(404).json({ error: `Product #${item.productId} not found.` });
        if (prod.stockQuantity < item.quantity) {
          return res.status(400).json({ error: `Insufficient stock for ${prod.nameEn} (${prod.stockQuantity} left).` });
        }

        const lineTotal = prod.sellingPrice * item.quantity;
        subtotal += lineTotal;
        totalCost += prod.purchasePrice * item.quantity;
        lineItems.push({
          productId: prod.id,
          name: prod.nameEn,
          quantity: item.quantity,
          unitPrice: prod.sellingPrice,
          unitCost: prod.purchasePrice,
          lineTotal,
        });
      }

      let memberRecord: typeof users.$inferSelect | null = null;
      let actualRedeemed = 0;
      if (body.customerId) {
        const [foundUser] = await db.select().from(users).where(eq(users.id, body.customerId)).limit(1);
        if (!foundUser) {
          return res.status(404).json({ error: 'Selected member account not found.' });
        }
        memberRecord = foundUser;
        if (body.redeemPoints > 0) {
          if (body.redeemPoints > foundUser.loyaltyPoints) {
            return res.status(400).json({
              error: `Member only has ${foundUser.loyaltyPoints} loyalty points available.`,
            });
          }
          const maxRedeemable = Math.max(0, subtotal - body.discount);
          actualRedeemed = Math.min(body.redeemPoints, maxRedeemable);
        }
      }

      const discount = Math.min(subtotal, body.discount + actualRedeemed);
      const totalAmount = subtotal - discount;
      const invoiceCode = generateUniqueCode('N7-INV');

      const [sale] = await db
        .insert(sales)
        .values({
          invoiceCode,
          itemsJson: lineItems,
          subtotal,
          discount,
          totalAmount,
          totalCost,
          paymentMethod: body.paymentMethod,
          customerName: body.customerName?.trim() || memberRecord?.fullName || 'Walk-in Guest',
          customerMobile: body.customerMobile?.trim() || memberRecord?.mobile || '',
          staffName: req.dbUser!.fullName,
          businessDate: today,
          status: 'completed',
        })
        .returning();

      // Auto-deduct stock & emit low-stock alerts
      for (const li of lineItems) {
        const [prod] = await db.select().from(products).where(eq(products.id, li.productId)).limit(1);
        if (prod) {
          const nextStock = Math.max(0, prod.stockQuantity - li.quantity);
          const nextStatus = computeProductStatus(nextStock, prod.lowStockThreshold, prod.availabilityStatus);
          await db
            .update(products)
            .set({ stockQuantity: nextStock, availabilityStatus: nextStatus, updatedAt: new Date() })
            .where(eq(products.id, prod.id));

          await db.insert(stockMovements).values({
            productId: prod.id,
            type: 'sale',
            quantityDelta: -li.quantity,
            note: `POS Invoice ${invoiceCode}`,
            staffName: req.dbUser!.fullName,
          });

          if (nextStock <= prod.lowStockThreshold) {
            await createNotification({
              audience: 'admin',
              type: 'low_stock_alert',
              title: nextStock === 0 ? 'Product Sold Out' : 'Low Stock Alert',
              message: `${prod.nameEn} now has ${nextStock} ${prod.unit} remaining.`,
            });
          }
        }
      }

      // Loyalty points redemption & earning (1 pt earned per ৳50 spent at POS)
      let loyaltySummary: { redeemedPoints: number; earnedPoints: number; newBalance: number } | null = null;
      if (memberRecord) {
        const earnedPoints = Math.floor(totalAmount / 50);
        const newBalance = Math.max(0, memberRecord.loyaltyPoints - actualRedeemed + earnedPoints);
        await db
          .update(users)
          .set({ loyaltyPoints: newBalance })
          .where(eq(users.id, memberRecord.id));

        if (actualRedeemed > 0) {
          await db.insert(loyaltyTransactions).values({
            userId: memberRecord.id,
            pointsDelta: -actualRedeemed,
            reason: `Redeemed at POS Counter (${invoiceCode})`,
          });
        }
        if (earnedPoints > 0) {
          await db.insert(loyaltyTransactions).values({
            userId: memberRecord.id,
            pointsDelta: earnedPoints,
            reason: `Earned from POS Purchase (${invoiceCode})`,
          });
        }
        if (actualRedeemed > 0 || earnedPoints > 0) {
          await createNotification({
            userId: memberRecord.id,
            audience: 'customer',
            type: 'loyalty_update',
            title: 'POS Loyalty Points Updated',
            message: `Invoice ${invoiceCode}: ${earnedPoints > 0 ? `+${earnedPoints} earned` : ''}${actualRedeemed > 0 ? ` / -${actualRedeemed} redeemed` : ''}. New balance: ${newBalance} pts.`,
          });
        }
        loyaltySummary = { redeemedPoints: actualRedeemed, earnedPoints, newBalance };
      }

      // If cash sale, increment open POS shift expectedCash
      if (body.paymentMethod === 'cash') {
        const [openShift] = await db
          .select()
          .from(posShifts)
          .where(eq(posShifts.status, 'open'))
          .orderBy(desc(posShifts.openedAt))
          .limit(1);
        if (openShift) {
          await db
            .update(posShifts)
            .set({ expectedCash: openShift.expectedCash + totalAmount })
            .where(eq(posShifts.id, openShift.id));
        }
      }

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        'POS_SALE',
        'sale',
        invoiceCode,
        `৳${totalAmount} (${body.paymentMethod})${loyaltySummary ? ` · Pts +${loyaltySummary.earnedPoints}/-${loyaltySummary.redeemedPoints}` : ''}`
      );

      res.status(201).json({ sale, loyaltySummary });
    } catch (error) {
      console.error('POST /admin/pos/sales failed:', error);
      res.status(400).json({ error: 'Unable to complete POS sale' });
    }
  }
);

// Reception Desk Due Balance Collection
apiRouter.post(
  '/admin/bookings/:id/collect-due',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'accountant', 'booking_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid booking ID' });

      const schema = z.object({
        method: z.enum(['cash', 'bkash', 'nagad', 'rocket', 'bank_transfer']).default('cash'),
        amount: z.number().int().min(1).optional(),
      });
      const body = schema.parse(req.body || {});

      const [booking] = await db.select().from(bookings).where(eq(bookings.id, id)).limit(1);
      if (!booking) return res.status(404).json({ error: 'Booking not found' });
      if (booking.dueAmount <= 0) {
        return res.status(400).json({ error: 'Booking has no remaining due balance.' });
      }

      const collectAmt = Math.min(booking.dueAmount, body.amount ?? booking.dueAmount);
      const nextAdvance = booking.advancePaid + collectAmt;
      const nextDue = Math.max(0, booking.dueAmount - collectAmt);
      const nextPaymentStatus = nextDue === 0 ? 'paid' : 'partial';
      const today = getCurrentBusinessDate();
      const paymentCode = generateUniqueCode('PAY');

      const [payment] = await db
        .insert(payments)
        .values({
          paymentCode,
          bookingId: booking.id,
          userId: booking.userId,
          method: body.method,
          amount: collectAmt,
          transactionId: body.method === 'cash' ? `CASH-${paymentCode}` : `DESK-${paymentCode}`,
          senderNumber: booking.guestMobile || 'Reception Desk',
          status: 'verified',
          verifiedBy: req.dbUser!.fullName,
          verifiedAt: new Date(),
          businessDate: today,
        })
        .returning();

      const [updatedBooking] = await db
        .update(bookings)
        .set({
          advancePaid: nextAdvance,
          dueAmount: nextDue,
          paymentStatus: nextPaymentStatus,
        })
        .where(eq(bookings.id, booking.id))
        .returning();

      if (body.method === 'cash') {
        const [openShift] = await db
          .select()
          .from(posShifts)
          .where(eq(posShifts.status, 'open'))
          .orderBy(desc(posShifts.openedAt))
          .limit(1);
        if (openShift) {
          await db
            .update(posShifts)
            .set({ expectedCash: openShift.expectedCash + collectAmt })
            .where(eq(posShifts.id, openShift.id));
        }
      }

      if (booking.userId) {
        const earnedPts = Math.floor(collectAmt / 100);
        if (earnedPts > 0) {
          const [member] = await db.select().from(users).where(eq(users.id, booking.userId)).limit(1);
          if (member) {
            await db
              .update(users)
              .set({ loyaltyPoints: member.loyaltyPoints + earnedPts })
              .where(eq(users.id, member.id));
            await db.insert(loyaltyTransactions).values({
              userId: member.id,
              pointsDelta: earnedPts,
              reason: `Due Balance Settled (${booking.bookingCode})`,
            });
          }
        }
      }

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        'COLLECT_BOOKING_DUE',
        'booking',
        booking.bookingCode,
        `Collected ৳${collectAmt} via ${body.method} (Remaining due: ৳${nextDue})`
      );

      res.json({ booking: updatedBooking, payment });
    } catch (error) {
      console.error('POST /admin/bookings/:id/collect-due failed:', error);
      res.status(400).json({ error: 'Unable to collect due balance' });
    }
  }
);

// Admin Customer Loyalty Points Award / Redeem
apiRouter.post(
  '/admin/customers/:id/loyalty',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isFinite(id)) return res.status(400).json({ error: 'Invalid customer ID' });

      const schema = z.object({
        pointsDelta: z.number().int().refine((v) => v !== 0, 'Points adjustment cannot be zero'),
        reason: z.string().trim().min(2).max(160),
      });
      const body = schema.parse(req.body);

      const [target] = await db.select().from(users).where(eq(users.id, id)).limit(1);
      if (!target) return res.status(404).json({ error: 'Customer not found' });

      const nextBalance = target.loyaltyPoints + body.pointsDelta;
      if (nextBalance < 0) {
        return res.status(400).json({
          error: `Insufficient balance: ${target.fullName} currently has ${target.loyaltyPoints} pts.`,
        });
      }

      const [updated] = await db
        .update(users)
        .set({ loyaltyPoints: nextBalance })
        .where(eq(users.id, id))
        .returning();

      const [tx] = await db
        .insert(loyaltyTransactions)
        .values({
          userId: id,
          pointsDelta: body.pointsDelta,
          reason: body.reason,
        })
        .returning();

      await createNotification({
        userId: id,
        audience: 'customer',
        type: 'loyalty_update',
        title: body.pointsDelta > 0 ? 'Loyalty Points Awarded' : 'Loyalty Points Redeemed',
        message: `${body.pointsDelta > 0 ? '+' : ''}${body.pointsDelta} pts (${body.reason}). Current balance: ${nextBalance} pts.`,
      });

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        'ADJUST_LOYALTY_POINTS',
        'user',
        String(id),
        `${body.pointsDelta > 0 ? '+' : ''}${body.pointsDelta} pts for ${target.fullName}: ${body.reason}`
      );

      res.json({ user: updated, transaction: tx });
    } catch (error) {
      console.error('POST /admin/customers/:id/loyalty failed:', error);
      res.status(400).json({ error: 'Unable to adjust customer loyalty points' });
    }
  }
);

// POS Shift Handover & Cash Drawer Reconciliation (Blueprint Section 32.5)
apiRouter.post(
  '/admin/pos/shifts',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager', 'sales_staff']),
  async (req: AuthRequest, res: Response) => {
    try {
      const action = req.body?.action;
      if (action === 'open') {
        const openingCash = Number(req.body?.openingCash || 0);
        const [shift] = await db
          .insert(posShifts)
          .values({
            staffName: req.dbUser!.fullName,
            businessDate: getCurrentBusinessDate(),
            openingCash,
            expectedCash: openingCash,
            status: 'open',
            notes: String(req.body?.notes || ''),
          })
          .returning();
        return res.status(201).json({ shift });
      } else if (action === 'close') {
        const shiftId = Number(req.body?.shiftId);
        const closingCash = Number(req.body?.closingCash || 0);
        const [existing] = await db.select().from(posShifts).where(eq(posShifts.id, shiftId)).limit(1);
        if (!existing) return res.status(404).json({ error: 'Shift not found' });
        const variance = closingCash - existing.expectedCash;
        const [closed] = await db
          .update(posShifts)
          .set({
            closingCash,
            variance,
            status: 'closed',
            notes: String(req.body?.notes || existing.notes),
            closedAt: new Date(),
          })
          .where(eq(posShifts.id, shiftId))
          .returning();
        await logAudit(
          req.dbUser!.email,
          req.dbUser!.role,
          'CLOSE_POS_SHIFT',
          'pos_shift',
          String(shiftId),
          `Expected ৳${existing.expectedCash}, Counted ৳${closingCash}, Variance ৳${variance}`
        );
        return res.json({ shift: closed });
      }
      res.status(400).json({ error: 'Invalid shift action' });
    } catch (error) {
      res.status(400).json({ error: 'Unable to update POS shift' });
    }
  }
);

/* ============================================================================
 * 9. ADMIN TOURNAMENTS, COMMUNITY, DISCOUNTS, FINANCE, STAFF & SETTINGS
 * ========================================================================== */

apiRouter.post(
  '/admin/tournaments',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        name: z.string().min(3).max(90),
        sportCategory: z.string().min(2).max(40),
        startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        registrationFee: z.number().int().min(0),
        prizeMoney: z.number().int().min(0),
        maxTeams: z.number().int().min(2).max(64),
        description: z.string().max(300).default(''),
      });
      const body = schema.parse(req.body);
      const [created] = await db
        .insert(tournaments)
        .values({
          ...body,
          tournamentCode: generateUniqueCode('N7-TUR'),
          status: 'registration_open',
        })
        .returning();
      res.status(201).json({ tournament: created });
    } catch (error) {
      res.status(400).json({ error: 'Unable to create tournament' });
    }
  }
);

apiRouter.post(
  '/admin/tournaments/:id/generate-fixtures',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const tournamentId = Number(req.params.id);
      const teams = await db
        .select()
        .from(tournamentTeams)
        .where(eq(tournamentTeams.tournamentId, tournamentId));
      if (teams.length < 2) {
        return res.status(400).json({ error: 'At least 2 registered teams are required to generate fixtures.' });
      }
      const createdMatches = [];
      for (let i = 0; i < teams.length; i += 2) {
        if (teams[i + 1]) {
          const [m] = await db
            .insert(tournamentMatches)
            .values({
              tournamentId,
              stage: teams.length <= 4 ? 'Semifinal' : 'Group Stage',
              teamA: teams[i].teamName,
              teamB: teams[i + 1].teamName,
              scheduledTime: `Match ${Math.floor(i / 2) + 1} · 8:00 PM`,
              status: 'scheduled',
            })
            .returning();
          createdMatches.push(m);
        }
      }
      await db.update(tournaments).set({ status: 'ongoing' }).where(eq(tournaments.id, tournamentId));
      res.status(201).json({ matches: createdMatches });
    } catch (error) {
      res.status(400).json({ error: 'Unable to generate fixtures' });
    }
  }
);

apiRouter.post(
  '/admin/tournaments/matches/:id/result',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const matchId = Number(req.params.id);
      const schema = z.object({ scoreA: z.number().int().min(0), scoreB: z.number().int().min(0) });
      const { scoreA, scoreB } = schema.parse(req.body);
      const [match] = await db
        .update(tournamentMatches)
        .set({ scoreA, scoreB, status: 'completed' })
        .where(eq(tournamentMatches.id, matchId))
        .returning();

      // Update Points Table for both teams
      if (match) {
        const teams = await db
          .select()
          .from(tournamentTeams)
          .where(eq(tournamentTeams.tournamentId, match.tournamentId));
        const tA = teams.find((t) => t.teamName === match.teamA);
        const tB = teams.find((t) => t.teamName === match.teamB);
        if (tA) {
          const pts = scoreA > scoreB ? 3 : scoreA === scoreB ? 1 : 0;
          await db
            .update(tournamentTeams)
            .set({
              played: tA.played + 1,
              won: tA.won + (scoreA > scoreB ? 1 : 0),
              drawn: tA.drawn + (scoreA === scoreB ? 1 : 0),
              lost: tA.lost + (scoreA < scoreB ? 1 : 0),
              points: tA.points + pts,
            })
            .where(eq(tournamentTeams.id, tA.id));
        }
        if (tB) {
          const pts = scoreB > scoreA ? 3 : scoreA === scoreB ? 1 : 0;
          await db
            .update(tournamentTeams)
            .set({
              played: tB.played + 1,
              won: tB.won + (scoreB > scoreA ? 1 : 0),
              drawn: tB.drawn + (scoreA === scoreB ? 1 : 0),
              lost: tB.lost + (scoreB < scoreA ? 1 : 0),
              points: tB.points + pts,
            })
            .where(eq(tournamentTeams.id, tB.id));
        }
      }
      res.json({ match });
    } catch (error) {
      res.status(400).json({ error: 'Unable to save match result' });
    }
  }
);

apiRouter.post(
  '/admin/expenses',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'accountant', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        category: z.enum([
          'product_purchase',
          'staff_salary',
          'electricity',
          'maintenance',
          'facility_expenses',
          'marketing',
          'other',
        ]),
        title: z.string().min(2).max(120),
        amount: z.number().int().min(1),
        businessDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        notes: z.string().max(240).optional(),
      });
      const body = schema.parse(req.body);
      const [exp] = await db
        .insert(expenses)
        .values({
          ...body,
          businessDate: body.businessDate || getCurrentBusinessDate(),
          notes: body.notes || '',
          recordedBy: req.dbUser!.fullName,
        })
        .returning();

      await logAudit(req.dbUser!.email, req.dbUser!.role, 'CREATE_EXPENSE', 'expense', String(exp.id), `৳${exp.amount} · ${exp.title}`);
      res.status(201).json({ expense: exp });
    } catch (error) {
      res.status(400).json({ error: 'Invalid expense entry' });
    }
  }
);

apiRouter.post(
  '/admin/discounts',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const schema = z.object({
        code: z.string().min(3).max(24),
        name: z.string().min(3).max(80),
        type: z.enum(['percentage', 'fixed']),
        value: z.number().int().min(1),
        category: z.string().default('promotional'),
        validUntil: z.string().default('2027-12-31'),
      });
      const body = schema.parse(req.body);
      const [created] = await db
        .insert(discounts)
        .values({ ...body, code: body.code.toUpperCase(), isActive: true })
        .returning();
      res.status(201).json({ discount: created });
    } catch (error) {
      res.status(400).json({ error: 'Unable to create discount coupon (code may already exist).' });
    }
  }
);

apiRouter.put(
  '/admin/discounts/:id/toggle',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const [existing] = await db.select().from(discounts).where(eq(discounts.id, id)).limit(1);
      if (!existing) return res.status(404).json({ error: 'Discount not found' });
      const [updated] = await db
        .update(discounts)
        .set({ isActive: !existing.isActive })
        .where(eq(discounts.id, id))
        .returning();
      res.json({ discount: updated });
    } catch (error) {
      res.status(400).json({ error: 'Unable to toggle discount' });
    }
  }
);

apiRouter.put(
  '/admin/community/:id/moderate',
  requireAuth,
  requireStaff(['super_admin', 'admin', 'manager']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const status = req.body?.status === 'open' ? 'open' : 'removed';
      const [updated] = await db
        .update(playerRequests)
        .set({ status })
        .where(eq(playerRequests.id, id))
        .returning();
      res.json({ request: updated });
    } catch (error) {
      res.status(400).json({ error: 'Unable to moderate player request' });
    }
  }
);

apiRouter.put(
  '/admin/users/:id/role',
  requireAuth,
  requireStaff(['super_admin']),
  async (req: AuthRequest, res: Response) => {
    try {
      const id = Number(req.params.id);
      const schema = z.object({
        role: z.enum(['super_admin', 'admin', 'manager', 'accountant', 'booking_staff', 'sales_staff', 'viewer', 'customer']),
        status: z.enum(['active', 'suspended']).optional(),
      });
      const body = schema.parse(req.body);
      const [updated] = await db
        .update(users)
        .set(body)
        .where(eq(users.id, id))
        .returning();
      await logAudit(req.dbUser!.email, req.dbUser!.role, 'UPDATE_USER_ROLE', 'user', String(id), `Role=${body.role}`);
      res.json({ user: updated });
    } catch (error) {
      res.status(400).json({ error: 'Unable to update user role' });
    }
  }
);

apiRouter.put(
  '/admin/settings/:key',
  requireAuth,
  requireStaff(['super_admin', 'admin']),
  async (req: AuthRequest, res: Response) => {
    try {
      const key = String(req.params.key);
      const valueJson = req.body?.valueJson;
      if (!valueJson || typeof valueJson !== 'object') {
        return res.status(400).json({ error: 'Settings payload must be an object.' });
      }
      const [updated] = await db
        .insert(settings)
        .values({ key, valueJson, updatedAt: new Date() })
        .onConflictDoUpdate({
          target: settings.key,
          set: { valueJson, updatedAt: new Date() },
        })
        .returning();

      await logAudit(req.dbUser!.email, req.dbUser!.role, 'UPDATE_SETTINGS', 'settings', key, JSON.stringify(valueJson));
      res.json({ setting: updated });
    } catch (error) {
      res.status(400).json({ error: 'Unable to save settings' });
    }
  }
);

apiRouter.post(
  '/admin/notifications/read-all',
  requireAuth,
  requireStaff(),
  async (_req: AuthRequest, res: Response) => {
    try {
      await db
        .update(notifications)
        .set({ isRead: true })
        .where(eq(notifications.audience, 'admin'));
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: 'Unable to update notifications' });
    }
  }
);

const EXPORTABLE_SOURCE_FILES: readonly string[] = [
  'package.json',
  'tsconfig.json',
  'vite.config.ts',
  'index.html',
  'metadata.json',
  '.env.example',
  '.gitignore',
  'server.ts',
  'src/main.tsx',
  'src/App.tsx',
  'src/index.css',
  'src/types/nexus.ts',
  'src/lib/i18n.ts',
  'src/lib/firebase.ts',
  'src/lib/firebase-admin.ts',
  'src/context/AppContext.tsx',
  'src/middleware/auth.ts',
  'src/db/drizzle.config.ts',
  'src/db/index.ts',
  'src/db/schema.ts',
  'src/db/seed.ts',
  'src/server/bookingEngine.ts',
  'src/server/routes.ts',
  'src/components/PublicWebsite.tsx',
  'src/components/CustomerPanel.tsx',
  'src/components/AdminPanel.tsx',
  'src/components/Overview.tsx',
  'src/components/AdminReportsCenter.tsx',
  'src/components/BookingModal.tsx',
  'src/components/VoucherModal.tsx',
];

const EXT_TO_LANG: Record<string, string> = {
  '.ts': 'ts',
  '.tsx': 'tsx',
  '.json': 'json',
  '.html': 'html',
  '.css': 'css',
  '.example': 'bash',
  '.gitignore': 'text',
};

apiRouter.get(
  '/admin/export-codebase',
  requireAuth,
  requireStaff(['super_admin', 'admin']),
  async (req: AuthRequest, res: Response) => {
    try {
      const rootDir = process.cwd();
      const lines: string[] = [
        '# NEXUS 7 — Complete Source Codebase',
        '',
        'Bundled single-file export of all source and configuration files (binary images, lockfiles, and environment secrets omitted).',
        '',
        '## Table of Contents',
        '',
      ];

      EXPORTABLE_SOURCE_FILES.forEach((relPath, idx) => {
        lines.push(`${idx + 1}. \`${relPath}\``);
      });
      lines.push('');

      for (const relPath of EXPORTABLE_SOURCE_FILES) {
        const fullPath = path.resolve(rootDir, relPath);
        if (!fullPath.startsWith(rootDir + path.sep) || !fs.existsSync(fullPath)) continue;
        const content = fs.readFileSync(fullPath, 'utf8');
        const ext = path.extname(relPath) || path.basename(relPath);
        const lang = EXT_TO_LANG[ext] || 'text';
        lines.push('---', '', `## \`${relPath}\``, '', '```' + lang, content.replace(/\n$/, ''), '```', '');
      }

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        'EXPORT_CODEBASE',
        'system',
        'codebase',
        `Exported ${EXPORTABLE_SOURCE_FILES.length} source files`
      );

      res.json({
        filename: 'nexus7-complete-codebase.md',
        content: lines.join('\n'),
      });
    } catch (error) {
      console.error('Codebase export failed:', error);
      res.status(500).json({ error: 'Unable to export source codebase' });
    }
  }
);

apiRouter.get(
  '/admin/export-database',
  requireAuth,
  requireStaff(['super_admin', 'admin']),
  async (req: AuthRequest, res: Response) => {
    try {
      const [
        allUsers,
        allFacilities,
        allResources,
        allBookings,
        allRecurring,
        allPayments,
        allRefunds,
        allVouchers,
        allMaintenance,
        allCategories,
        allProducts,
        allPurchases,
        allSales,
        allStockMovements,
        allPosShifts,
        allTournaments,
        allTournamentTeams,
        allTournamentMatches,
        allPlayerRequests,
        allDiscounts,
        allLoyaltyTransactions,
        allExpenses,
        allNotifications,
        allRolePermissions,
        allSettings,
        allAuditLogs,
      ] = await Promise.all([
        db.select().from(users).orderBy(users.id),
        db.select().from(facilities).orderBy(facilities.id),
        db.select().from(resources).orderBy(resources.id),
        db.select().from(bookings).orderBy(desc(bookings.id)),
        db.select().from(recurringBookings).orderBy(desc(recurringBookings.id)),
        db.select().from(payments).orderBy(desc(payments.id)),
        db.select().from(refunds).orderBy(desc(refunds.id)),
        db.select().from(vouchers).orderBy(desc(vouchers.id)),
        db.select().from(maintenanceSchedules).orderBy(desc(maintenanceSchedules.id)),
        db.select().from(itemCategories).orderBy(itemCategories.id),
        db.select().from(products).orderBy(products.id),
        db.select().from(purchases).orderBy(desc(purchases.id)),
        db.select().from(sales).orderBy(desc(sales.id)),
        db.select().from(stockMovements).orderBy(desc(stockMovements.id)),
        db.select().from(posShifts).orderBy(desc(posShifts.id)),
        db.select().from(tournaments).orderBy(desc(tournaments.id)),
        db.select().from(tournamentTeams).orderBy(tournamentTeams.id),
        db.select().from(tournamentMatches).orderBy(tournamentMatches.id),
        db.select().from(playerRequests).orderBy(desc(playerRequests.id)),
        db.select().from(discounts).orderBy(discounts.id),
        db.select().from(loyaltyTransactions).orderBy(desc(loyaltyTransactions.id)),
        db.select().from(expenses).orderBy(desc(expenses.id)),
        db.select().from(notifications).orderBy(desc(notifications.id)),
        db.select().from(rolePermissions).orderBy(rolePermissions.id),
        db.select().from(settings),
        db.select().from(auditLogs).orderBy(desc(auditLogs.id)),
      ]);

      const collections = {
        users: allUsers,
        facilities: allFacilities,
        resources: allResources,
        bookings: allBookings,
        recurringBookings: allRecurring,
        payments: allPayments,
        refunds: allRefunds,
        vouchers: allVouchers,
        maintenanceSchedules: allMaintenance,
        itemCategories: allCategories,
        products: allProducts,
        purchases: allPurchases,
        sales: allSales,
        stockMovements: allStockMovements,
        posShifts: allPosShifts,
        tournaments: allTournaments,
        tournamentTeams: allTournamentTeams,
        tournamentMatches: allTournamentMatches,
        playerRequests: allPlayerRequests,
        discounts: allDiscounts,
        loyaltyTransactions: allLoyaltyTransactions,
        expenses: allExpenses,
        notifications: allNotifications,
        rolePermissions: allRolePermissions,
        settings: allSettings,
        auditLogs: allAuditLogs,
      };

      const counts: Record<string, number> = {};
      let totalRecords = 0;
      for (const [name, rows] of Object.entries(collections)) {
        counts[name] = rows.length;
        totalRecords += rows.length;
      }

      const now = new Date();
      const dd = String(now.getDate()).padStart(2, '0');
      const mm = String(now.getMonth() + 1).padStart(2, '0');
      const yy = String(now.getFullYear()).slice(-2);
      const dateTag = `${dd}-${mm}-${yy}`;

      await logAudit(
        req.dbUser!.email,
        req.dbUser!.role,
        'EXPORT_DATABASE',
        'database',
        'backup',
        `Exported ${Object.keys(collections).length} tables (${totalRecords} records) as JSON`
      );

      res.json({
        filename: `nexus7-database-backup-${dateTag}.json`,
        backup: {
          schemaVersion: '1.0',
          engine: 'Cloud SQL (PostgreSQL)',
          exportedDate: `${dd}/${mm}/${yy}`,
          exportedAtIso: now.toISOString(),
          exportedBy: req.dbUser!.email,
          totalTables: Object.keys(collections).length,
          totalRecords,
          counts,
          collections,
        },
      });
    } catch (error) {
      console.error('Database export failed:', error);
      res.status(500).json({ error: 'Unable to export database backup' });
    }
  }
);

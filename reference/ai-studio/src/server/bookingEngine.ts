import { and, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  bookings,
  discounts,
  facilities,
  maintenanceSchedules,
  resources,
} from '../db/schema.ts';

/**
 * NEXUS 7 Business Day Concept (Blueprint Section 4 & 32.2):
 * Operating Hours: 06:00 AM to 03:00 AM next day (21 hours).
 * Hours are represented as integers 6..26:
 *   6..23 => 6:00 AM .. 11:00 PM on `businessDate`
 *   24    => 12:00 AM (Midnight) on `businessDate + 1`
 *   25    => 1:00 AM on `businessDate + 1`
 *   26    => 2:00 AM on `businessDate + 1` (ends at 27 = 3:00 AM)
 */
export function getCurrentBusinessDate(now = new Date()): string {
  const adjusted = new Date(now);
  if (adjusted.getHours() < 6) {
    adjusted.setDate(adjusted.getDate() - 1);
  }
  const y = adjusted.getFullYear();
  const m = String(adjusted.getMonth() + 1).padStart(2, '0');
  const d = String(adjusted.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatHourLabel(hour: number): string {
  const normalized = hour % 24;
  const suffix = normalized >= 12 ? 'PM' : 'AM';
  const h12 = normalized % 12 === 0 ? 12 : normalized % 12;
  const nextDayTag = hour >= 24 ? ' (+1d)' : '';
  return `${h12}:00 ${suffix}${nextDayTag}`;
}

export function getSlotStartDateTime(businessDate: string, startHour: number): Date {
  const [y, m, d] = businessDate.split('-').map(Number);
  const dt = new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
  dt.setHours(startHour);
  return dt;
}

export function isEligibleFor72HourRefund(
  businessDate: string,
  startHour: number,
  cutoffHours = 72,
  now = new Date()
): { eligible: boolean; hoursUntilStart: number } {
  const slotStart = getSlotStartDateTime(businessDate, startHour);
  const diffMs = slotStart.getTime() - now.getTime();
  const hoursUntilStart = diffMs / (1000 * 60 * 60);
  return {
    eligible: hoursUntilStart >= cutoffHours,
    hoursUntilStart: Math.round(hoursUntilStart * 10) / 10,
  };
}

export function generateUniqueCode(prefix: string): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const rand = String(Math.floor(1000 + Math.random() * 9000));
  return `${prefix}-${y}${m}${d}-${rand}`;
}

/**
 * Shared Turf Conflict Matrix (Blueprint Section 3 & 25.2):
 * - shared_turf (Football / Cricket) conflicts with: shared_turf, minibar_01, minibar_02
 * - minibar_01 conflicts with: shared_turf, minibar_01 (can run alongside minibar_02!)
 * - minibar_02 conflicts with: shared_turf, minibar_02 (can run alongside minibar_01!)
 * - badminton_01 conflicts with: badminton_01
 * - pool_board_01 conflicts with: pool_board_01
 * - pool_board_02 conflicts with: pool_board_02
 * - swimming_pool is capacity-based (checked by summing active playerCount)
 */
export function getConflictingResourceCodes(resourceCode: string): string[] {
  if (resourceCode === 'shared_turf') {
    return ['shared_turf', 'minibar_01', 'minibar_02'];
  }
  if (resourceCode === 'minibar_01') {
    return ['shared_turf', 'minibar_01'];
  }
  if (resourceCode === 'minibar_02') {
    return ['shared_turf', 'minibar_02'];
  }
  return [resourceCode];
}

export const ACTIVE_OCCUPYING_STATUSES = [
  'temporary_hold',
  'pending_payment',
  'pending_verification',
  'pending_approval',
  'approved',
  'completed',
];

/**
 * Automatically release expired 15-minute temporary holds (Blueprint Section 9.3 & 32.1).
 * Notice: Bookings that moved to `pending_verification` after submitting a Transaction ID
 * have holdExpiresAt = null and are NEVER auto-released!
 */
let lastHoldCleanupAt = 0;
let holdCleanupInFlight: Promise<void> | null = null;
const HOLD_CLEANUP_INTERVAL_MS = 20_000;

export async function releaseExpiredHolds(force = false): Promise<void> {
  const nowMs = Date.now();
  if (!force && nowMs - lastHoldCleanupAt < HOLD_CLEANUP_INTERVAL_MS) {
    return;
  }
  if (holdCleanupInFlight) {
    return holdCleanupInFlight;
  }
  lastHoldCleanupAt = nowMs;
  const now = new Date(nowMs);
  holdCleanupInFlight = db
    .update(bookings)
    .set({
      bookingStatus: 'cancelled',
      cancellationReason: '15-minute temporary hold expired before payment submission',
      cancelledAt: now,
    })
    .where(
      and(
        eq(bookings.bookingStatus, 'temporary_hold'),
        lt(bookings.holdExpiresAt, now)
      )
    )
    .then(() => undefined)
    .finally(() => {
      holdCleanupInFlight = null;
    });
  return holdCleanupInFlight;
}

export async function calculateSlotPrice(params: {
  facilitySlug: string;
  resourceCode: string;
  businessDate: string;
  startHour: number;
  endHour: number;
  playerCount?: number;
  couponCode?: string;
}): Promise<{
  baseAmount: number;
  discountAmount: number;
  totalAmount: number;
  isPeak: boolean;
  isWeekend: boolean;
  appliedCoupon: string;
}> {
  const [fac] = await db
    .select()
    .from(facilities)
    .where(eq(facilities.slug, params.facilitySlug))
    .limit(1);

  if (!fac) {
    throw new Error('Facility not found');
  }

  const [resRow] = await db
    .select()
    .from(resources)
    .where(eq(resources.code, params.resourceCode))
    .limit(1);

  const normalRate = resRow?.customNormalPrice ?? fac.normalPrice;
  const peakRate = resRow?.customPeakPrice ?? fac.peakPrice;

  const dt = getSlotStartDateTime(params.businessDate, 12);
  const dayOfWeek = dt.getDay(); // 5 = Friday, 6 = Saturday in Bangladesh weekend
  const isWeekend = dayOfWeek === 5 || dayOfWeek === 6;

  let hourlyTotal = 0;
  let hasPeak = false;

  for (let h = params.startHour; h < params.endHour; h++) {
    const inPeak = h >= fac.peakStartHour && h < fac.peakEndHour;
    if (inPeak) hasPeak = true;
    const hourRate = inPeak
      ? peakRate
      : isWeekend && fac.weekendPrice > normalRate
        ? fac.weekendPrice
        : normalRate;
    hourlyTotal += hourRate;
  }

  // Swimming pool is priced per visitor/person per session
  const multiplier = fac.isExclusive ? 1 : Math.max(1, params.playerCount || 1);
  const baseAmount = hourlyTotal * multiplier;

  let discountAmount = 0;
  let appliedCoupon = '';

  if (params.couponCode && params.couponCode.trim().length > 0) {
    const code = params.couponCode.trim().toUpperCase();
    const [coupon] = await db
      .select()
      .from(discounts)
      .where(and(eq(discounts.code, code), eq(discounts.isActive, true)))
      .limit(1);

    if (coupon) {
      if (coupon.type === 'percentage') {
        discountAmount = Math.round((baseAmount * coupon.value) / 100);
      } else {
        discountAmount = Math.min(baseAmount, coupon.value);
      }
      appliedCoupon = coupon.code;
    }
  }

  return {
    baseAmount,
    discountAmount,
    totalAmount: Math.max(0, baseAmount - discountAmount),
    isPeak: hasPeak,
    isWeekend,
    appliedCoupon,
  };
}

export async function checkSlotAvailability(params: {
  facilitySlug: string;
  resourceCode: string;
  businessDate: string;
  startHour: number;
  endHour: number;
  playerCount?: number;
  excludeBookingId?: number;
}): Promise<{
  available: boolean;
  reason?: string;
  remainingCapacity?: number;
}> {
  await releaseExpiredHolds();

  const [fac] = await db
    .select()
    .from(facilities)
    .where(eq(facilities.slug, params.facilitySlug))
    .limit(1);

  if (!fac || !fac.isActive) {
    return { available: false, reason: 'Facility is currently unavailable or temporarily closed.' };
  }

  const [resRow] = await db
    .select()
    .from(resources)
    .where(eq(resources.code, params.resourceCode))
    .limit(1);

  if (!resRow || !resRow.isActive) {
    return { available: false, reason: 'Selected resource is currently under maintenance.' };
  }

  const conflictCodes = getConflictingResourceCodes(params.resourceCode);

  // Check maintenance schedule conflicts
  const maintList = await db
    .select()
    .from(maintenanceSchedules)
    .where(
      and(
        eq(maintenanceSchedules.businessDate, params.businessDate),
        inArray(maintenanceSchedules.resourceCode, conflictCodes),
        lt(maintenanceSchedules.startHour, params.endHour),
        gt(maintenanceSchedules.endHour, params.startHour)
      )
    );

  if (maintList.length > 0) {
    return {
      available: false,
      reason: `Maintenance scheduled: ${maintList[0].reason}`,
    };
  }

  // Check overlapping active bookings
  const conditions = [
    eq(bookings.businessDate, params.businessDate),
    inArray(bookings.resourceCode, conflictCodes),
    inArray(bookings.bookingStatus, ACTIVE_OCCUPYING_STATUSES),
    lt(bookings.startHour, params.endHour),
    gt(bookings.endHour, params.startHour),
  ];

  if (params.excludeBookingId) {
    conditions.push(ne(bookings.id, params.excludeBookingId));
  }

  const overlapping = await db
    .select({
      id: bookings.id,
      facilitySlug: bookings.facilitySlug,
      resourceCode: bookings.resourceCode,
      bookingStatus: bookings.bookingStatus,
      playerCount: bookings.playerCount,
    })
    .from(bookings)
    .where(and(...conditions));

  if (!resRow.isExclusive) {
    // Capacity-based resource (Swimming Pool)
    const capacity = fac.capacity || resRow.capacity || 25;
    const bookedCount = overlapping.reduce((sum, b) => sum + (b.playerCount || 1), 0);
    const requested = Math.max(1, params.playerCount || 1);
    const remaining = Math.max(0, capacity - bookedCount);
    if (bookedCount + requested > capacity) {
      return {
        available: false,
        remainingCapacity: remaining,
        reason: `Swimming Pool slot has only ${remaining} spot(s) left out of ${capacity}.`,
      };
    }
    return { available: true, remainingCapacity: remaining - requested };
  }

  if (overlapping.length > 0) {
    const conflict = overlapping[0];
    if (
      (params.resourceCode === 'shared_turf' && conflict.resourceCode.startsWith('minibar')) ||
      (params.resourceCode.startsWith('minibar') && conflict.resourceCode === 'shared_turf')
    ) {
      return {
        available: false,
        reason: 'Shared Turf Conflict: Main turf is already reserved during this slot.',
      };
    }
    return {
      available: false,
      reason:
        conflict.bookingStatus === 'temporary_hold'
          ? 'Slot is currently on a 15-minute temporary hold by another player.'
          : 'Slot is already reserved or pending verification.',
    };
  }

  return { available: true, remainingCapacity: 1 };
}

export function generateRecurringDates(
  startDate: string,
  endDate: string,
  frequency: string,
  customDays?: number[]
): string[] {
  const results: string[] = [];
  const start = new Date(`${startDate}T12:00:00`);
  const end = new Date(`${endDate}T12:00:00`);
  if (isNaN(start.getTime()) || isNaN(end.getTime()) || end < start) {
    return results;
  }

  const cursor = new Date(start);
  let safety = 0;

  while (cursor <= end && safety < 90) {
    safety++;
    const y = cursor.getFullYear();
    const m = String(cursor.getMonth() + 1).padStart(2, '0');
    const d = String(cursor.getDate()).padStart(2, '0');
    const iso = `${y}-${m}-${d}`;

    if (frequency === 'custom') {
      const days = customDays && customDays.length > 0 ? customDays : [start.getDay()];
      if (days.includes(cursor.getDay())) {
        results.push(iso);
      }
      cursor.setDate(cursor.getDate() + 1);
    } else {
      results.push(iso);
      if (frequency === 'daily') {
        cursor.setDate(cursor.getDate() + 1);
      } else if (frequency === 'weekly') {
        cursor.setDate(cursor.getDate() + 7);
      } else if (frequency === 'biweekly') {
        cursor.setDate(cursor.getDate() + 15);
      } else if (frequency === 'monthly') {
        cursor.setMonth(cursor.getMonth() + 1);
      } else {
        cursor.setDate(cursor.getDate() + 7);
      }
    }
  }
  return results;
}

export async function getPublicSlotGrid(facilitySlug: string, businessDate: string) {
  await releaseExpiredHolds();

  const [fac] = await db
    .select()
    .from(facilities)
    .where(eq(facilities.slug, facilitySlug))
    .limit(1);

  if (!fac) throw new Error('Facility not found');

  // Determine which resources belong to this facility
  let facResources = await db
    .select()
    .from(resources)
    .where(eq(resources.facilitySlug, facilitySlug));

  if (facilitySlug === 'cricket') {
    facResources = await db
      .select()
      .from(resources)
      .where(eq(resources.code, 'shared_turf'));
  }

  const allRelevantCodes = Array.from(
    new Set(facResources.flatMap((r) => getConflictingResourceCodes(r.code)))
  );

  const dayBookings = await db
    .select({
      resourceCode: bookings.resourceCode,
      facilitySlug: bookings.facilitySlug,
      startHour: bookings.startHour,
      endHour: bookings.endHour,
      bookingStatus: bookings.bookingStatus,
      playerCount: bookings.playerCount,
    })
    .from(bookings)
    .where(
      and(
        eq(bookings.businessDate, businessDate),
        inArray(bookings.resourceCode, allRelevantCodes),
        inArray(bookings.bookingStatus, ACTIVE_OCCUPYING_STATUSES)
      )
    );

  const dayMaint = await db
    .select({
      resourceCode: maintenanceSchedules.resourceCode,
      startHour: maintenanceSchedules.startHour,
      endHour: maintenanceSchedules.endHour,
      reason: maintenanceSchedules.reason,
    })
    .from(maintenanceSchedules)
    .where(
      and(
        eq(maintenanceSchedules.businessDate, businessDate),
        inArray(maintenanceSchedules.resourceCode, allRelevantCodes)
      )
    );

  const slots = [];
  for (let hour = 6; hour <= 26; hour++) {
    const resourceStates = facResources.map((res) => {
      const conflicts = getConflictingResourceCodes(res.code);
      const maint = dayMaint.find(
        (m) => conflicts.includes(m.resourceCode) && m.startHour <= hour && m.endHour > hour
      );
      if (!fac.isActive || !res.isActive || maint) {
        return {
          resourceCode: res.code,
          resourceNameEn: res.nameEn,
          resourceNameBn: res.nameBn,
          status: 'maintenance' as const,
          bookedCount: 0,
          capacity: fac.isExclusive ? 1 : fac.capacity,
        };
      }

      const overlapping = dayBookings.filter(
        (b) => conflicts.includes(b.resourceCode) && b.startHour <= hour && b.endHour > hour
      );

      if (!res.isExclusive) {
        const cap = fac.capacity || res.capacity || 25;
        const bookedCount = overlapping.reduce((acc, b) => acc + (b.playerCount || 1), 0);
        const status = bookedCount >= cap ? 'booked' : 'available';
        return {
          resourceCode: res.code,
          resourceNameEn: res.nameEn,
          resourceNameBn: res.nameBn,
          status,
          bookedCount,
          capacity: cap,
        };
      }

      if (overlapping.length === 0) {
        return {
          resourceCode: res.code,
          resourceNameEn: res.nameEn,
          resourceNameBn: res.nameBn,
          status: 'available' as const,
          bookedCount: 0,
          capacity: 1,
        };
      }

      const primary = overlapping[0];
      let status: 'booked' | 'temporary_hold' | 'pending_verification' = 'booked';
      if (primary.bookingStatus === 'temporary_hold' || primary.bookingStatus === 'pending_payment') {
        status = 'temporary_hold';
      } else if (
        primary.bookingStatus === 'pending_verification' ||
        primary.bookingStatus === 'pending_approval'
      ) {
        status = 'pending_verification';
      }

      return {
        resourceCode: res.code,
        resourceNameEn: res.nameEn,
        resourceNameBn: res.nameBn,
        status,
        bookedCount: 1,
        capacity: 1,
      };
    });

    const isPeak = hour >= fac.peakStartHour && hour < fac.peakEndHour;
    slots.push({
      hour,
      label: formatHourLabel(hour),
      endLabel: formatHourLabel(hour + 1),
      isPeak,
      price: isPeak ? fac.peakPrice : fac.normalPrice,
      resources: resourceStates,
    });
  }

  return {
    facility: fac,
    businessDate,
    resources: facResources,
    slots,
  };
}

export { or, sql };

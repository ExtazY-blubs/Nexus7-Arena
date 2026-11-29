import { count } from 'drizzle-orm';
import { db } from './index.ts';
import {
  auditLogs,
  bookings,
  discounts,
  expenses,
  facilities,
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
} from './schema.ts';

let seedPromise: Promise<void> | null = null;
let seeded = false;

function offsetDateIso(baseIso: string, deltaDays: number): string {
  const [y, m, d] = baseIso.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const yy = dt.getUTCFullYear();
  const mm = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(dt.getUTCDate()).padStart(2, '0');
  return `${yy}-${mm}-${dd}`;
}

async function seedOperationalActivity(): Promise<void> {
  const [{ value: bookingCount }] = await db.select({ value: count() }).from(bookings);
  if (Number(bookingCount) > 0) return;

  const today = new Date().toISOString().slice(0, 10);

  // 1. Seed realistic customers & staff accounts
  const seededUsers = await db
    .insert(users)
    .values([
      {
        uid: 'seed_cust_tariq',
        customerCode: 'NXC-1001',
        email: 'tariq.rahman@example.com',
        fullName: 'Tariq Rahman',
        mobile: '01711223344',
        role: 'customer',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 420,
        preferredSport: 'Football',
        playingPosition: 'Midfielder',
        experience: 'Competitive',
        availableTime: 'Evening (7 PM - 11 PM)',
        location: 'Uttara Sector 7',
      },
      {
        uid: 'seed_cust_farhana',
        customerCode: 'NXC-1002',
        email: 'farhana.akter@example.com',
        fullName: 'Farhana Akter',
        mobile: '01819334455',
        role: 'customer',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 310,
        preferredSport: 'Badminton',
        playingPosition: 'Doubles',
        experience: 'Intermediate',
        availableTime: 'Evening (6 PM - 10 PM)',
        location: 'Uttara Sector 11',
      },
      {
        uid: 'seed_cust_rafiq',
        customerCode: 'NXC-1003',
        email: 'rafiqul.islam@example.com',
        fullName: 'Rafiqul Islam',
        mobile: '01912445566',
        role: 'customer',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 580,
        preferredSport: 'Cricket',
        playingPosition: 'All-Rounder',
        experience: 'Club Level',
        availableTime: 'Night (8 PM - 12 AM)',
        location: 'Mirpur DOHS',
      },
      {
        uid: 'seed_cust_nafisa',
        customerCode: 'NXC-1004',
        email: 'nafisa.chowdhury@example.com',
        fullName: 'Nafisa Chowdhury',
        mobile: '01675556677',
        role: 'customer',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 265,
        preferredSport: 'Swimming Pool',
        playingPosition: 'Freestyle',
        experience: 'Intermediate',
        availableTime: 'Morning (7 AM - 10 AM)',
        location: 'Banani',
      },
      {
        uid: 'seed_cust_ashfaq',
        customerCode: 'NXC-1005',
        email: 'ashfaq.mahmud@example.com',
        fullName: 'Ashfaq Mahmud',
        mobile: '01755667788',
        role: 'customer',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 195,
        preferredSport: '8-Ball Pool',
        playingPosition: 'Precision Cue',
        experience: 'Advanced',
        availableTime: 'Late Night (9 PM - 1 AM)',
        location: 'Uttara Sector 4',
      },
      {
        uid: 'seed_staff_manager',
        customerCode: 'NXS-2001',
        email: 'manager@nexus7arena.com',
        fullName: 'Kamrul Hasan',
        mobile: '01700777101',
        role: 'manager',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 0,
        preferredSport: 'Football',
        location: 'NEXUS 7 Arena',
      },
      {
        uid: 'seed_staff_accountant',
        customerCode: 'NXS-2002',
        email: 'accounts@nexus7arena.com',
        fullName: 'Sadia Afrin',
        mobile: '01700777102',
        role: 'accountant',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 0,
        preferredSport: 'Badminton',
        location: 'NEXUS 7 Arena',
      },
      {
        uid: 'seed_staff_pos',
        customerCode: 'NXS-2003',
        email: 'desk@nexus7arena.com',
        fullName: 'Mehedi Hasan',
        mobile: '01700777103',
        role: 'sales_staff',
        isVerified: true,
        status: 'active',
        loyaltyPoints: 0,
        preferredSport: 'Cricket',
        location: 'NEXUS 7 Arena',
      },
    ])
    .onConflictDoNothing()
    .returning();

  const allUsers = seededUsers.length > 0 ? seededUsers : await db.select().from(users);
  const custByEmail = new Map(allUsers.map((u) => [u.email, u]));
  const uTariq = custByEmail.get('tariq.rahman@example.com') || allUsers[0];
  const uFarhana = custByEmail.get('farhana.akter@example.com') || allUsers[0];
  const uRafiq = custByEmail.get('rafiqul.islam@example.com') || allUsers[0];
  const uNafisa = custByEmail.get('nafisa.chowdhury@example.com') || allUsers[0];
  const uAshfaq = custByEmail.get('ashfaq.mahmud@example.com') || allUsers[0];

  // 2. Seed 3 active recurring subscriptions
  const insertedRecurring = await db
    .insert(recurringBookings)
    .values([
      {
        recurringCode: 'REC-701',
        userId: uTariq?.id ?? null,
        facilitySlug: 'football',
        resourceCode: 'shared_turf',
        frequency: 'weekly',
        startDate: offsetDateIso(today, -14),
        endDate: offsetDateIso(today, 28),
        startHour: 20,
        durationHours: 1,
        totalOccurrences: 7,
        totalAmount: 12600,
        minAdvanceRequired: 6300,
        status: 'active',
      },
      {
        recurringCode: 'REC-702',
        userId: uFarhana?.id ?? null,
        facilitySlug: 'badminton',
        resourceCode: 'badminton_01',
        frequency: 'weekly',
        startDate: offsetDateIso(today, -7),
        endDate: offsetDateIso(today, 21),
        startHour: 19,
        durationHours: 1,
        totalOccurrences: 5,
        totalAmount: 4500,
        minAdvanceRequired: 2250,
        status: 'active',
      },
      {
        recurringCode: 'REC-703',
        userId: uNafisa?.id ?? null,
        facilitySlug: 'swimming_pool',
        resourceCode: 'swimming_pool',
        frequency: 'weekly',
        startDate: offsetDateIso(today, -7),
        endDate: offsetDateIso(today, 35),
        startHour: 8,
        durationHours: 1,
        totalOccurrences: 6,
        totalAmount: 4800,
        minAdvanceRequired: 2400,
        status: 'active',
      },
    ])
    .onConflictDoNothing()
    .returning();

  const rec1Id = insertedRecurring[0]?.id ?? null;

  // 3. Seed 28 multi-day bookings across all 6 facilities (past 13 days + today + tomorrow)
  interface SeedBookingSpec {
    code: string;
    dayOffset: number;
    facilitySlug: string;
    resourceCode: string;
    startHour: number;
    endHour: number;
    playerCount: number;
    totalAmount: number;
    advancePaid: number;
    bookingStatus: string;
    paymentStatus: string;
    method: string;
    user: typeof uTariq;
    isGuest?: boolean;
    guestName?: string;
    guestMobile?: string;
    recurringId?: number | null;
  }

  const bookingSpecs: SeedBookingSpec[] = [
    // Past 13 days — rich daily trend curve across all 6 facilities
    { code: 'NX7-261101', dayOffset: -13, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 20, endHour: 21, playerCount: 12, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uTariq, recurringId: rec1Id },
    { code: 'NX7-261102', dayOffset: -12, facilitySlug: 'badminton', resourceCode: 'badminton_01', startHour: 19, endHour: 20, playerCount: 4, totalAmount: 900, advancePaid: 900, bookingStatus: 'approved', paymentStatus: 'paid', method: 'nagad', user: uFarhana },
    { code: 'NX7-261103', dayOffset: -11, facilitySlug: 'cricket', resourceCode: 'shared_turf', startHour: 21, endHour: 22, playerCount: 14, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uRafiq },
    { code: 'NX7-261104', dayOffset: -11, facilitySlug: 'eight_ball_pool', resourceCode: 'pool_board_01', startHour: 22, endHour: 23, playerCount: 2, totalAmount: 600, advancePaid: 600, bookingStatus: 'approved', paymentStatus: 'paid', method: 'cash', user: uAshfaq },
    { code: 'NX7-261105', dayOffset: -10, facilitySlug: 'swimming_pool', resourceCode: 'swimming_pool', startHour: 9, endHour: 10, playerCount: 4, totalAmount: 1200, advancePaid: 1200, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uNafisa },
    { code: 'NX7-261106', dayOffset: -9, facilitySlug: 'mini_bar', resourceCode: 'minibar_01', startHour: 18, endHour: 20, playerCount: 8, totalAmount: 2200, advancePaid: 2200, bookingStatus: 'approved', paymentStatus: 'paid', method: 'nagad', user: uTariq },
    { code: 'NX7-261107', dayOffset: -8, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 19, endHour: 21, playerCount: 14, totalAmount: 3600, advancePaid: 3600, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uTariq },
    { code: 'NX7-261108', dayOffset: -8, facilitySlug: 'badminton', resourceCode: 'badminton_01', startHour: 20, endHour: 21, playerCount: 4, totalAmount: 900, advancePaid: 900, bookingStatus: 'approved', paymentStatus: 'paid', method: 'rocket', user: uFarhana },
    { code: 'NX7-261109', dayOffset: -7, facilitySlug: 'cricket', resourceCode: 'shared_turf', startHour: 20, endHour: 22, playerCount: 16, totalAmount: 3600, advancePaid: 3600, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uRafiq },
    { code: 'NX7-261110', dayOffset: -7, facilitySlug: 'swimming_pool', resourceCode: 'swimming_pool', startHour: 10, endHour: 11, playerCount: 5, totalAmount: 1500, advancePaid: 1500, bookingStatus: 'approved', paymentStatus: 'paid', method: 'cash', user: uNafisa },
    { code: 'NX7-261111', dayOffset: -6, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 21, endHour: 22, playerCount: 12, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uTariq, recurringId: rec1Id },
    { code: 'NX7-261112', dayOffset: -5, facilitySlug: 'mini_bar', resourceCode: 'minibar_02', startHour: 20, endHour: 22, playerCount: 6, totalAmount: 2400, advancePaid: 2400, bookingStatus: 'approved', paymentStatus: 'paid', method: 'nagad', user: uAshfaq },
    { code: 'NX7-261113', dayOffset: -5, facilitySlug: 'eight_ball_pool', resourceCode: 'pool_board_02', startHour: 21, endHour: 23, playerCount: 4, totalAmount: 1200, advancePaid: 1200, bookingStatus: 'approved', paymentStatus: 'paid', method: 'cash', user: uAshfaq },
    { code: 'NX7-261114', dayOffset: -4, facilitySlug: 'badminton', resourceCode: 'badminton_01', startHour: 19, endHour: 21, playerCount: 4, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uFarhana },
    { code: 'NX7-261115', dayOffset: -3, facilitySlug: 'cricket', resourceCode: 'shared_turf', startHour: 19, endHour: 20, playerCount: 12, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uRafiq },
    { code: 'NX7-261116', dayOffset: -3, facilitySlug: 'swimming_pool', resourceCode: 'swimming_pool', startHour: 16, endHour: 17, playerCount: 6, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'nagad', user: uNafisa },
    { code: 'NX7-261117', dayOffset: -2, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 20, endHour: 22, playerCount: 14, totalAmount: 3600, advancePaid: 3600, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uTariq },
    { code: 'NX7-261118', dayOffset: -2, facilitySlug: 'mini_bar', resourceCode: 'minibar_01', startHour: 19, endHour: 21, playerCount: 8, totalAmount: 2400, advancePaid: 2400, bookingStatus: 'approved', paymentStatus: 'paid', method: 'rocket', user: uRafiq },
    { code: 'NX7-261119', dayOffset: -1, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 19, endHour: 20, playerCount: 12, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uTariq },
    { code: 'NX7-261120', dayOffset: -1, facilitySlug: 'badminton', resourceCode: 'badminton_01', startHour: 20, endHour: 21, playerCount: 4, totalAmount: 900, advancePaid: 900, bookingStatus: 'approved', paymentStatus: 'paid', method: 'nagad', user: uFarhana },
    { code: 'NX7-261121', dayOffset: -1, facilitySlug: 'eight_ball_pool', resourceCode: 'pool_board_01', startHour: 21, endHour: 23, playerCount: 4, totalAmount: 1200, advancePaid: 1200, bookingStatus: 'approved', paymentStatus: 'paid', method: 'cash', user: uAshfaq },

    // TODAY — live active operational board across all 6 arenas & workflow states
    { code: 'NX7-261122', dayOffset: 0, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 19, endHour: 20, playerCount: 14, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uTariq, recurringId: rec1Id },
    { code: 'NX7-261123', dayOffset: 0, facilitySlug: 'cricket', resourceCode: 'shared_turf', startHour: 20, endHour: 21, playerCount: 12, totalAmount: 1800, advancePaid: 1000, bookingStatus: 'approved', paymentStatus: 'partial', method: 'nagad', user: uRafiq },
    { code: 'NX7-261124', dayOffset: 0, facilitySlug: 'swimming_pool', resourceCode: 'swimming_pool', startHour: 17, endHour: 18, playerCount: 6, totalAmount: 1800, advancePaid: 1800, bookingStatus: 'approved', paymentStatus: 'paid', method: 'bkash', user: uNafisa },
    { code: 'NX7-261125', dayOffset: 0, facilitySlug: 'badminton', resourceCode: 'badminton_01', startHour: 19, endHour: 20, playerCount: 4, totalAmount: 900, advancePaid: 900, bookingStatus: 'approved', paymentStatus: 'paid', method: 'rocket', user: uFarhana },
    { code: 'NX7-261126', dayOffset: 0, facilitySlug: 'mini_bar', resourceCode: 'minibar_01', startHour: 20, endHour: 21, playerCount: 8, totalAmount: 1200, advancePaid: 600, bookingStatus: 'pending_approval', paymentStatus: 'partial', method: 'bkash', user: uAshfaq },
    { code: 'NX7-261127', dayOffset: 0, facilitySlug: 'eight_ball_pool', resourceCode: 'pool_board_01', startHour: 21, endHour: 22, playerCount: 2, totalAmount: 600, advancePaid: 0, bookingStatus: 'pending_verification', paymentStatus: 'unpaid', method: 'bkash', user: uAshfaq, isGuest: true, guestName: 'Imran Hossain', guestMobile: '01788990011' },
    { code: 'NX7-261128', dayOffset: 0, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 22, endHour: 23, playerCount: 10, totalAmount: 1800, advancePaid: 0, bookingStatus: 'temporary_hold', paymentStatus: 'unpaid', method: 'bkash', user: uTariq },

    // TOMORROW — upcoming confirmed reservations
    { code: 'NX7-261129', dayOffset: 1, facilitySlug: 'football', resourceCode: 'shared_turf', startHour: 20, endHour: 21, playerCount: 12, totalAmount: 1800, advancePaid: 900, bookingStatus: 'approved', paymentStatus: 'partial', method: 'bkash', user: uTariq },
    { code: 'NX7-261130', dayOffset: 1, facilitySlug: 'badminton', resourceCode: 'badminton_01', startHour: 18, endHour: 19, playerCount: 4, totalAmount: 750, advancePaid: 750, bookingStatus: 'approved', paymentStatus: 'paid', method: 'nagad', user: uFarhana },
  ];

  const holdExpiry = new Date(Date.now() + 15 * 60 * 1000);
  let paySeq = 101;
  let vchSeq = 501;

  for (const spec of bookingSpecs) {
    const bDate = offsetDateIso(today, spec.dayOffset);
    const [inserted] = await db
      .insert(bookings)
      .values({
        bookingCode: spec.code,
        userId: spec.isGuest ? null : (spec.user?.id ?? null),
        isGuest: Boolean(spec.isGuest),
        guestName: spec.guestName || '',
        guestMobile: spec.guestMobile || '',
        guestVerified: Boolean(spec.isGuest),
        facilitySlug: spec.facilitySlug,
        resourceCode: spec.resourceCode,
        recurringId: spec.recurringId ?? null,
        businessDate: bDate,
        startHour: spec.startHour,
        endHour: spec.endHour,
        playerCount: spec.playerCount,
        bookingStatus: spec.bookingStatus,
        paymentStatus: spec.paymentStatus,
        totalAmount: spec.totalAmount,
        discountAmount: 0,
        advancePaid: spec.advancePaid,
        dueAmount: Math.max(0, spec.totalAmount - spec.advancePaid),
        holdExpiresAt: spec.bookingStatus === 'temporary_hold' ? holdExpiry : null,
        approvedBy: spec.bookingStatus === 'approved' ? 'Kamrul Hasan' : '',
        approvedAt: spec.bookingStatus === 'approved' ? new Date() : null,
        notes: spec.bookingStatus === 'temporary_hold' ? 'Live 15-min checkout hold' : 'Confirmed online booking',
      })
      .onConflictDoNothing()
      .returning();

    if (!inserted) continue;

    if (spec.advancePaid > 0) {
      await db
        .insert(payments)
        .values({
          paymentCode: `PAY-${paySeq}`,
          bookingId: inserted.id,
          userId: inserted.userId,
          method: spec.method,
          amount: spec.advancePaid,
          transactionId: `TXN7${paySeq}${spec.code.slice(-4)}`,
          senderNumber: spec.user?.mobile || '01711223344',
          status: 'verified',
          verifiedBy: 'Sadia Afrin',
          verifiedAt: new Date(),
          businessDate: bDate,
        })
        .onConflictDoNothing();
      paySeq += 1;
    } else if (spec.bookingStatus === 'pending_verification') {
      await db
        .insert(payments)
        .values({
          paymentCode: `PAY-${paySeq}`,
          bookingId: inserted.id,
          userId: null,
          method: 'bkash',
          amount: 300,
          transactionId: `BKX99${paySeq}LIVE`,
          senderNumber: spec.guestMobile || '01788990011',
          status: 'pending',
          businessDate: bDate,
        })
        .onConflictDoNothing();
      paySeq += 1;
    }

    if (spec.bookingStatus === 'approved') {
      const voucherCode = `VCH-7${vchSeq}`;
      await db
        .insert(vouchers)
        .values({
          voucherCode,
          bookingId: inserted.id,
          qrPayload: JSON.stringify({
            voucherCode,
            bookingCode: inserted.bookingCode,
            facility: inserted.facilitySlug,
            date: inserted.businessDate,
            slot: `${inserted.startHour}:00-${inserted.endHour}:00`,
          }),
          approvedBy: 'Kamrul Hasan',
        })
        .onConflictDoNothing();
      vchSeq += 1;
    }
  }

  // 4. Seed POS Shifts, Sales, Purchases & Stock Movements using real catalog products
  const allProducts = await db.select().from(products);
  if (allProducts.length >= 4) {
    const p1 = allProducts[0];
    const p2 = allProducts[1];
    const p3 = allProducts[2];
    const p4 = allProducts[3];

    await db.insert(posShifts).values([
      {
        staffName: 'Mehedi Hasan',
        businessDate: offsetDateIso(today, -1),
        openingCash: 5000,
        expectedCash: 7850,
        closingCash: 7850,
        variance: 0,
        status: 'closed',
        notes: 'Evening shift reconciled with zero variance',
        closedAt: new Date(),
      },
      {
        staffName: 'Mehedi Hasan',
        businessDate: today,
        openingCash: 5000,
        expectedCash: 6420,
        status: 'open',
        notes: 'Live counter shift active',
      },
    ]);

    const saleSpecs = [
      { inv: 'INV-7001', offset: -4, prod: p1, qty: 4, method: 'cash', cust: 'Tariq Rahman' },
      { inv: 'INV-7002', offset: -3, prod: p2, qty: 3, method: 'bkash', cust: 'Farhana Akter' },
      { inv: 'INV-7003', offset: -2, prod: p3, qty: 6, method: 'cash', cust: 'Rafiqul Islam' },
      { inv: 'INV-7004', offset: -1, prod: p1, qty: 5, method: 'nagad', cust: 'Walk-in Squad' },
      { inv: 'INV-7005', offset: 0, prod: p2, qty: 4, method: 'cash', cust: 'Uttara FC Players' },
      { inv: 'INV-7006', offset: 0, prod: p4, qty: 3, method: 'bkash', cust: 'Nafisa Chowdhury' },
    ];

    for (const s of saleSpecs) {
      const subtotal = s.prod.sellingPrice * s.qty;
      const totalCost = s.prod.purchasePrice * s.qty;
      await db
        .insert(sales)
        .values({
          invoiceCode: s.inv,
          itemsJson: [
            {
              productId: s.prod.id,
              name: s.prod.nameEn,
              quantity: s.qty,
              unitPrice: s.prod.sellingPrice,
              unitCost: s.prod.purchasePrice,
              lineTotal: subtotal,
            },
          ],
          subtotal,
          discount: 0,
          totalAmount: subtotal,
          totalCost,
          paymentMethod: s.method,
          customerName: s.cust,
          staffName: 'Mehedi Hasan',
          businessDate: offsetDateIso(today, s.offset),
          status: 'completed',
        })
        .onConflictDoNothing();
    }

    await db.insert(purchases).values([
      {
        supplierName: 'Dhaka Roast Coffee Co.',
        supplierContact: '01711009988',
        productId: p1.id,
        quantity: 40,
        unitCost: p1.purchasePrice,
        totalCost: p1.purchasePrice * 40,
        paymentStatus: 'paid',
        businessDate: offsetDateIso(today, -5),
        staffName: 'Kamrul Hasan',
      },
      {
        supplierName: 'FreshPress Agro Beverage',
        supplierContact: '01812007766',
        productId: p2.id,
        quantity: 35,
        unitCost: p2.purchasePrice,
        totalCost: p2.purchasePrice * 35,
        paymentStatus: 'paid',
        businessDate: offsetDateIso(today, -2),
        staffName: 'Kamrul Hasan',
      },
      {
        supplierName: 'ProSports Gear BD',
        supplierContact: '01911332211',
        productId: p4.id,
        quantity: 25,
        unitCost: p4.purchasePrice,
        totalCost: p4.purchasePrice * 25,
        paymentStatus: 'paid',
        businessDate: today,
        staffName: 'Mehedi Hasan',
      },
    ]);

    await db.insert(stockMovements).values([
      { productId: p1.id, type: 'purchase', quantityDelta: 40, note: 'Supplier restock INV-SUP-11', staffName: 'Kamrul Hasan' },
      { productId: p2.id, type: 'purchase', quantityDelta: 35, note: 'Cold-pressed juice crate restock', staffName: 'Kamrul Hasan' },
      { productId: p1.id, type: 'sale', quantityDelta: -9, note: 'POS counter sales', staffName: 'Mehedi Hasan' },
      { productId: p2.id, type: 'sale', quantityDelta: -7, note: 'POS counter sales', staffName: 'Mehedi Hasan' },
    ]);
  }

  // 5. Seed Maintenance Schedule, Loyalty Transactions, Additional Expenses, Notifications & Audit Logs
  await db.insert(maintenanceSchedules).values([
    {
      resourceCode: 'shared_turf',
      businessDate: offsetDateIso(today, 1),
      startHour: 6,
      endHour: 7,
      reason: 'Scheduled synthetic turf brushing & floodlight calibration',
      createdByEmail: 'manager@nexus7arena.com',
    },
  ]);

  if (uTariq && uFarhana && uRafiq) {
    await db.insert(loyaltyTransactions).values([
      { userId: uTariq.id, pointsDelta: 180, reason: 'Completed Football Turf Booking (NX7-261122)' },
      { userId: uRafiq.id, pointsDelta: 180, reason: 'Completed Box Cricket Match (NX7-261115)' },
      { userId: uFarhana.id, pointsDelta: 90, reason: 'Completed Badminton Court Session (NX7-261125)' },
    ]);
  }

  await db.insert(expenses).values([
    {
      category: 'staff',
      title: 'Evening Ground Staff & Referee Allowance',
      amount: 3200,
      businessDate: offsetDateIso(today, -3),
      notes: 'Weekend tournament support',
      recordedBy: 'Sadia Afrin',
    },
    {
      category: 'supplies',
      title: 'Match Footballs, Bibs & Chalk Restock',
      amount: 2400,
      businessDate: offsetDateIso(today, -1),
      notes: 'Arena equipment replenishment',
      recordedBy: 'Kamrul Hasan',
    },
  ]);

  await db.insert(notifications).values([
    {
      audience: 'admin',
      type: 'payment_pending',
      title: 'New bKash Payment Verification Needed',
      message: 'Guest booking NX7-261127 (8-Ball Pool) submitted bKash TrxID for ৳300 advance.',
      isRead: false,
    },
    {
      audience: 'admin',
      type: 'booking_approval',
      title: 'Booking Ready for Approval & Voucher',
      message: 'Mini Bar booking NX7-261126 has verified payment and awaits voucher issuance.',
      isRead: false,
    },
    {
      audience: 'admin',
      type: 'pos_shift',
      title: 'POS Counter Shift Opened',
      message: 'Mehedi Hasan opened today’s POS shift with ৳5,000 opening float.',
      isRead: true,
    },
    {
      userId: uTariq?.id ?? null,
      audience: 'customer',
      type: 'voucher_issued',
      title: 'QR Entry Voucher Ready',
      message: 'Your Football Arena booking NX7-261122 for tonight at 7:00 PM is approved.',
      isRead: false,
    },
  ]);

  await db.insert(auditLogs).values([
    {
      actorEmail: 'accounts@nexus7arena.com',
      actorRole: 'accountant',
      action: 'VERIFY_PAYMENT',
      entityType: 'payment',
      entityId: 'PAY-122',
      details: 'Verified bKash payment of ৳1,800 for NX7-261122',
    },
    {
      actorEmail: 'manager@nexus7arena.com',
      actorRole: 'manager',
      action: 'APPROVE_BOOKING',
      entityType: 'booking',
      entityId: 'NX7-261122',
      details: 'Approved booking and issued QR voucher',
    },
    {
      actorEmail: 'desk@nexus7arena.com',
      actorRole: 'sales_staff',
      action: 'OPEN_POS_SHIFT',
      entityType: 'pos_shift',
      entityId: 'SHIFT-TODAY',
      details: 'Opened counter shift with ৳5,000 float',
    },
  ]);
}

export async function ensureSeeded(): Promise<void> {
  if (seeded) return;
  if (seedPromise) return seedPromise;

  seedPromise = (async () => {
    try {
      const [{ value: facCount }] = await db.select({ value: count() }).from(facilities);
      if (Number(facCount) > 0) {
        await seedOperationalActivity();
        seeded = true;
        return;
      }

      // 1. Seed 6 Facilities (all prices Admin-configurable in DB)
      await db.insert(facilities).values([
        {
          slug: 'football',
          nameEn: 'Football Arena',
          nameBn: 'ফুটবল অ্যারেনা',
          descriptionEn:
            'FIFA-grade synthetic grass turf illuminated by glare-free stadium LED floodlights. Ideal for 5v5, 6v6, and 7v7 competitive play.',
          descriptionBn:
            'আধুনিক স্টেডিয়াম ফ্লাডলাইট সমৃদ্ধ প্রিমিয়াম সিন্থেটিক গ্রাস টার্ফ। ৫v৫, ৬v৬ এবং ৭v৭ খেলার জন্য উপযুক্ত।',
          imageUrl: '/src/assets/images/facility_turf_sports_1795873839469.jpg',
          isExclusive: true,
          normalPrice: 1500,
          peakPrice: 1800,
          peakStartHour: 19,
          peakEndHour: 23,
          weekendPrice: 1800,
          sessionDurationMin: 60,
          capacity: 1,
          isActive: true,
          rulesEn:
            'Uses Shared Main Turf. No metal studs permitted. Cancel at least 72 hours prior to kickoff for refund eligibility.',
          rulesBn:
            'মূল শেয়ার্ড টার্ফ ব্যবহার করে। মেটাল বুট নিষিদ্ধ। রিফান্ডের জন্য খেলার অন্তত ৭২ ঘণ্টা আগে বাতিল করতে হবে।',
          featuresJson: [
            'FIFA-Grade Turf',
            'LED Floodlights',
            'Locker & Shower',
            'Match Bibs & Ball',
          ],
        },
        {
          slug: 'cricket',
          nameEn: 'Box Cricket Turf',
          nameBn: 'বক্স ক্রিকেট টার্ফ',
          descriptionEn:
            'Full-enclosure high-netting box cricket pitch built on the main shared turf with bowling crease markings and night visibility.',
          descriptionBn:
            'মূল শেয়ার্ড টার্ফে সম্পূর্ণ নেট-ঘেরা বক্স ক্রিকেট পিচ, যেখানে দিনে ও রাতে সমান স্বাচ্ছন্দ্যে খেলা যায়।',
          imageUrl: '/src/assets/images/facility_turf_sports_1795873839469.jpg',
          isExclusive: true,
          normalPrice: 1200,
          peakPrice: 1500,
          peakStartHour: 14,
          peakEndHour: 19,
          weekendPrice: 1500,
          sessionDurationMin: 60,
          capacity: 1,
          isActive: true,
          rulesEn:
            'Shares main turf with Football and Mini Bar. Soft/tape tennis ball play only. Arrive 10 minutes before slot.',
          rulesBn:
            'ফুটবল ও মিনি বারের সাথে মূল মাঠ শেয়ার করে। শুধুমাত্র সফট বা টেপ টেনিস বল অনুমোদিত।',
          featuresJson: [
            'High Perimeter Netting',
            'Marked Crease',
            'Stumps Provided',
            'Night Floodlights',
          ],
        },
        {
          slug: 'mini_bar',
          nameEn: 'Mini Bar Game',
          nameBn: 'মিনি বার গেম',
          descriptionEn:
            'Fast-paced small-goal football played on twin zones (Mini Bar 01 & Mini Bar 02) on the main turf. Two independent games run simultaneously.',
          descriptionBn:
            'ছোট গোলবারে দ্রুতগতির মিনি বার খেলা। একই সময়ে Mini Bar 01 ও Mini Bar 02-এ দুটি আলাদা খেলা পরিচালনা করা যায়।',
          imageUrl: '/src/assets/images/facility_turf_sports_1795873839469.jpg',
          isExclusive: true,
          normalPrice: 800,
          peakPrice: 1000,
          peakStartHour: 19,
          peakEndHour: 23,
          weekendPrice: 1000,
          sessionDurationMin: 60,
          capacity: 1,
          isActive: true,
          rulesEn:
            'Two separate zones (Mini Bar 01 & 02) can run concurrently. Blocked whenever full-turf Football or Cricket is booked.',
          rulesBn:
            'Mini Bar 01 ও 02 একই সময়ে বুক করা যাবে। ফুল-টার্ফ ফুটবল বা ক্রিকেট চলাকালে মিনি বার বুকিং বন্ধ থাকবে।',
          featuresJson: [
            '2 Simultaneous Zones',
            'Precision Mini Goals',
            'Fast 3v3 / 4v4 Pace',
            'Admin-Configurable Pricing',
          ],
        },
        {
          slug: 'swimming_pool',
          nameEn: 'Swimming Pool',
          nameBn: 'সুইমিং পুল',
          descriptionEn:
            'Temperature-balanced architectural lap & leisure pool open to all visitors with capacity-controlled hourly sessions and poolside deck.',
          descriptionBn:
            'সবার জন্য উন্মুক্ত আধুনিক সুইমিং পুল। অ্যাকাউন্ট ছাড়াই নির্ধারিত ফি ও সেশন অনুযায়ী একক বা গ্রুপ বুকিং করা যাবে।',
          imageUrl: '/src/assets/images/facility_swimming_pool_1795873842427.jpg',
          isExclusive: false,
          normalPrice: 400,
          peakPrice: 500,
          peakStartHour: 16,
          peakEndHour: 21,
          weekendPrice: 500,
          sessionDurationMin: 60,
          capacity: 25,
          isActive: true,
          rulesEn:
            'Open to all visitors (no account mandatory). Proper swimwear required. Capacity-controlled per session; Individual & Group bookings supported.',
          rulesBn:
            'সবার জন্য উন্মুক্ত। উপযুক্ত সুইমওয়্যার বাধ্যতামূলক। প্রতি সেশনে ক্যাপাসিটি অনুযায়ী একক ও গ্রুপ বুকিং।',
          featuresJson: [
            'Filtered Crystal Water',
            'Open to All Visitors',
            'Capacity-Managed Slots',
            'Shower & Changing Rooms',
          ],
        },
        {
          slug: 'badminton',
          nameEn: 'Badminton Court',
          nameBn: 'ব্যাডমিন্টন কোর্ট',
          descriptionEn:
            'Dedicated indoor BWF-style matte PVC badminton court with glare-free linear overhead LED lighting and zero wind drift.',
          descriptionBn:
            'আলাদা ইনডোর ম্যাট পিভিসি ব্যাডমিন্টন কোর্ট ও গ্লেয়ার-ফ্রি এলইডি লাইটিং ব্যবস্থা।',
          imageUrl: '/src/assets/images/facility_badminton_court_1795873842326.jpg',
          isExclusive: true,
          normalPrice: 600,
          peakPrice: 800,
          peakStartHour: 19,
          peakEndHour: 23,
          weekendPrice: 800,
          sessionDurationMin: 60,
          capacity: 1,
          isActive: true,
          rulesEn:
            'Non-marking indoor court shoes strictly required. Exclusive 1-booking-per-slot court reservation.',
          rulesBn:
            'নন-মার্কিং ইনডোর জুতা বাধ্যতামূলক। একই সময়ে শুধুমাত্র একটি বুকিং অনুমোদিত।',
          featuresJson: [
            'Dedicated Court 01',
            'Anti-Slip PVC Mat',
            'Anti-Glare LED',
            'Acoustic Enclosure',
          ],
        },
        {
          slug: 'eight_ball_pool',
          nameEn: '8-Ball Pool Lounge',
          nameBn: '৮-বল পুল লাউঞ্জ',
          descriptionEn:
            'Upscale dark-slate billiards lounge equipped with two tournament-grade slate tables (Board 01 & Board 02) and precision cues.',
          descriptionBn:
            'দুটি আলাদা টুর্নামেন্ট-গ্রেড স্লেট পুল বোর্ড (Board 01 ও Board 02) সমৃদ্ধ প্রিমিয়াম ৮-বল পুল লাউঞ্জ।',
          imageUrl: '/src/assets/images/facility_billiards_lounge_1795873842290.jpg',
          isExclusive: true,
          normalPrice: 450,
          peakPrice: 600,
          peakStartHour: 19,
          peakEndHour: 24,
          weekendPrice: 600,
          sessionDurationMin: 60,
          capacity: 1,
          isActive: true,
          rulesEn:
            'Two independent boards (Board 01 & Board 02) can be reserved simultaneously. Refreshments served tableside.',
          rulesBn:
            'Board 01 এবং Board 02 আলাদাভাবে এবং একই সময়ে বুক করা যাবে।',
          featuresJson: [
            'Board 01 & Board 02',
            'Slate Tournament Felt',
            'Pro Maple Cues',
            'Lounge Seating',
          ],
        },
      ]).onConflictDoNothing();

      // 2. Seed 7 Physical Resources
      await db.insert(resources).values([
        {
          code: 'shared_turf',
          facilitySlug: 'football',
          nameEn: 'Shared Main Turf',
          nameBn: 'মূল শেয়ার্ড টার্ফ',
          capacity: 1,
          isExclusive: true,
          isActive: true,
        },
        {
          code: 'minibar_01',
          facilitySlug: 'mini_bar',
          nameEn: 'Mini Bar 01',
          nameBn: 'মিনি বার ০১',
          capacity: 1,
          isExclusive: true,
          isActive: true,
        },
        {
          code: 'minibar_02',
          facilitySlug: 'mini_bar',
          nameEn: 'Mini Bar 02',
          nameBn: 'মিনি বার ০২',
          capacity: 1,
          isExclusive: true,
          isActive: true,
        },
        {
          code: 'swimming_pool',
          facilitySlug: 'swimming_pool',
          nameEn: 'Main Swimming Pool',
          nameBn: 'মূল সুইমিং পুল',
          capacity: 25,
          isExclusive: false,
          isActive: true,
        },
        {
          code: 'badminton_01',
          facilitySlug: 'badminton',
          nameEn: 'Court 01',
          nameBn: 'কোর্ট ০১',
          capacity: 1,
          isExclusive: true,
          isActive: true,
        },
        {
          code: 'pool_board_01',
          facilitySlug: 'eight_ball_pool',
          nameEn: 'Board 01',
          nameBn: 'বোর্ড ০১',
          capacity: 1,
          isExclusive: true,
          isActive: true,
        },
        {
          code: 'pool_board_02',
          facilitySlug: 'eight_ball_pool',
          nameEn: 'Board 02',
          nameBn: 'বোর্ড ০২',
          capacity: 1,
          isExclusive: true,
          isActive: true,
        },
      ]).onConflictDoNothing();

      // 3. Seed Role Permissions
      await db.insert(rolePermissions).values([
        {
          role: 'super_admin',
          label: 'Super Admin',
          description: 'Full unrestricted control over all NEXUS 7 modules, settings, and roles.',
          modulesJson: [
            'dashboard', 'bookings', 'facilities', 'customers', 'payments',
            'recurring', 'vouchers', 'additional_items', 'tournaments',
            'community', 'discounts', 'finance', 'staff', 'notifications',
            'reports', 'settings',
          ],
        },
        {
          role: 'admin',
          label: 'Admin',
          description: 'Manages all approved operational modules across facilities and business units.',
          modulesJson: [
            'dashboard', 'bookings', 'facilities', 'customers', 'payments',
            'recurring', 'vouchers', 'additional_items', 'tournaments',
            'community', 'discounts', 'finance', 'notifications', 'reports',
          ],
        },
        {
          role: 'manager',
          label: 'Manager',
          description: 'Oversees daily turf operations, approvals, tournaments, and community.',
          modulesJson: [
            'dashboard', 'bookings', 'facilities', 'customers', 'payments',
            'recurring', 'vouchers', 'additional_items', 'tournaments', 'community', 'notifications',
          ],
        },
        {
          role: 'accountant',
          label: 'Accountant',
          description: 'Controls payment verification, refunds, expenses, revenue, and financial reports.',
          modulesJson: ['dashboard', 'payments', 'vouchers', 'finance', 'reports'],
        },
        {
          role: 'booking_staff',
          label: 'Booking Staff',
          description: 'Handles bookings, slot calendar, vouchers, and customer management.',
          modulesJson: ['dashboard', 'bookings', 'customers', 'recurring', 'vouchers', 'notifications'],
        },
        {
          role: 'sales_staff',
          label: 'Sales Staff',
          description: 'Operates Additional Items POS, inventory, purchases, and cash drawer shifts.',
          modulesJson: ['dashboard', 'additional_items', 'notifications'],
        },
        {
          role: 'viewer',
          label: 'Viewer',
          description: 'Read-only visibility into permitted dashboard metrics and reports.',
          modulesJson: ['dashboard', 'reports'],
        },
      ]).onConflictDoNothing();

      // 4. Seed Default Settings
      await db.insert(settings).values([
        {
          key: 'operating_hours',
          valueJson: {
            openHour: 6,
            closeHour: 27, // 3:00 AM next day (21 hours)
            labelEn: '6:00 AM – 3:00 AM (Next Day)',
            labelBn: 'সকাল ৬:০০ – পরের দিন রাত ৩:০০ (২১ ঘণ্টা)',
            holdDurationMinutes: 15,
            refundCutoffHours: 72,
          },
        },
        {
          key: 'booking_policy',
          valueJson: {
            recurringMinAdvanceSlots: 3,
            loyaltyPointsPer100Bdt: 5,
            playerRatingEnabled: false,
            onlineOrderingEnabled: false,
          },
        },
        {
          key: 'payment_accounts',
          valueJson: {
            bkash: '01700-777007 (Merchant)',
            nagad: '01800-777007 (Merchant)',
            rocket: '01900-777007 (Personal)',
            bank_transfer: 'NEXUS 7 Sports Ltd · Eastern Bank · A/C 1041070098211',
          },
        },
        {
          key: 'contact_info',
          valueJson: {
            phone: '+880 1700-777007',
            email: 'hello@nexus7arena.com',
            addressEn: 'Plot 14, Sector 7 Athletic Avenue, Uttara, Dhaka 1230',
            addressBn: 'প্লট ১৪, সেক্টর ৭ অ্যাথলেটিক অ্যাভিনিউ, উত্তরা, ঢাকা ১২৩০',
            mapEmbedUrl: 'https://maps.google.com/maps?q=Uttara,Dhaka&t=&z=14&ie=UTF8&iwloc=&output=embed',
          },
        },
      ]).onConflictDoNothing();

      // 5. Seed Additional Item Categories & Products
      const insertedCats = await db
        .insert(itemCategories)
        .values([
          { nameEn: 'Coffee Station', nameBn: 'কফি স্টেশন', slug: 'coffee-station' },
          { nameEn: 'Juice Bar', nameBn: 'জুস বার', slug: 'juice-bar' },
          { nameEn: 'Drinks', nameBn: 'পানীয়', slug: 'drinks' },
          { nameEn: 'Snacks', nameBn: 'স্ন্যাকস', slug: 'snacks' },
          { nameEn: 'Food', nameBn: 'খাবার', slug: 'food' },
          { nameEn: 'Others', nameBn: 'অন্যান্য', slug: 'others' },
        ])
        .onConflictDoNothing()
        .returning();

      const catMap = new Map(insertedCats.map((c) => [c.slug, c.id]));
      if (catMap.size > 0) {
        await db.insert(products).values([
          {
            categoryId: catMap.get('coffee-station')!,
            nameEn: 'Signature Iced Americano',
            nameBn: 'সিগনেচার আইসড আমেরিকানো',
            description: 'Double-shot dark roast espresso poured over crystal ice for pre-match focus.',
            imageUrl: '/src/assets/images/facility_coffee_juice_bar_1795873842689.jpg',
            purchasePrice: 85,
            sellingPrice: 180,
            stockQuantity: 42,
            lowStockThreshold: 8,
            unit: 'cup',
            availabilityStatus: 'available',
            isFeatured: true,
          },
          {
            categoryId: catMap.get('coffee-station')!,
            nameEn: 'Velvet Flat White',
            nameBn: 'ভেলভেট ফ্ল্যাট হোয়াইট',
            description: 'Micro-foamed steamed milk paired with single-origin arabica espresso.',
            imageUrl: '/src/assets/images/facility_coffee_juice_bar_1795873842689.jpg',
            purchasePrice: 95,
            sellingPrice: 220,
            stockQuantity: 28,
            lowStockThreshold: 6,
            unit: 'cup',
            availabilityStatus: 'available',
            isFeatured: true,
          },
          {
            categoryId: catMap.get('juice-bar')!,
            nameEn: 'Cold-Pressed Emerald Detox',
            nameBn: 'কোল্ড-প্রেসড এমারেল্ড ডিটক্স',
            description: 'Green apple, cucumber, mint, and lime pressed fresh post-session.',
            imageUrl: '/src/assets/images/facility_coffee_juice_bar_1795873842689.jpg',
            purchasePrice: 90,
            sellingPrice: 200,
            stockQuantity: 18,
            lowStockThreshold: 5,
            unit: 'bottle',
            availabilityStatus: 'available',
            isFeatured: true,
          },
          {
            categoryId: catMap.get('juice-bar')!,
            nameEn: 'Fresh Watermelon Electrolyte',
            nameBn: 'ফ্রেশ ওয়াটারমেলন ইলেক্ট্রোলাইট',
            description: 'Chilled watermelon juice with Himalayan pink salt and fresh lime.',
            imageUrl: '/src/assets/images/facility_coffee_juice_bar_1795873842689.jpg',
            purchasePrice: 70,
            sellingPrice: 160,
            stockQuantity: 4,
            lowStockThreshold: 6,
            unit: 'glass',
            availabilityStatus: 'low_stock',
            isFeatured: false,
          },
          {
            categoryId: catMap.get('drinks')!,
            nameEn: 'Isotonic Sports Hydration (500ml)',
            nameBn: 'আইসোটনিক স্পোর্টস ড্রিংক',
            description: 'Rapid hydration electrolyte sports beverage chilled to 4°C.',
            imageUrl: '',
            purchasePrice: 55,
            sellingPrice: 110,
            stockQuantity: 64,
            lowStockThreshold: 12,
            unit: 'bottle',
            availabilityStatus: 'available',
            isFeatured: false,
          },
          {
            categoryId: catMap.get('snacks')!,
            nameEn: 'High-Protein Oat & Date Bar',
            nameBn: 'হাই-প্রোটিন ওট ও খেজুর বার',
            description: 'Clean energy snack crafted with roasted almonds, oats, and dark cocoa.',
            imageUrl: '',
            purchasePrice: 65,
            sellingPrice: 130,
            stockQuantity: 0,
            lowStockThreshold: 5,
            unit: 'pcs',
            availabilityStatus: 'sold_out',
            isFeatured: false,
          },
          {
            categoryId: catMap.get('food')!,
            nameEn: 'Grilled Chicken Turf Wrap',
            nameBn: 'গ্রিল্ড চিকেন টার্ফ র‍্যাপ',
            description: 'Herb-marinated chicken breast, crisp greens, and garlic yogurt in whole-wheat wrap.',
            imageUrl: '',
            purchasePrice: 140,
            sellingPrice: 280,
            stockQuantity: 22,
            lowStockThreshold: 5,
            unit: 'pcs',
            availabilityStatus: 'available',
            isFeatured: true,
          },
          {
            categoryId: catMap.get('others')!,
            nameEn: 'Pro Grip Socks (Pair)',
            nameBn: 'প্রো গ্রিপ মোজা (জোড়া)',
            description: 'Anti-slip silicone turf grip socks suitable for Football, Cricket, and Badminton.',
            imageUrl: '',
            purchasePrice: 180,
            sellingPrice: 350,
            stockQuantity: 15,
            lowStockThreshold: 4,
            unit: 'pair',
            availabilityStatus: 'available',
            isFeatured: false,
          },
        ]);
      }

      // 6. Seed Tournaments, Teams, and Fixtures
      const insertedTournaments = await db
        .insert(tournaments)
        .values([
          {
            tournamentCode: 'N7-TUR-20261128-1001',
            name: 'NEXUS 7 Floodlight 7v7 Cup',
            sportCategory: 'Football',
            startDate: '2026-12-05',
            endDate: '2026-12-12',
            registrationFee: 6000,
            prizeMoney: 50000,
            maxTeams: 8,
            status: 'registration_open',
            description: 'Premier night-turf 7v7 knockout and group-stage tournament under stadium floodlights.',
          },
          {
            tournamentCode: 'N7-TUR-20261128-1002',
            name: 'Dhaka Midnight Box Cricket Bash',
            sportCategory: 'Cricket',
            startDate: '2026-12-14',
            endDate: '2026-12-18',
            registrationFee: 4500,
            prizeMoney: 35000,
            maxTeams: 8,
            status: 'ongoing',
            description: 'Fast 6-over tape-ball box cricket showdown played between 9 PM and 2 AM.',
          },
          {
            tournamentCode: 'N7-TUR-20261128-1003',
            name: 'NEXUS 8-Ball Masters Open',
            sportCategory: '8-Ball Pool',
            startDate: '2026-12-20',
            endDate: '2026-12-22',
            registrationFee: 1200,
            prizeMoney: 15000,
            maxTeams: 16,
            status: 'registration_open',
            description: 'Singles knockout 8-ball championship across Board 01 and Board 02.',
          },
        ])
        .onConflictDoNothing()
        .returning();

      if (insertedTournaments.length >= 2) {
        const t1 = insertedTournaments[0];
        const t2 = insertedTournaments[1];
        await db.insert(tournamentTeams).values([
          {
            tournamentId: t1.id,
            teamName: 'Uttara Strikers FC',
            captainName: 'Tanvir Ahmed',
            captainMobile: '01711223344',
            playersJson: ['Tanvir', 'Rafiq', 'Sami', 'Nabil', 'Kawsar', 'Imran', 'Zayed'],
            played: 2,
            won: 2,
            drawn: 0,
            lost: 0,
            points: 6,
          },
          {
            tournamentId: t1.id,
            teamName: 'Banani United',
            captainName: 'Farhan Kabir',
            captainMobile: '01811445566',
            playersJson: ['Farhan', 'Shuvo', 'Riad', 'Ashik', 'Tarek', 'Mizan', 'Sakib'],
            played: 2,
            won: 1,
            drawn: 1,
            lost: 0,
            points: 4,
          },
          {
            tournamentId: t1.id,
            teamName: 'Gulshan Wolves',
            captainName: 'Mehedi Hasan',
            captainMobile: '01911667788',
            playersJson: ['Mehedi', 'Arif', 'Sajid', 'Rony', 'Kamrul', 'Nayeem', 'Fahim'],
            played: 2,
            won: 0,
            drawn: 1,
            lost: 1,
            points: 1,
          },
          {
            tournamentId: t2.id,
            teamName: 'Night Riders XI',
            captainName: 'Mahmudul Islam',
            captainMobile: '01715998877',
            playersJson: ['Mahmudul', 'Sohel', 'Rifat', 'Jawad', 'Hasib', 'Alif'],
            played: 3,
            won: 3,
            drawn: 0,
            lost: 0,
            points: 6,
          },
          {
            tournamentId: t2.id,
            teamName: 'Turf Blasters',
            captainName: 'Nafis Rahman',
            captainMobile: '01614223311',
            playersJson: ['Nafis', 'Tanim', 'Siam', 'Foysal', 'Arafat', 'Rashed'],
            played: 3,
            won: 2,
            drawn: 0,
            lost: 1,
            points: 4,
          },
        ]);

        await db.insert(tournamentMatches).values([
          {
            tournamentId: t1.id,
            stage: 'Group Stage',
            teamA: 'Uttara Strikers FC',
            teamB: 'Banani United',
            scoreA: 3,
            scoreB: 1,
            scheduledTime: '2026-12-05 · 8:00 PM',
            status: 'completed',
          },
          {
            tournamentId: t1.id,
            stage: 'Group Stage',
            teamA: 'Banani United',
            teamB: 'Gulshan Wolves',
            scoreA: 2,
            scoreB: 2,
            scheduledTime: '2026-12-06 · 9:00 PM',
            status: 'completed',
          },
          {
            tournamentId: t2.id,
            stage: 'Semifinal',
            teamA: 'Night Riders XI',
            teamB: 'Turf Blasters',
            scoreA: null,
            scoreB: null,
            scheduledTime: '2026-12-17 · 10:30 PM',
            status: 'scheduled',
          },
        ]);
      }

      // 7. Seed Player Community Requests
      await db.insert(playerRequests).values([
        {
          creatorName: 'Rafiqul Islam',
          sportName: 'Football',
          requiredPlayers: 3,
          joinedPlayersJson: [{ uid: 'seed-1', name: 'Samiul Haque', mobile: '01711-009988' }],
          playDate: '2026-11-29',
          playTime: '9:00 PM – 10:00 PM',
          playingLevel: 'Intermediate',
          location: 'NEXUS 7 Main Turf',
          contactInfo: '01712-345678',
          description: 'Need 1 goalkeeper and 2 midfielders for a friendly 7v7 match. Pitch cost split equally.',
          status: 'open',
        },
        {
          creatorName: 'Nusrat Jahan',
          sportName: 'Badminton',
          requiredPlayers: 2,
          joinedPlayersJson: [],
          playDate: '2026-11-29',
          playTime: '7:00 PM – 8:00 PM',
          playingLevel: 'Competitive',
          location: 'NEXUS 7 Badminton Court 01',
          contactInfo: '01819-654321',
          description: 'Looking for a doubles pair for intense 1-hour feather shuttlecock sets.',
          status: 'open',
        },
        {
          creatorName: 'Ashraful Alam',
          sportName: 'Cricket',
          requiredPlayers: 4,
          joinedPlayersJson: [{ uid: 'seed-2', name: 'Tariq Aziz', mobile: '01911-223344' }],
          playDate: '2026-11-30',
          playTime: '11:00 PM – 1:00 AM',
          playingLevel: 'All Levels',
          location: 'NEXUS 7 Box Cricket',
          contactInfo: '01675-889900',
          description: 'Late-night box cricket session! Looking for batters and pace bowlers.',
          status: 'open',
        },
      ]);

      // 8. Seed Discount Coupons
      await db.insert(discounts).values([
        {
          code: 'NEXUS10',
          name: 'Welcome 10% Off Turf & Courts',
          type: 'percentage',
          value: 10,
          category: 'promotional',
          isActive: true,
          validUntil: '2027-06-30',
        },
        {
          code: 'NIGHT200',
          name: 'Late Night Match Flat ৳200 Off',
          type: 'fixed',
          value: 200,
          category: 'special_occasion',
          isActive: true,
          validUntil: '2027-03-31',
        },
        {
          code: 'TOURNEY15',
          name: 'Tournament Squad Practice 15% Off',
          type: 'percentage',
          value: 15,
          category: 'tournament',
          isActive: true,
          validUntil: '2027-12-31',
        },
      ]).onConflictDoNothing();

      // 9. Seed Initial Operational Expense Sample
      const today = new Date().toISOString().slice(0, 10);
      await db.insert(expenses).values([
        {
          category: 'electricity',
          title: 'Floodlight & Court LED Power Allocation',
          amount: 4200,
          businessDate: today,
          notes: 'Daily meter allocation',
          recordedBy: 'System Init',
        },
        {
          category: 'maintenance',
          title: 'Turf Brushing & Pool Filtration Chemicals',
          amount: 2800,
          businessDate: today,
          notes: 'Scheduled morning upkeep',
          recordedBy: 'System Init',
        },
      ]);

      await seedOperationalActivity();
      seeded = true;
    } catch (error) {
      seedPromise = null;
      console.error('Database seed check failed:', error);
      throw new Error('Failed to initialize NEXUS 7 catalog data', { cause: error });
    }
  })();

  return seedPromise;
}

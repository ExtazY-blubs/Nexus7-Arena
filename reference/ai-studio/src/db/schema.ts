import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  customerCode: text('customer_code').notNull().unique(),
  email: text('email').notNull(),
  fullName: text('full_name').notNull(),
  mobile: text('mobile').default('').notNull(),
  avatarUrl: text('avatar_url').default('').notNull(),
  role: text('role').default('customer').notNull(),
  isVerified: boolean('is_verified').default(true).notNull(),
  status: text('status').default('active').notNull(),
  loyaltyPoints: integer('loyalty_points').default(0).notNull(),
  preferredSport: text('preferred_sport').default('Football').notNull(),
  playingPosition: text('playing_position').default('All-Rounder').notNull(),
  experience: text('experience').default('Intermediate').notNull(),
  availableTime: text('available_time').default('Evening (7 PM - 11 PM)').notNull(),
  location: text('location').default('Dhaka').notNull(),
  contactPreference: text('contact_preference').default('Mobile / WhatsApp').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const rolePermissions = pgTable('role_permissions', {
  id: serial('id').primaryKey(),
  role: text('role').notNull().unique(),
  label: text('label').notNull(),
  description: text('description').notNull(),
  modulesJson: jsonb('modules_json').$type<string[]>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const facilities = pgTable('facilities', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  nameEn: text('name_en').notNull(),
  nameBn: text('name_bn').notNull(),
  descriptionEn: text('description_en').notNull(),
  descriptionBn: text('description_bn').notNull(),
  imageUrl: text('image_url').notNull(),
  isExclusive: boolean('is_exclusive').default(true).notNull(),
  normalPrice: integer('normal_price').notNull(),
  peakPrice: integer('peak_price').notNull(),
  peakStartHour: integer('peak_start_hour').notNull(),
  peakEndHour: integer('peak_end_hour').notNull(),
  weekendPrice: integer('weekend_price').notNull(),
  sessionDurationMin: integer('session_duration_min').default(60).notNull(),
  capacity: integer('capacity').default(1).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  rulesEn: text('rules_en').notNull(),
  rulesBn: text('rules_bn').notNull(),
  featuresJson: jsonb('features_json').$type<string[]>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const resources = pgTable('resources', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  facilitySlug: text('facility_slug').notNull(),
  nameEn: text('name_en').notNull(),
  nameBn: text('name_bn').notNull(),
  capacity: integer('capacity').default(1).notNull(),
  isExclusive: boolean('is_exclusive').default(true).notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  customNormalPrice: integer('custom_normal_price'),
  customPeakPrice: integer('custom_peak_price'),
  maintenanceNote: text('maintenance_note').default('').notNull(),
});

export const maintenanceSchedules = pgTable('maintenance_schedules', {
  id: serial('id').primaryKey(),
  resourceCode: text('resource_code').notNull(),
  businessDate: text('business_date').notNull(),
  startHour: integer('start_hour').notNull(),
  endHour: integer('end_hour').notNull(),
  reason: text('reason').notNull(),
  createdByEmail: text('created_by_email').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const recurringBookings = pgTable('recurring_bookings', {
  id: serial('id').primaryKey(),
  recurringCode: text('recurring_code').notNull().unique(),
  userId: integer('user_id').references(() => users.id),
  facilitySlug: text('facility_slug').notNull(),
  resourceCode: text('resource_code').notNull(),
  frequency: text('frequency').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  startHour: integer('start_hour').notNull(),
  durationHours: integer('duration_hours').default(1).notNull(),
  totalOccurrences: integer('total_occurrences').notNull(),
  totalAmount: integer('total_amount').notNull(),
  minAdvanceRequired: integer('min_advance_required').notNull(),
  status: text('status').default('pending_payment').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const bookings = pgTable('bookings', {
  id: serial('id').primaryKey(),
  bookingCode: text('booking_code').notNull().unique(),
  userId: integer('user_id').references(() => users.id),
  isGuest: boolean('is_guest').default(false).notNull(),
  guestName: text('guest_name').default('').notNull(),
  guestMobile: text('guest_mobile').default('').notNull(),
  guestVerified: boolean('guest_verified').default(false).notNull(),
  facilitySlug: text('facility_slug').notNull(),
  resourceCode: text('resource_code').notNull(),
  recurringId: integer('recurring_id').references(() => recurringBookings.id),
  businessDate: text('business_date').notNull(),
  startHour: integer('start_hour').notNull(),
  endHour: integer('end_hour').notNull(),
  playerCount: integer('player_count').default(1).notNull(),
  bookingStatus: text('booking_status').default('temporary_hold').notNull(),
  paymentStatus: text('payment_status').default('unpaid').notNull(),
  totalAmount: integer('total_amount').notNull(),
  discountAmount: integer('discount_amount').default(0).notNull(),
  advancePaid: integer('advance_paid').default(0).notNull(),
  dueAmount: integer('due_amount').notNull(),
  couponCode: text('coupon_code').default('').notNull(),
  holdExpiresAt: timestamp('hold_expires_at'),
  notes: text('notes').default('').notNull(),
  approvedBy: text('approved_by').default('').notNull(),
  approvedAt: timestamp('approved_at'),
  cancelledAt: timestamp('cancelled_at'),
  cancellationReason: text('cancellation_reason').default('').notNull(),
  refundEligible: boolean('refund_eligible').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  paymentCode: text('payment_code').notNull().unique(),
  bookingId: integer('booking_id').references(() => bookings.id),
  userId: integer('user_id').references(() => users.id),
  method: text('method').notNull(),
  amount: integer('amount').notNull(),
  transactionId: text('transaction_id').unique(),
  senderNumber: text('sender_number').default('').notNull(),
  status: text('status').default('pending').notNull(),
  rejectionReason: text('rejection_reason').default('').notNull(),
  verifiedBy: text('verified_by').default('').notNull(),
  verifiedAt: timestamp('verified_at'),
  businessDate: text('business_date').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const refunds = pgTable('refunds', {
  id: serial('id').primaryKey(),
  bookingId: integer('booking_id').references(() => bookings.id).notNull().unique(),
  amount: integer('amount').notNull(),
  status: text('status').default('pending').notNull(),
  reason: text('reason').default('').notNull(),
  reviewedBy: text('reviewed_by').default('').notNull(),
  reviewedAt: timestamp('reviewed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const vouchers = pgTable('vouchers', {
  id: serial('id').primaryKey(),
  voucherCode: text('voucher_code').notNull().unique(),
  bookingId: integer('booking_id').references(() => bookings.id).notNull().unique(),
  qrPayload: text('qr_payload').notNull(),
  approvedBy: text('approved_by').notNull(),
  issuedAt: timestamp('issued_at').defaultNow().notNull(),
});

export const guestOtps = pgTable('guest_otps', {
  id: serial('id').primaryKey(),
  mobile: text('mobile').notNull(),
  code: text('code').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  verified: boolean('verified').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const itemCategories = pgTable('item_categories', {
  id: serial('id').primaryKey(),
  nameEn: text('name_en').notNull(),
  nameBn: text('name_bn').notNull(),
  slug: text('slug').notNull().unique(),
  isActive: boolean('is_active').default(true).notNull(),
});

export const products = pgTable('products', {
  id: serial('id').primaryKey(),
  categoryId: integer('category_id').references(() => itemCategories.id).notNull(),
  nameEn: text('name_en').notNull(),
  nameBn: text('name_bn').notNull(),
  description: text('description').notNull(),
  imageUrl: text('image_url').default('').notNull(),
  purchasePrice: integer('purchase_price').notNull(),
  sellingPrice: integer('selling_price').notNull(),
  stockQuantity: integer('stock_quantity').default(0).notNull(),
  lowStockThreshold: integer('low_stock_threshold').default(5).notNull(),
  unit: text('unit').default('pcs').notNull(),
  availabilityStatus: text('availability_status').default('available').notNull(),
  isFeatured: boolean('is_featured').default(false).notNull(),
  isHidden: boolean('is_hidden').default(false).notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const stockMovements = pgTable('stock_movements', {
  id: serial('id').primaryKey(),
  productId: integer('product_id').references(() => products.id).notNull(),
  type: text('type').notNull(),
  quantityDelta: integer('quantity_delta').notNull(),
  note: text('note').default('').notNull(),
  staffName: text('staff_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const purchases = pgTable('purchases', {
  id: serial('id').primaryKey(),
  supplierName: text('supplier_name').notNull(),
  supplierContact: text('supplier_contact').default('').notNull(),
  productId: integer('product_id').references(() => products.id).notNull(),
  quantity: integer('quantity').notNull(),
  unitCost: integer('unit_cost').notNull(),
  totalCost: integer('total_cost').notNull(),
  paymentStatus: text('payment_status').default('paid').notNull(),
  businessDate: text('business_date').notNull(),
  staffName: text('staff_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface SaleLineItem {
  productId: number;
  name: string;
  quantity: number;
  unitPrice: number;
  unitCost: number;
  lineTotal: number;
}

export const sales = pgTable('sales', {
  id: serial('id').primaryKey(),
  invoiceCode: text('invoice_code').notNull().unique(),
  itemsJson: jsonb('items_json').$type<SaleLineItem[]>().notNull(),
  subtotal: integer('subtotal').notNull(),
  discount: integer('discount').default(0).notNull(),
  totalAmount: integer('total_amount').notNull(),
  totalCost: integer('total_cost').notNull(),
  paymentMethod: text('payment_method').notNull(),
  customerName: text('customer_name').default('').notNull(),
  customerMobile: text('customer_mobile').default('').notNull(),
  staffName: text('staff_name').notNull(),
  businessDate: text('business_date').notNull(),
  status: text('status').default('completed').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const posShifts = pgTable('pos_shifts', {
  id: serial('id').primaryKey(),
  staffName: text('staff_name').notNull(),
  businessDate: text('business_date').notNull(),
  openingCash: integer('opening_cash').notNull(),
  expectedCash: integer('expected_cash').notNull(),
  closingCash: integer('closing_cash'),
  variance: integer('variance'),
  status: text('status').default('open').notNull(),
  notes: text('notes').default('').notNull(),
  openedAt: timestamp('opened_at').defaultNow().notNull(),
  closedAt: timestamp('closed_at'),
});

export const tournaments = pgTable('tournaments', {
  id: serial('id').primaryKey(),
  tournamentCode: text('tournament_code').notNull().unique(),
  name: text('name').notNull(),
  sportCategory: text('sport_category').notNull(),
  startDate: text('start_date').notNull(),
  endDate: text('end_date').notNull(),
  registrationFee: integer('registration_fee').notNull(),
  prizeMoney: integer('prize_money').notNull(),
  maxTeams: integer('max_teams').default(8).notNull(),
  status: text('status').default('registration_open').notNull(),
  winnerTeam: text('winner_team').default('').notNull(),
  description: text('description').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tournamentTeams = pgTable('tournament_teams', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id').references(() => tournaments.id).notNull(),
  teamName: text('team_name').notNull(),
  captainName: text('captain_name').notNull(),
  captainMobile: text('captain_mobile').notNull(),
  userId: integer('user_id').references(() => users.id),
  playersJson: jsonb('players_json').$type<string[]>().notNull(),
  played: integer('played').default(0).notNull(),
  won: integer('won').default(0).notNull(),
  drawn: integer('drawn').default(0).notNull(),
  lost: integer('lost').default(0).notNull(),
  points: integer('points').default(0).notNull(),
  paymentStatus: text('payment_status').default('verified').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const tournamentMatches = pgTable('tournament_matches', {
  id: serial('id').primaryKey(),
  tournamentId: integer('tournament_id').references(() => tournaments.id).notNull(),
  stage: text('stage').notNull(),
  teamA: text('team_a').notNull(),
  teamB: text('team_b').notNull(),
  scoreA: integer('score_a'),
  scoreB: integer('score_b'),
  scheduledTime: text('scheduled_time').notNull(),
  status: text('status').default('scheduled').notNull(),
});

export interface JoinedPlayer {
  uid: string;
  name: string;
  mobile: string;
}

export const playerRequests = pgTable('player_requests', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  creatorName: text('creator_name').notNull(),
  sportName: text('sport_name').notNull(),
  requiredPlayers: integer('required_players').notNull(),
  joinedPlayersJson: jsonb('joined_players_json').$type<JoinedPlayer[]>().notNull(),
  playDate: text('play_date').notNull(),
  playTime: text('play_time').notNull(),
  playingLevel: text('playing_level').notNull(),
  location: text('location').notNull(),
  contactInfo: text('contact_info').notNull(),
  description: text('description').notNull(),
  status: text('status').default('open').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const discounts = pgTable('discounts', {
  id: serial('id').primaryKey(),
  code: text('code').notNull().unique(),
  name: text('name').notNull(),
  type: text('type').notNull(),
  value: integer('value').notNull(),
  category: text('category').notNull(),
  isActive: boolean('is_active').default(true).notNull(),
  validUntil: text('valid_until').default('2027-12-31').notNull(),
  usageCount: integer('usage_count').default(0).notNull(),
});

export const loyaltyTransactions = pgTable('loyalty_transactions', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id).notNull(),
  pointsDelta: integer('points_delta').notNull(),
  reason: text('reason').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const expenses = pgTable('expenses', {
  id: serial('id').primaryKey(),
  category: text('category').notNull(),
  title: text('title').notNull(),
  amount: integer('amount').notNull(),
  businessDate: text('business_date').notNull(),
  notes: text('notes').default('').notNull(),
  recordedBy: text('recorded_by').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const notifications = pgTable('notifications', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id),
  audience: text('audience').notNull(),
  type: text('type').notNull(),
  title: text('title').notNull(),
  message: text('message').notNull(),
  isRead: boolean('is_read').default(false).notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  actorEmail: text('actor_email').notNull(),
  actorRole: text('actor_role').notNull(),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').default('').notNull(),
  details: text('details').default('').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const settings = pgTable('settings', {
  id: serial('id').primaryKey(),
  key: text('key').notNull().unique(),
  valueJson: jsonb('value_json').$type<Record<string, unknown>>().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

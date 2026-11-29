export type PortalMode = 'public' | 'customer' | 'admin';
export type Language = 'en' | 'bn';
export type ThemeMode = 'dark' | 'light';

export interface FacilityRecord {
  id: number;
  slug: string;
  nameEn: string;
  nameBn: string;
  descriptionEn: string;
  descriptionBn: string;
  imageUrl: string;
  isExclusive: boolean;
  normalPrice: number;
  peakPrice: number;
  peakStartHour: number;
  peakEndHour: number;
  weekendPrice: number;
  sessionDurationMin: number;
  capacity: number;
  isActive: boolean;
  rulesEn: string;
  rulesBn: string;
  featuresJson: string[];
}

export interface ResourceRecord {
  id: number;
  code: string;
  facilitySlug: string;
  nameEn: string;
  nameBn: string;
  capacity: number;
  isExclusive: boolean;
  isActive: boolean;
  customNormalPrice?: number | null;
  customPeakPrice?: number | null;
  maintenanceNote: string;
}

export interface SlotResourceState {
  resourceCode: string;
  resourceNameEn: string;
  resourceNameBn: string;
  status: 'available' | 'booked' | 'temporary_hold' | 'pending_verification' | 'maintenance';
  bookedCount: number;
  capacity: number;
}

export interface AvailabilitySlot {
  hour: number;
  label: string;
  endLabel: string;
  isPeak: boolean;
  price: number;
  resources: SlotResourceState[];
}

export interface PublicProduct {
  id: number;
  categoryId: number;
  categoryNameEn: string;
  categoryNameBn: string;
  nameEn: string;
  nameBn: string;
  description: string;
  imageUrl: string;
  sellingPrice: number;
  unit: string;
  availabilityStatus: 'available' | 'low_stock' | 'sold_out' | 'temporarily_unavailable';
  isFeatured: boolean;
}

export interface AdminProduct extends PublicProduct {
  purchasePrice: number;
  stockQuantity: number;
  lowStockThreshold: number;
  isHidden: boolean;
}

export interface UserProfile {
  id: number;
  uid: string;
  customerCode: string;
  email: string;
  fullName: string;
  mobile: string;
  avatarUrl: string;
  role: string;
  isVerified: boolean;
  status: string;
  loyaltyPoints: number;
  preferredSport: string;
  playingPosition: string;
  experience: string;
  availableTime: string;
  location: string;
  contactPreference: string;
  createdAt: string;
}

export interface BookingRecord {
  id: number;
  bookingCode: string;
  userId: number | null;
  isGuest: boolean;
  guestName: string;
  guestMobile: string;
  guestVerified: boolean;
  facilitySlug: string;
  resourceCode: string;
  recurringId: number | null;
  businessDate: string;
  startHour: number;
  endHour: number;
  playerCount: number;
  bookingStatus: string;
  paymentStatus: string;
  totalAmount: number;
  discountAmount: number;
  advancePaid: number;
  dueAmount: number;
  couponCode: string;
  holdExpiresAt: string | null;
  notes: string;
  approvedBy: string;
  approvedAt: string | null;
  cancelledAt: string | null;
  cancellationReason: string;
  refundEligible: boolean;
  createdAt: string;
}

export interface PaymentRecord {
  id: number;
  paymentCode: string;
  bookingId: number | null;
  userId: number | null;
  method: string;
  amount: number;
  transactionId: string | null;
  senderNumber: string;
  status: string;
  rejectionReason: string;
  verifiedBy: string;
  verifiedAt: string | null;
  businessDate: string;
  createdAt: string;
}

export interface VoucherRecord {
  id: number;
  voucherCode: string;
  bookingId: number;
  qrPayload: string;
  approvedBy: string;
  issuedAt: string;
}

export interface TournamentRecord {
  id: number;
  tournamentCode: string;
  name: string;
  sportCategory: string;
  startDate: string;
  endDate: string;
  registrationFee: number;
  prizeMoney: number;
  maxTeams: number;
  status: string;
  winnerTeam: string;
  description: string;
}

export interface PlayerRequestRecord {
  id: number;
  userId: number | null;
  creatorName: string;
  sportName: string;
  requiredPlayers: number;
  joinedPlayersJson: { uid: string; name: string; mobile: string }[];
  playDate: string;
  playTime: string;
  playingLevel: string;
  location: string;
  contactInfo: string;
  description: string;
  status: string;
  createdAt: string;
}

export function formatHour(hour: number): string {
  const n = hour % 24;
  const suffix = n >= 12 ? 'PM' : 'AM';
  const h12 = n % 12 === 0 ? 12 : n % 12;
  return `${h12}:00 ${suffix}${hour >= 24 ? ' (+1d)' : ''}`;
}

export function formatBdt(amount: number): string {
  return `৳${Number(amount || 0).toLocaleString('en-BD')}`;
}

/**
 * Formats any YYYY-MM-DD string, ISO timestamp, or Date object as dd/mm/yy.
 */
export function formatDate(value: string | Date | null | undefined): string {
  if (!value) return '—';
  if (typeof value === 'string') {
    const trimmed = value.trim();
    const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
    if (dateOnlyMatch) {
      return `${dateOnlyMatch[3]}/${dateOnlyMatch[2]}/${dateOnlyMatch[1].slice(-2)}`;
    }
    const parsed = new Date(trimmed);
    if (Number.isNaN(parsed.getTime())) return trimmed;
    const dd = String(parsed.getDate()).padStart(2, '0');
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const yy = String(parsed.getFullYear()).slice(-2);
    return `${dd}/${mm}/${yy}`;
  }
  if (Number.isNaN(value.getTime())) return '—';
  const dd = String(value.getDate()).padStart(2, '0');
  const mm = String(value.getMonth() + 1).padStart(2, '0');
  const yy = String(value.getFullYear()).slice(-2);
  return `${dd}/${mm}/${yy}`;
}

/**
 * Formats any ISO timestamp or Date object as dd/mm/yy hh:mm AM/PM.
 */
export function formatDateTime(value: string | Date | null | undefined): string {
  if (!value) return '—';
  const parsed = typeof value === 'string' ? new Date(value) : value;
  if (Number.isNaN(parsed.getTime())) {
    return typeof value === 'string' ? formatDate(value) : '—';
  }
  const dd = String(parsed.getDate()).padStart(2, '0');
  const mm = String(parsed.getMonth() + 1).padStart(2, '0');
  const yy = String(parsed.getFullYear()).slice(-2);
  const time = parsed.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
  });
  return `${dd}/${mm}/${yy} ${time}`;
}

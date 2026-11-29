import React, { useCallback, useEffect, useState } from 'react';
import {
  Award,
  Bell,
  Calendar,
  CreditCard,
  Globe,
  Home,
  LayoutDashboard,
  LogOut,
  Moon,
  Plus,
  Repeat,
  Settings,
  Shield,
  Sun,
  Ticket,
  Trophy,
  User,
  XCircle,
} from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import { t } from '../lib/i18n.ts';
import {
  BookingRecord,
  FacilityRecord,
  PaymentRecord,
  TournamentRecord,
  VoucherRecord,
  formatBdt,
  formatDate,
  formatHour,
} from '../types/nexus.ts';
import { BookingModal } from './BookingModal.tsx';
import { VoucherModal } from './VoucherModal.tsx';

type CustomerTab =
  | 'dashboard'
  | 'bookings'
  | 'recurring'
  | 'payments'
  | 'vouchers'
  | 'notifications'
  | 'profile'
  | 'tournaments'
  | 'loyalty'
  | 'settings';

interface CustomerDashboardData {
  user: {
    id: number;
    customerCode: string;
    email: string;
    fullName: string;
    mobile: string;
    loyaltyPoints: number;
    preferredSport: string;
    playingPosition: string;
    experience: string;
    availableTime: string;
    location: string;
    contactPreference: string;
  };
  bookings: BookingRecord[];
  recurring: {
    id: number;
    recurringCode: string;
    facilitySlug: string;
    resourceCode: string;
    frequency: string;
    startDate: string;
    endDate: string;
    startHour: number;
    totalOccurrences: number;
    totalAmount: number;
    minAdvanceRequired: number;
    status: string;
  }[];
  payments: PaymentRecord[];
  vouchers: VoucherRecord[];
  notifications: {
    id: number;
    title: string;
    message: string;
    type: string;
    isRead: boolean;
    createdAt: string;
  }[];
  loyaltyHistory: { id: number; pointsDelta: number; reason: string; createdAt: string }[];
  myTournaments: { id: number; tournamentId: number; teamName: string; points: number; paymentStatus: string }[];
  tournaments: TournamentRecord[];
  facilities: FacilityRecord[];
}

export function CustomerPanel() {
  const { user, isStaff, setPortal, theme, toggleTheme, lang, toggleLang, signOut, apiFetch, toast, refreshProfile } =
    useApp();

  const [tab, setTab] = useState<CustomerTab>('dashboard');
  const [data, setData] = useState<CustomerDashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showBookingModal, setShowBookingModal] = useState(false);
  const [activeVoucher, setActiveVoucher] = useState<{ booking: BookingRecord; voucher: VoucherRecord } | null>(null);

  // Payment submission for an existing unpaid booking
  const [payingBooking, setPayingBooking] = useState<BookingRecord | null>(null);
  const [payMethod, setPayMethod] = useState<'bkash' | 'nagad' | 'rocket' | 'bank_transfer' | 'cash'>('bkash');
  const [payAmount, setPayAmount] = useState(500);
  const [payTxnId, setPayTxnId] = useState('');
  const [paySender, setPaySender] = useState('');

  // Recurring booking form
  const [recFacility, setRecFacility] = useState('football');
  const [recResource, setRecResource] = useState('shared_turf');
  const [recFreq, setRecFreq] = useState<'daily' | 'weekly' | 'biweekly' | 'monthly' | 'custom'>('weekly');
  const [recStart, setRecStart] = useState(() => new Date(Date.now() + 86400000).toISOString().slice(0, 10));
  const [recEnd, setRecEnd] = useState(() => new Date(Date.now() + 86400000 * 28).toISOString().slice(0, 10));
  const [recHour, setRecHour] = useState(20);
  const [recSubmitting, setRecSubmitting] = useState(false);

  // Profile form
  const [profileForm, setProfileForm] = useState({
    fullName: '',
    mobile: '',
    preferredSport: 'Football',
    playingPosition: 'Midfielder',
    experience: 'Intermediate',
    availableTime: 'Evening (7 PM - 11 PM)',
    location: 'Dhaka',
    contactPreference: 'Mobile / WhatsApp',
  });

  // Claim guest booking via OTP
  const [claimMobile, setClaimMobile] = useState('');
  const [claimOtp, setClaimOtp] = useState('');
  const [claimPreviewOtp, setClaimPreviewOtp] = useState('');

  const loadDashboard = useCallback(async () => {
    try {
      const res = await apiFetch<CustomerDashboardData>('/api/customer/dashboard');
      setData(res);
      setProfileForm({
        fullName: res.user.fullName || '',
        mobile: res.user.mobile || '',
        preferredSport: res.user.preferredSport || 'Football',
        playingPosition: res.user.playingPosition || 'All-Rounder',
        experience: res.user.experience || 'Intermediate',
        availableTime: res.user.availableTime || 'Evening (7 PM - 11 PM)',
        location: res.user.location || 'Dhaka',
        contactPreference: res.user.contactPreference || 'Mobile / WhatsApp',
      });
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleFacilityForRec = (slug: string) => {
    setRecFacility(slug);
    if (slug === 'football' || slug === 'cricket') setRecResource('shared_turf');
    else if (slug === 'mini_bar') setRecResource('minibar_01');
    else if (slug === 'swimming_pool') setRecResource('swimming_pool');
    else if (slug === 'badminton') setRecResource('badminton_01');
    else if (slug === 'eight_ball_pool') setRecResource('pool_board_01');
  };

  const handleCreateRecurring = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      setRecSubmitting(true);
      const res = await apiFetch<{ recurring: { recurringCode: string; totalOccurrences: number; minAdvanceRequired: number } }>(
        '/api/bookings/recurring',
        {
          method: 'POST',
          body: JSON.stringify({
            facilitySlug: recFacility,
            resourceCode: recResource,
            frequency: recFreq,
            startDate: recStart,
            endDate: recEnd,
            startHour: Number(recHour),
            durationHours: 1,
          }),
        }
      );
      toast(
        `Recurring schedule ${res.recurring.recurringCode} created (${res.recurring.totalOccurrences} slots · Min advance ${formatBdt(res.recurring.minAdvanceRequired)})`,
        'success'
      );
      loadDashboard();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Unable to create recurring schedule', 'error');
    } finally {
      setRecSubmitting(false);
    }
  };

  const handleCancelBooking = async (b: BookingRecord) => {
    try {
      const res = await apiFetch<{ refundEligible: boolean; hoursUntilStart: number }>(`/api/bookings/${b.id}/cancel`, {
        method: 'POST',
        body: JSON.stringify({ reason: 'Customer requested cancellation from dashboard' }),
      });
      toast(
        res.refundEligible
          ? `Booking cancelled (${res.hoursUntilStart}h prior). Refund request queued for Admin verification.`
          : `Booking cancelled (${res.hoursUntilStart}h prior). Under 72h policy, no refund applies.`,
        'info'
      );
      loadDashboard();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Cancellation failed', 'error');
    }
  };

  const handleSubmitPendingPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingBooking) return;
    try {
      await apiFetch(`/api/bookings/${payingBooking.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({
          method: payMethod,
          amount: Number(payAmount),
          transactionId: payMethod === 'cash' ? undefined : payTxnId.trim(),
          senderNumber: paySender.trim(),
        }),
      });
      toast('Payment submitted and slot locked pending verification!', 'success');
      setPayingBooking(null);
      setPayTxnId('');
      loadDashboard();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Payment submission failed', 'error');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/customer/profile', {
        method: 'PUT',
        body: JSON.stringify(profileForm),
      });
      await refreshProfile();
      toast('Player profile saved', 'success');
      loadDashboard();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to save profile', 'error');
    }
  };

  const handleRedeemPoints = async () => {
    try {
      const res = await apiFetch<{ coupon: { code: string; value: number } }>('/api/customer/loyalty/redeem', {
        method: 'POST',
        body: JSON.stringify({ points: 100 }),
      });
      toast(`Redeemed! Use coupon ${res.coupon.code} for ${formatBdt(res.coupon.value)} off.`, 'success');
      loadDashboard();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Cannot redeem points', 'error');
    }
  };

  const handleRequestClaimOtp = async () => {
    try {
      const res = await apiFetch<{ previewOtp?: string }>('/api/guest/otp/request', {
        method: 'POST',
        body: JSON.stringify({ mobile: claimMobile, captchaExpected: 5, captchaAnswer: 5 }),
      });
      setClaimPreviewOtp(res.previewOtp || '');
      toast('OTP sent for guest booking verification', 'success');
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'OTP failed', 'error');
    }
  };

  const handleClaimGuest = async () => {
    try {
      const res = await apiFetch<{ claimedCount: number }>('/api/customer/claim-guest-bookings', {
        method: 'POST',
        body: JSON.stringify({ mobile: claimMobile, otpCode: claimOtp }),
      });
      toast(`Linked ${res.claimedCount} previous guest booking(s) to your account.`, 'success');
      loadDashboard();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Could not claim guest bookings', 'error');
    }
  };

  const navItems: { id: CustomerTab; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dashboard', label: t(lang, 'custDashboard'), icon: LayoutDashboard },
    { id: 'bookings', label: t(lang, 'custBookings'), icon: Calendar },
    { id: 'recurring', label: t(lang, 'custRecurring'), icon: Repeat },
    { id: 'payments', label: t(lang, 'custPayments'), icon: CreditCard },
    { id: 'vouchers', label: t(lang, 'custVouchers'), icon: Ticket },
    { id: 'notifications', label: t(lang, 'custNotifications'), icon: Bell },
    { id: 'profile', label: t(lang, 'custProfile'), icon: User },
    { id: 'tournaments', label: t(lang, 'custTournaments'), icon: Trophy },
    { id: 'loyalty', label: t(lang, 'custLoyalty'), icon: Award },
    { id: 'settings', label: 'Settings', icon: Settings },
  ];

  const bookings = data?.bookings || [];
  const activeBookings = bookings.filter((b) => b.bookingStatus === 'approved');
  const pendingPayments = bookings.filter((b) =>
    ['temporary_hold', 'pending_payment', 'pending_verification'].includes(b.bookingStatus)
  );
  const unreadNotifs = (data?.notifications || []).filter((n) => !n.isRead).length;

  return (
    <div className="min-h-screen bg-[#F8FAF9] dark:bg-[#080C0B] text-zinc-900 dark:text-zinc-100 flex flex-col lg:flex-row">
      {/* Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0D1311] flex flex-col">
        <div className="px-5 h-16 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800">
          <button onClick={() => setPortal('public')} className="text-lg font-bold font-display tracking-tight">
            NEXUS 7
          </button>
          <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400">Customer</span>
        </div>

        <div className="p-3 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible flex-1">
          <button
            onClick={() => setShowBookingModal(true)}
            className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 mb-0 lg:mb-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {t(lang, 'bookNow')}
          </button>

          {navItems.map((item) => {
            const Icon = item.icon;
            const active = tab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center justify-between gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                }`}
              >
                <span className="inline-flex items-center gap-2.5">
                  <Icon className="w-4 h-4" />
                  {item.label}
                </span>
                {item.id === 'notifications' && unreadNotifs > 0 && (
                  <span className="font-mono text-[11px] font-bold text-emerald-500">{unreadNotifs}</span>
                )}
              </button>
            );
          })}
        </div>

        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 hidden lg:flex flex-col gap-1.5">
          <button
            onClick={() => setPortal('public')}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900"
          >
            <Home className="w-4 h-4" />
            {t(lang, 'publicSite')}
          </button>
          {isStaff && (
            <button
              onClick={() => setPortal('admin')}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs text-emerald-600 dark:text-emerald-400 hover:bg-emerald-500/10 rounded-lg"
            >
              <Shield className="w-4 h-4" />
              {t(lang, 'adminPanel')}
            </button>
          )}
          <button
            onClick={signOut}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded-lg"
          >
            <LogOut className="w-4 h-4" />
            {t(lang, 'signOut')}
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-[#0D1311]/80 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="min-w-0">
            <div className="text-sm font-semibold truncate">
              Welcome, {data?.user.fullName || user?.fullName}
            </div>
            <div className="text-xs font-mono text-zinc-500 truncate">
              {data?.user.customerCode || user?.customerCode}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              onClick={toggleLang}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800"
            >
              <Globe className="w-3.5 h-3.5" />
              {lang === 'en' ? 'বাংলা' : 'EN'}
            </button>
            <button
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
          </div>
        </header>

        <main className="p-6 max-w-6xl w-full mx-auto space-y-6">
          {loading ? (
            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              {[1, 2, 3, 4].map((i) => (
                <div key={i} className="h-24 rounded-xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse" />
              ))}
            </div>
          ) : (
            <>
              {tab === 'dashboard' && (
                <div className="space-y-6">
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                      <div className="text-xs text-zinc-500">Approved Bookings</div>
                      <div className="text-2xl font-bold font-mono tabular-nums mt-1">{activeBookings.length}</div>
                    </div>
                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                      <div className="text-xs text-zinc-500">Pending Payment / Hold</div>
                      <div className="text-2xl font-bold font-mono tabular-nums text-amber-500 mt-1">
                        {pendingPayments.length}
                      </div>
                    </div>
                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                      <div className="text-xs text-zinc-500">Approved Vouchers</div>
                      <div className="text-2xl font-bold font-mono tabular-nums text-emerald-500 mt-1">
                        {data?.vouchers.length || 0}
                      </div>
                    </div>
                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                      <div className="text-xs text-zinc-500">Loyalty Points</div>
                      <div className="text-2xl font-bold font-mono tabular-nums mt-1">
                        {data?.user.loyaltyPoints || 0}
                      </div>
                    </div>
                  </div>

                  {/* Recent Bookings */}
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-hidden">
                    <div className="px-5 py-4 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
                      <h3 className="text-sm font-semibold">Recent & Upcoming Bookings</h3>
                      <button
                        onClick={() => setShowBookingModal(true)}
                        className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        Quick Book Slot
                      </button>
                    </div>
                    {bookings.length === 0 ? (
                      <div className="p-10 text-center space-y-3">
                        <p className="text-sm text-zinc-500">No facility bookings yet.</p>
                        <button
                          onClick={() => setShowBookingModal(true)}
                          className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white"
                        >
                          Reserve Your First Slot
                        </button>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-zinc-50 dark:bg-zinc-900/80 text-zinc-500">
                            <tr>
                              <th className="text-left px-4 py-2.5">Booking ID</th>
                              <th className="text-left px-4 py-2.5">Facility</th>
                              <th className="text-left px-4 py-2.5">Date & Slot</th>
                              <th className="text-right px-4 py-2.5">Total / Due</th>
                              <th className="text-left px-4 py-2.5">Status</th>
                              <th className="text-right px-4 py-2.5">Action</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                            {bookings.slice(0, 6).map((b) => {
                              const voucher = data?.vouchers.find((v) => v.bookingId === b.id);
                              return (
                                <tr key={b.id}>
                                  <td className="px-4 py-3 font-mono font-medium">{b.bookingCode}</td>
                                  <td className="px-4 py-3 capitalize">
                                    {b.facilitySlug.replace('_', ' ')} · {b.resourceCode.replace('_', ' ')}
                                  </td>
                                  <td className="px-4 py-3 font-mono">
                                    {formatDate(b.businessDate)} · {formatHour(b.startHour)}
                                  </td>
                                  <td className="px-4 py-3 text-right font-mono">
                                    {formatBdt(b.totalAmount)} / <span className="text-zinc-500">{formatBdt(b.dueAmount)}</span>
                                  </td>
                                  <td className="px-4 py-3 capitalize">
                                    {b.bookingStatus.replace('_', ' ')} · {b.paymentStatus}
                                  </td>
                                  <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                                    {voucher && (
                                      <button
                                        onClick={() => setActiveVoucher({ booking: b, voucher })}
                                        className="text-emerald-600 dark:text-emerald-400 font-medium hover:underline"
                                      >
                                        Voucher
                                      </button>
                                    )}
                                    {(b.bookingStatus === 'temporary_hold' || b.bookingStatus === 'pending_payment') && (
                                      <button
                                        onClick={() => {
                                          setPayingBooking(b);
                                          setPayAmount(Math.max(100, Math.round(b.dueAmount * 0.5)));
                                        }}
                                        className="text-amber-600 dark:text-amber-400 font-medium hover:underline"
                                      >
                                        Pay Now
                                      </button>
                                    )}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                </div>
              )}

              {tab === 'bookings' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl font-bold font-display">{t(lang, 'custBookings')}</h2>
                    <button
                      onClick={() => setShowBookingModal(true)}
                      className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white"
                    >
                      New Booking
                    </button>
                  </div>
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Booking ID</th>
                          <th className="text-left px-4 py-3">Facility / Resource</th>
                          <th className="text-left px-4 py-3">Date & Time</th>
                          <th className="text-right px-4 py-3">Total / Paid / Due</th>
                          <th className="text-left px-4 py-3">Booking / Payment</th>
                          <th className="text-right px-4 py-3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {bookings.map((b) => {
                          const voucher = data?.vouchers.find((v) => v.bookingId === b.id);
                          return (
                            <tr key={b.id}>
                              <td className="px-4 py-3 font-mono font-semibold">{b.bookingCode}</td>
                              <td className="px-4 py-3 capitalize">
                                {b.facilitySlug.replace('_', ' ')} · {b.resourceCode.replace('_', ' ')}
                              </td>
                              <td className="px-4 py-3 font-mono">
                                {formatDate(b.businessDate)} ({formatHour(b.startHour)} – {formatHour(b.endHour)})
                              </td>
                              <td className="px-4 py-3 text-right font-mono">
                                {formatBdt(b.totalAmount)} / {formatBdt(b.advancePaid)} / {formatBdt(b.dueAmount)}
                              </td>
                              <td className="px-4 py-3 capitalize">
                                {b.bookingStatus.replace('_', ' ')} · {b.paymentStatus}
                              </td>
                              <td className="px-4 py-3 text-right space-x-3 whitespace-nowrap">
                                {voucher && (
                                  <button
                                    onClick={() => setActiveVoucher({ booking: b, voucher })}
                                    className="text-emerald-600 dark:text-emerald-400 font-medium hover:underline"
                                  >
                                    QR Voucher
                                  </button>
                                )}
                                {(b.bookingStatus === 'temporary_hold' || b.bookingStatus === 'pending_payment') && (
                                  <button
                                    onClick={() => {
                                      setPayingBooking(b);
                                      setPayAmount(Math.max(100, Math.round(b.dueAmount * 0.5)));
                                    }}
                                    className="text-amber-600 dark:text-amber-400 font-medium hover:underline"
                                  >
                                    Submit Payment
                                  </button>
                                )}
                                {!['cancelled', 'completed', 'rejected'].includes(b.bookingStatus) && (
                                  <button
                                    onClick={() => handleCancelBooking(b)}
                                    className="text-red-600 dark:text-red-400 font-medium hover:underline inline-flex items-center gap-1"
                                  >
                                    <XCircle className="w-3.5 h-3.5" />
                                    Cancel
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'recurring' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-bold font-display">{t(lang, 'custRecurring')}</h2>
                    <p className="text-xs text-zinc-500 mt-1">
                      Book recurring Daily, Weekly, Every 15 Days, Monthly, or Custom slots. Minimum advance equals at least 3 slots. Each occurrence is stored separately for accurate 72-hour refund and conflict management.
                    </p>
                  </div>

                  <form
                    onSubmit={handleCreateRecurring}
                    className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] grid grid-cols-1 sm:grid-cols-3 gap-4"
                  >
                    <div>
                      <label className="block text-xs text-zinc-500 mb-1">Facility</label>
                      <select
                        value={recFacility}
                        onChange={(e) => handleFacilityForRec(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                      >
                        {(data?.facilities || []).map((f) => (
                          <option key={f.slug} value={f.slug}>
                            {f.nameEn}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-500 mb-1">Schedule Frequency</label>
                      <select
                        value={recFreq}
                        onChange={(e) => setRecFreq(e.target.value as typeof recFreq)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                      >
                        <option value="daily">Daily</option>
                        <option value="weekly">Weekly</option>
                        <option value="biweekly">Every 15 Days</option>
                        <option value="monthly">Monthly</option>
                        <option value="custom">Custom Schedule</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-500 mb-1">Start Time Slot</label>
                      <select
                        value={recHour}
                        onChange={(e) => setRecHour(Number(e.target.value))}
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                      >
                        {Array.from({ length: 21 }, (_, i) => i + 6).map((h) => (
                          <option key={h} value={h}>
                            {formatHour(h)}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-500 mb-1">Start Date</label>
                      <input
                        type="date"
                        value={recStart}
                        onChange={(e) => setRecStart(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                      />
                    </div>
                    <div>
                      <label className="block text-xs text-zinc-500 mb-1">End Date</label>
                      <input
                        type="date"
                        value={recEnd}
                        onChange={(e) => setRecEnd(e.target.value)}
                        className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                      />
                    </div>
                    <div className="flex items-end">
                      <button
                        type="submit"
                        disabled={recSubmitting}
                        className="w-full py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                      >
                        {recSubmitting ? 'Checking Conflicts...' : 'Create Recurring Schedule'}
                      </button>
                    </div>
                  </form>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Schedule Code</th>
                          <th className="text-left px-4 py-3">Facility & Frequency</th>
                          <th className="text-left px-4 py-3">Date Range</th>
                          <th className="text-right px-4 py-3">Slots</th>
                          <th className="text-right px-4 py-3">Total / Min Advance (3 slots)</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {(data?.recurring || []).map((r) => (
                          <tr key={r.id}>
                            <td className="px-4 py-3 font-mono font-semibold">{r.recurringCode}</td>
                            <td className="px-4 py-3 capitalize">
                              {r.facilitySlug.replace('_', ' ')} · {r.frequency} ({formatHour(r.startHour)})
                            </td>
                            <td className="px-4 py-3 font-mono">
                              {formatDate(r.startDate)} → {formatDate(r.endDate)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono">{r.totalOccurrences}</td>
                            <td className="px-4 py-3 text-right font-mono">
                              {formatBdt(r.totalAmount)} /{' '}
                              <span className="text-emerald-600 dark:text-emerald-400">
                                {formatBdt(r.minAdvanceRequired)}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'payments' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'custPayments')}</h2>
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Payment ID</th>
                          <th className="text-left px-4 py-3">Method & TxID</th>
                          <th className="text-right px-4 py-3">Amount</th>
                          <th className="text-left px-4 py-3">Status</th>
                          <th className="text-left px-4 py-3">Notes / Reason</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {(data?.payments || []).map((p) => (
                          <tr key={p.id}>
                            <td className="px-4 py-3 font-mono font-semibold">{p.paymentCode}</td>
                            <td className="px-4 py-3 font-mono uppercase">
                              {p.method} · {p.transactionId || 'N/A'}
                            </td>
                            <td className="px-4 py-3 text-right font-mono font-semibold">{formatBdt(p.amount)}</td>
                            <td className="px-4 py-3 capitalize font-medium">{p.status}</td>
                            <td className="px-4 py-3 text-zinc-500 font-mono">
                              {p.rejectionReason || formatDate(p.businessDate)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {tab === 'vouchers' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'custVouchers')}</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(data?.vouchers || []).length === 0 ? (
                      <p className="text-sm text-zinc-500">
                        Vouchers appear here automatically once Admin verifies your payment and approves your booking.
                      </p>
                    ) : (
                      (data?.vouchers || []).map((v) => {
                        const b = bookings.find((bk) => bk.id === v.bookingId);
                        if (!b) return null;
                        return (
                          <div
                            key={v.id}
                            className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex items-center justify-between gap-4"
                          >
                            <div className="space-y-1">
                              <div className="font-mono text-sm font-bold text-emerald-600 dark:text-emerald-400">
                                {v.voucherCode}
                              </div>
                              <div className="text-xs font-medium capitalize">
                                {b.facilitySlug.replace('_', ' ')} · <span className="font-mono">{formatDate(b.businessDate)}</span> ({formatHour(b.startHour)})
                              </div>
                              <div className="text-xs font-mono text-zinc-500">
                                Booking {b.bookingCode} · Due {formatBdt(b.dueAmount)}
                              </div>
                            </div>
                            <button
                              onClick={() => setActiveVoucher({ booking: b, voucher: v })}
                              className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white whitespace-nowrap"
                            >
                              Open QR Voucher
                            </button>
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              )}

              {tab === 'notifications' && (
                <div className="space-y-4">
                  <div className="flex items-center justify-between">
                    <h2 className="text-xl font-bold font-display">{t(lang, 'custNotifications')}</h2>
                    <button
                      onClick={async () => {
                        await apiFetch('/api/customer/notifications/read', { method: 'POST' });
                        loadDashboard();
                      }}
                      className="text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
                    >
                      Mark all read
                    </button>
                  </div>
                  <div className="space-y-2.5">
                    {(data?.notifications || []).map((n) => (
                      <div
                        key={n.id}
                        className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex items-start justify-between gap-4"
                      >
                        <div>
                          <div className="text-sm font-semibold">{n.title}</div>
                          <p className="text-xs text-zinc-600 dark:text-zinc-400 mt-0.5">{n.message}</p>
                        </div>
                        <span className="text-[11px] font-mono tabular-nums text-zinc-500 shrink-0">
                          {formatDate(n.createdAt)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'profile' && (
                <form
                  onSubmit={handleSaveProfile}
                  className="max-w-2xl p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4"
                >
                  <h2 className="text-xl font-bold font-display">{t(lang, 'custProfile')}</h2>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    {(
                      [
                        ['fullName', 'Full Name'],
                        ['mobile', 'Mobile Number'],
                        ['preferredSport', 'Preferred Sport'],
                        ['playingPosition', 'Playing Position'],
                        ['experience', 'Experience Level'],
                        ['availableTime', 'Available Time'],
                        ['location', 'Location'],
                        ['contactPreference', 'Contact Preference'],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key}>
                        <label className="block text-xs text-zinc-500 mb-1">{label}</label>
                        <input
                          value={profileForm[key]}
                          onChange={(e) => setProfileForm((p) => ({ ...p, [key]: e.target.value }))}
                          className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                      </div>
                    ))}
                  </div>
                  <button
                    type="submit"
                    className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    Save Player Profile
                  </button>
                </form>
              )}

              {tab === 'tournaments' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'custTournaments')}</h2>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {(data?.tournaments || []).map((tur) => (
                      <div
                        key={tur.id}
                        className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-2"
                      >
                        <div className="flex justify-between text-xs text-zinc-500 font-mono">
                          <span>{tur.sportCategory}</span>
                          <span className="capitalize text-emerald-500">{tur.status.replace('_', ' ')}</span>
                        </div>
                        <h3 className="font-bold font-display">{tur.name}</h3>
                        <div className="text-xs font-mono text-zinc-500">
                          Prize: {formatBdt(tur.prizeMoney)} · Entry: {formatBdt(tur.registrationFee)} · {formatDate(tur.startDate)}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {tab === 'loyalty' && (
                <div className="space-y-6">
                  <div className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="text-xs text-zinc-500">Current Loyalty Balance</div>
                      <div className="text-3xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        {data?.user.loyaltyPoints || 0} pts
                      </div>
                      <p className="text-xs text-zinc-500 mt-1">
                        Earn 5 points per ৳100 on approved bookings. Redeem 100 points for an instant ৳50 booking coupon.
                      </p>
                    </div>
                    <button
                      onClick={handleRedeemPoints}
                      disabled={(data?.user.loyaltyPoints || 0) < 100}
                      className="px-5 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white"
                    >
                      Redeem 100 pts → ৳50 Coupon
                    </button>
                  </div>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] divide-y divide-zinc-200 dark:divide-zinc-800">
                    {(data?.loyaltyHistory || []).length === 0 ? (
                      <div className="p-6 text-xs text-zinc-500">No loyalty transactions yet.</div>
                    ) : (
                      (data?.loyaltyHistory || []).map((lt) => (
                        <div key={lt.id} className="px-5 py-3 flex items-center justify-between gap-4 text-xs">
                          <div>
                            <div>{lt.reason}</div>
                            <div className="text-[11px] font-mono text-zinc-500 mt-0.5">{formatDate(lt.createdAt)}</div>
                          </div>
                          <span
                            className={`font-mono font-bold shrink-0 ${
                              lt.pointsDelta >= 0 ? 'text-emerald-500' : 'text-amber-500'
                            }`}
                          >
                            {lt.pointsDelta >= 0 ? `+${lt.pointsDelta}` : lt.pointsDelta} pts
                          </span>
                        </div>
                      ))
                    )}
                  </div>
                </div>
              )}

              {tab === 'settings' && (
                <div className="max-w-xl p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-5">
                  <h2 className="text-xl font-bold font-display">Account & Guest Booking Claim</h2>
                  <p className="text-xs text-zinc-500">
                    Booked earlier as a Guest? Verify that mobile number via OTP to link your previous Guest Bookings directly to your NEXUS 7 Customer Account.
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <input
                      value={claimMobile}
                      onChange={(e) => setClaimMobile(e.target.value)}
                      placeholder="Guest Mobile Number"
                      className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <button
                      onClick={handleRequestClaimOtp}
                      className="px-4 py-2 text-xs font-medium rounded-lg border border-emerald-600/50 text-emerald-600 dark:text-emerald-400"
                    >
                      Send Verification OTP
                    </button>
                  </div>
                  {claimPreviewOtp && (
                    <div className="text-xs font-mono text-emerald-500">Preview OTP: {claimPreviewOtp}</div>
                  )}
                  <div className="flex gap-3">
                    <input
                      value={claimOtp}
                      onChange={(e) => setClaimOtp(e.target.value)}
                      placeholder="Enter 6-digit OTP"
                      maxLength={6}
                      className="flex-1 px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <button
                      onClick={handleClaimGuest}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white"
                    >
                      Claim Guest Bookings
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Inline Payment Modal for Pending Bookings */}
      {payingBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSubmitPendingPayment}
            className="w-full max-w-md bg-white dark:bg-[#101614] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-lg font-bold font-display">Submit Payment · {payingBooking.bookingCode}</h3>
            <div className="text-xs font-mono text-zinc-500">
              Due Amount: {formatBdt(payingBooking.dueAmount)}
            </div>
            <select
              value={payMethod}
              onChange={(e) => setPayMethod(e.target.value as typeof payMethod)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
            >
              <option value="bkash">bKash</option>
              <option value="nagad">Nagad</option>
              <option value="rocket">Rocket</option>
              <option value="bank_transfer">Bank Transfer</option>
              <option value="cash">Cash</option>
            </select>
            <input
              type="number"
              required
              min={100}
              max={payingBooking.dueAmount}
              value={payAmount}
              onChange={(e) => setPayAmount(Number(e.target.value))}
              placeholder="Amount (BDT)"
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
            />
            {payMethod !== 'cash' && (
              <input
                required
                value={payTxnId}
                onChange={(e) => setPayTxnId(e.target.value)}
                placeholder="Transaction ID"
                className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
              />
            )}
            <input
              value={paySender}
              onChange={(e) => setPaySender(e.target.value)}
              placeholder="Sender Mobile / Account"
              className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
            />
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setPayingBooking(null)}
                className="px-4 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700"
              >
                Cancel
              </button>
              <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white">
                Submit for Verification
              </button>
            </div>
          </form>
        </div>
      )}

      {showBookingModal && (
        <BookingModal
          facilities={data?.facilities || []}
          paymentAccounts={{
            bkash: '01700-777007 (Merchant)',
            nagad: '01800-777007 (Merchant)',
            rocket: '01900-777007 (Personal)',
            bank_transfer: 'NEXUS 7 Sports Ltd · Eastern Bank · A/C 1041070098211',
          }}
          onClose={() => setShowBookingModal(false)}
          onSuccess={loadDashboard}
        />
      )}

      {activeVoucher && (
        <VoucherModal
          booking={activeVoucher.booking}
          voucher={activeVoucher.voucher}
          customerCode={data?.user.customerCode}
          onClose={() => setActiveVoucher(null)}
        />
      )}
    </div>
  );
}

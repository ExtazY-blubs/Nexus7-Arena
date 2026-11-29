import React, { useEffect, useMemo, useState } from 'react';
import {
  Clock,
  CreditCard,
  ShieldCheck,
  X,
  CheckCircle2,
  AlertCircle,
  Search,
  UserCheck,
} from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import {
  AvailabilitySlot,
  BookingRecord,
  FacilityRecord,
  PaymentRecord,
  VoucherRecord,
  formatBdt,
  formatDate,
  formatHour,
} from '../types/nexus.ts';
import { VoucherModal } from './VoucherModal.tsx';

interface BookingModalProps {
  facilities: FacilityRecord[];
  paymentAccounts: Record<string, string>;
  initialFacility?: string;
  initialResource?: string;
  initialDate?: string;
  initialHour?: number;
  initialTab?: 'book' | 'track';
  onClose: () => void;
  onSuccess?: () => void;
}

export function BookingModal({
  facilities,
  paymentAccounts,
  initialFacility,
  initialResource,
  initialDate,
  initialHour,
  initialTab = 'book',
  onClose,
  onSuccess,
}: BookingModalProps) {
  const { user, signInWithGoogle, apiFetch, toast } = useApp();
  const [tab, setTab] = useState<'book' | 'track'>(initialTab);
  const [step, setStep] = useState<'select' | 'pay' | 'done'>('select');

  const todayIso = useMemo(() => {
    const now = new Date();
    if (now.getHours() < 6) now.setDate(now.getDate() - 1);
    return now.toISOString().slice(0, 10);
  }, []);

  const [facilitySlug, setFacilitySlug] = useState(initialFacility || facilities[0]?.slug || 'football');
  const [businessDate, setBusinessDate] = useState(initialDate || todayIso);
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const [selectedResource, setSelectedResource] = useState(initialResource || '');
  const [selectedHour, setSelectedHour] = useState<number>(initialHour ?? 19);
  const [durationHours, setDurationHours] = useState<number>(1);
  const [playerCount, setPlayerCount] = useState<number>(1);
  const [couponCode, setCouponCode] = useState('');
  const [notes, setNotes] = useState('');

  // Guest Mode & OTP state
  const [guestMode, setGuestMode] = useState(!user);
  const [guestName, setGuestName] = useState('');
  const [guestMobile, setGuestMobile] = useState('');
  const [otpRequested, setOtpRequested] = useState(false);
  const [otpVerified, setOtpVerified] = useState(false);
  const [otpCode, setOtpCode] = useState('');
  const [previewOtp, setPreviewOtp] = useState('');
  const [captchaA] = useState(() => Math.floor(2 + Math.random() * 7));
  const [captchaB] = useState(() => Math.floor(2 + Math.random() * 7));
  const [captchaAnswer, setCaptchaAnswer] = useState('');

  // Active Hold Booking & Payment Submission
  const [heldBooking, setHeldBooking] = useState<BookingRecord | null>(null);
  const [remainingSeconds, setRemainingSeconds] = useState<number>(900);
  const [payMethod, setPayMethod] = useState<'bkash' | 'nagad' | 'rocket' | 'bank_transfer' | 'cash'>('bkash');
  const [payAmount, setPayAmount] = useState<number>(500);
  const [transactionId, setTransactionId] = useState('');
  const [senderNumber, setSenderNumber] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');

  // Guest Track state
  const [trackBookingCode, setTrackBookingCode] = useState('');
  const [trackMobile, setTrackMobile] = useState('');
  const [trackOtp, setTrackOtp] = useState('');
  const [trackPreviewOtp, setTrackPreviewOtp] = useState('');
  const [trackCaptchaAnswer, setTrackCaptchaAnswer] = useState('');
  const [trackedResult, setTrackedResult] = useState<{
    booking: BookingRecord;
    voucher: VoucherRecord | null;
    payments: PaymentRecord[];
  } | null>(null);
  const [showVoucher, setShowVoucher] = useState(false);

  const selectedFacility = facilities.find((f) => f.slug === facilitySlug) || facilities[0];

  useEffect(() => {
    if (user) setGuestMode(false);
  }, [user]);

  useEffect(() => {
    let active = true;
    setLoadingSlots(true);
    apiFetch<{ slots: AvailabilitySlot[]; resources: { code: string }[] }>(
      `/api/public/availability?facility=${encodeURIComponent(facilitySlug)}&date=${encodeURIComponent(businessDate)}`
    )
      .then((data) => {
        if (!active) return;
        setSlots(data.slots);
        if (data.resources.length > 0) {
          const valid = data.resources.some((r) => r.code === selectedResource);
          if (!valid) setSelectedResource(data.resources[0].code);
        }
      })
      .catch(() => {
        if (active) setSlots([]);
      })
      .finally(() => {
        if (active) setLoadingSlots(false);
      });
    return () => {
      active = false;
    };
  }, [facilitySlug, businessDate, apiFetch]);

  // Countdown timer for 15-minute temporary hold
  useEffect(() => {
    if (step !== 'pay' || !heldBooking?.holdExpiresAt) return;
    const tick = () => {
      const diff = Math.max(
        0,
        Math.floor((new Date(heldBooking.holdExpiresAt!).getTime() - Date.now()) / 1000)
      );
      setRemainingSeconds(diff);
    };
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [step, heldBooking]);

  const currentSlot = slots.find((s) => s.hour === selectedHour);
  const estimatedPrice = useMemo(() => {
    if (!selectedFacility) return 0;
    let sum = 0;
    for (let h = selectedHour; h < selectedHour + durationHours; h++) {
      const inPeak = h >= selectedFacility.peakStartHour && h < selectedFacility.peakEndHour;
      sum += inPeak ? selectedFacility.peakPrice : selectedFacility.normalPrice;
    }
    return selectedFacility.isExclusive ? sum : sum * Math.max(1, playerCount);
  }, [selectedFacility, selectedHour, durationHours, playerCount]);

  const handleRequestOtp = async (forTrack = false) => {
    setErrorMsg('');
    const targetMobile = forTrack ? trackMobile : guestMobile;
    const answerNum = Number(forTrack ? trackCaptchaAnswer : captchaAnswer);
    if (!targetMobile || targetMobile.trim().length < 8) {
      setErrorMsg('Enter a valid mobile number (at least 8 digits).');
      return;
    }
    try {
      setSubmitting(true);
      const data = await apiFetch<{ previewOtp?: string }>('/api/guest/otp/request', {
        method: 'POST',
        body: JSON.stringify({
          mobile: targetMobile,
          captchaExpected: captchaA + captchaB,
          captchaAnswer: answerNum,
        }),
      });
      if (forTrack) {
        setTrackPreviewOtp(data.previewOtp || '');
      } else {
        setOtpRequested(true);
        setPreviewOtp(data.previewOtp || '');
      }
      toast('6-digit OTP issued (valid for 10 minutes)', 'success');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to request OTP');
    } finally {
      setSubmitting(false);
    }
  };

  const handleVerifyOtp = async () => {
    setErrorMsg('');
    try {
      setSubmitting(true);
      await apiFetch('/api/guest/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ mobile: guestMobile, code: otpCode }),
      });
      setOtpVerified(true);
      toast('Mobile number verified via OTP', 'success');
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Invalid OTP');
    } finally {
      setSubmitting(false);
    }
  };

  const handleCreateHold = async () => {
    setErrorMsg('');
    if (!selectedResource) {
      setErrorMsg('Please choose a resource.');
      return;
    }
    if (guestMode && !user) {
      if (!guestName.trim() || guestMobile.trim().length < 8) {
        setErrorMsg('Please enter your full name and mobile number.');
        return;
      }
      if (!otpVerified && facilitySlug !== 'swimming_pool') {
        setErrorMsg('Please verify your mobile number with OTP before holding a guest slot.');
        return;
      }
    }

    try {
      setSubmitting(true);
      const data = await apiFetch<{ booking: BookingRecord }>('/api/bookings/hold', {
        method: 'POST',
        body: JSON.stringify({
          facilitySlug,
          resourceCode: selectedResource,
          businessDate,
          startHour: selectedHour,
          durationHours,
          playerCount: selectedFacility?.isExclusive ? 1 : playerCount,
          couponCode: couponCode.trim() || undefined,
          notes: notes.trim() || undefined,
          isGuest: guestMode && !user,
          guestName: guestMode && !user ? guestName.trim() : undefined,
          guestMobile: guestMode && !user ? guestMobile.trim() : undefined,
        }),
      });
      setHeldBooking(data.booking);
      setPayAmount(Math.min(data.booking.totalAmount, Math.max(500, Math.round(data.booking.totalAmount * 0.5))));
      setStep('pay');
      toast(`Slot held for 15 minutes (${data.booking.bookingCode})`, 'success');
      onSuccess?.();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reserve slot');
    } finally {
      setSubmitting(false);
    }
  };

  const handleSubmitPayment = async () => {
    if (!heldBooking) return;
    setErrorMsg('');
    if (payMethod !== 'cash' && transactionId.trim().length < 4) {
      setErrorMsg('Please provide the Transaction ID from your payment receipt.');
      return;
    }
    try {
      setSubmitting(true);
      const data = await apiFetch<{ booking: BookingRecord }>(`/api/bookings/${heldBooking.id}/payment`, {
        method: 'POST',
        body: JSON.stringify({
          method: payMethod,
          amount: Number(payAmount),
          transactionId: payMethod === 'cash' ? undefined : transactionId.trim(),
          senderNumber: senderNumber.trim() || guestMobile.trim(),
          guestMobile: heldBooking.isGuest ? heldBooking.guestMobile : undefined,
        }),
      });
      setHeldBooking(data.booking);
      setStep('done');
      toast('Payment submitted! Slot locked pending Admin verification.', 'success');
      onSuccess?.();
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Payment submission failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleTrackGuest = async () => {
    setErrorMsg('');
    try {
      setSubmitting(true);
      const data = await apiFetch<{
        booking: BookingRecord;
        voucher: VoucherRecord | null;
        payments: PaymentRecord[];
      }>('/api/guest/track', {
        method: 'POST',
        body: JSON.stringify({
          bookingCode: trackBookingCode.trim(),
          mobile: trackMobile.trim(),
          otpCode: trackOtp.trim(),
        }),
      });
      setTrackedResult(data);
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to locate booking');
    } finally {
      setSubmitting(false);
    }
  };

  const mins = String(Math.floor(remainingSeconds / 60)).padStart(2, '0');
  const secs = String(remainingSeconds % 60).padStart(2, '0');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-2xl bg-white dark:bg-[#101614] text-zinc-900 dark:text-zinc-100 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden my-auto">
        {/* Top Modal Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <div className="flex items-center gap-4">
            <h2 className="text-lg font-semibold font-display">
              {tab === 'book' ? 'Reserve Facility Slot' : 'Track Guest Booking'}
            </h2>
            <div className="flex items-center gap-1 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-lg">
              <button
                onClick={() => {
                  setTab('book');
                  setErrorMsg('');
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'book'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Book Slot
              </button>
              <button
                onClick={() => {
                  setTab('track');
                  setErrorMsg('');
                }}
                className={`px-3 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  tab === 'track'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-200'
                }`}
              >
                Guest Track
              </button>
            </div>
          </div>
          <button
            onClick={onClose}
            aria-label="Close modal"
            className="p-2 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-6 max-h-[82vh] overflow-y-auto space-y-5">
          {errorMsg && (
            <div className="flex items-start gap-2.5 p-3.5 rounded-lg bg-red-500/10 border border-red-500/30 text-sm text-red-700 dark:text-red-300">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {tab === 'track' ? (
            <div className="space-y-4">
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Enter your Booking ID and verify your mobile number via OTP to inspect live booking status or download your approved voucher.
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Booking ID</label>
                  <input
                    value={trackBookingCode}
                    onChange={(e) => setTrackBookingCode(e.target.value)}
                    placeholder="N7-BKG-20261128-XXXX"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Mobile Number</label>
                  <input
                    value={trackMobile}
                    onChange={(e) => setTrackMobile(e.target.value)}
                    placeholder="017XXXXXXXX"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">
                    Human Check: {captchaA} + {captchaB} = ?
                  </label>
                  <input
                    type="number"
                    value={trackCaptchaAnswer}
                    onChange={(e) => setTrackCaptchaAnswer(e.target.value)}
                    placeholder="Answer"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={() => handleRequestOtp(true)}
                  className="px-4 py-2 text-sm font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
                >
                  Send OTP
                </button>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">6-Digit OTP</label>
                  <input
                    value={trackOtp}
                    onChange={(e) => setTrackOtp(e.target.value)}
                    placeholder="123456"
                    maxLength={6}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {trackPreviewOtp && (
                <div className="p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-xs text-emerald-700 dark:text-emerald-300 font-mono">
                  Verification OTP (Preview SMS): <strong>{trackPreviewOtp}</strong>
                </div>
              )}

              <button
                type="button"
                disabled={submitting}
                onClick={handleTrackGuest}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <Search className="w-4 h-4" />
                Track Booking Status
              </button>

              {trackedResult && (
                <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 space-y-3 bg-zinc-50 dark:bg-zinc-900/50">
                  <div className="flex items-center justify-between">
                    <span className="font-mono font-semibold text-sm">{trackedResult.booking.bookingCode}</span>
                    <span className="text-xs font-medium text-emerald-600 dark:text-emerald-400 uppercase">
                      {trackedResult.booking.bookingStatus.replace('_', ' ')}
                    </span>
                  </div>
                  <div className="text-xs text-zinc-600 dark:text-zinc-400 space-y-1">
                    <div>
                      Facility: <strong className="capitalize">{trackedResult.booking.facilitySlug.replace('_', ' ')}</strong> ·{' '}
                      {formatDate(trackedResult.booking.businessDate)} ({formatHour(trackedResult.booking.startHour)} –{' '}
                      {formatHour(trackedResult.booking.endHour)})
                    </div>
                    <div className="font-mono tabular-nums">
                      Total: {formatBdt(trackedResult.booking.totalAmount)} · Paid: {formatBdt(trackedResult.booking.advancePaid)} · Due:{' '}
                      {formatBdt(trackedResult.booking.dueAmount)}
                    </div>
                  </div>
                  {trackedResult.voucher && (
                    <button
                      onClick={() => setShowVoucher(true)}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                    >
                      Open Approved QR Voucher ({trackedResult.voucher.voucherCode})
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : step === 'select' ? (
            <>
              {/* Account vs Guest Mode Switch */}
              {!user && (
                <div className="p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/40 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-sm font-medium">
                      {guestMode ? 'Booking as Guest (OTP Verified)' : 'Sign in for Loyalty Points & History'}
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={signInWithGoogle}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 dark:bg-white text-white dark:text-zinc-900 hover:opacity-90 transition-opacity whitespace-nowrap"
                      >
                        Sign In with Google
                      </button>
                      <button
                        type="button"
                        onClick={() => setGuestMode(true)}
                        className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 whitespace-nowrap"
                      >
                        Continue as Guest
                      </button>
                    </div>
                  </div>

                  {guestMode && (
                    <div className="space-y-3 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          value={guestName}
                          onChange={(e) => setGuestName(e.target.value)}
                          placeholder="Full Name"
                          className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                        />
                        <input
                          value={guestMobile}
                          onChange={(e) => setGuestMobile(e.target.value)}
                          placeholder="Mobile Number (017XXXXXXXX)"
                          className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                        />
                      </div>

                      {facilitySlug !== 'swimming_pool' && !otpVerified && (
                        <div className="space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="number"
                              value={captchaAnswer}
                              onChange={(e) => setCaptchaAnswer(e.target.value)}
                              placeholder={`Verify: ${captchaA} + ${captchaB} = ?`}
                              className="px-3 py-1.5 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                            />
                            <button
                              type="button"
                              disabled={submitting}
                              onClick={() => handleRequestOtp(false)}
                              className="px-3 py-1.5 text-xs font-medium rounded-lg border border-emerald-600/50 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-500/10"
                            >
                              {otpRequested ? 'Resend OTP' : 'Send Mobile OTP'}
                            </button>
                            {otpRequested && (
                              <div className="flex gap-1.5">
                                <input
                                  value={otpCode}
                                  onChange={(e) => setOtpCode(e.target.value)}
                                  placeholder="6-digit OTP"
                                  maxLength={6}
                                  className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                                />
                                <button
                                  type="button"
                                  onClick={handleVerifyOtp}
                                  className="px-3 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 text-white shrink-0"
                                >
                                  Verify
                                </button>
                              </div>
                            )}
                          </div>
                          {previewOtp && (
                            <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                              Preview OTP code: <strong>{previewOtp}</strong>
                            </p>
                          )}
                        </div>
                      )}

                      {otpVerified && (
                        <div className="flex items-center gap-1.5 text-xs text-emerald-600 dark:text-emerald-400 font-medium">
                          <UserCheck className="w-4 h-4" />
                          Mobile OTP Verified ({guestMobile})
                        </div>
                      )}
                      {facilitySlug === 'swimming_pool' && (
                        <p className="text-xs text-zinc-500">
                          Swimming Pool is open to all visitors — account login is optional.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {/* Facility & Business Date */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">Facility</label>
                  <select
                    value={facilitySlug}
                    onChange={(e) => setFacilitySlug(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                  >
                    {facilities.map((f) => (
                      <option key={f.slug} value={f.slug}>
                        {f.nameEn} ({formatBdt(f.normalPrice)} – {formatBdt(f.peakPrice)}/hr)
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">
                    Business Date · <span className="font-mono text-emerald-600 dark:text-emerald-400">{formatDate(businessDate)}</span> (6 AM – 3 AM)
                  </label>
                  <input
                    type="date"
                    value={businessDate}
                    min={todayIso}
                    onChange={(e) => setBusinessDate(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Resource & Time Slot Selection */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">Resource</label>
                  <select
                    value={selectedResource}
                    onChange={(e) => setSelectedResource(e.target.value)}
                    className="w-full px-3 py-2.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                  >
                    {(currentSlot?.resources || []).map((r) => (
                      <option key={r.resourceCode} value={r.resourceCode}>
                        {r.resourceNameEn} ({r.status === 'available' ? 'Open' : r.status.replace('_', ' ')})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">Start Time</label>
                  <select
                    value={selectedHour}
                    onChange={(e) => setSelectedHour(Number(e.target.value))}
                    className="w-full px-3 py-2.5 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                  >
                    {slots.map((s) => {
                      const rState = s.resources.find((r) => r.resourceCode === selectedResource) || s.resources[0];
                      const unavailable = rState && rState.status !== 'available';
                      return (
                        <option key={s.hour} value={s.hour} disabled={unavailable}>
                          {s.label} {s.isPeak ? '(Peak)' : ''} — {unavailable ? rState?.status.replace('_', ' ') : formatBdt(s.price)}
                        </option>
                      );
                    })}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">
                    {selectedFacility?.isExclusive ? 'Duration' : 'Visitors / Group Size'}
                  </label>
                  {selectedFacility?.isExclusive ? (
                    <select
                      value={durationHours}
                      onChange={(e) => setDurationHours(Number(e.target.value))}
                      className="w-full px-3 py-2.5 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 focus:outline-none focus:border-emerald-500"
                    >
                      <option value={1}>1 Hour</option>
                      <option value={2}>2 Hours</option>
                      <option value={3}>3 Hours</option>
                    </select>
                  ) : (
                    <input
                      type="number"
                      min={1}
                      max={selectedFacility?.capacity || 25}
                      value={playerCount}
                      onChange={(e) => setPlayerCount(Math.max(1, Number(e.target.value)))}
                      className="w-full px-3 py-2.5 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                    />
                  )}
                </div>
              </div>

              {/* Coupon & Notes */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">
                    Promo / Loyalty Coupon (Optional)
                  </label>
                  <input
                    value={couponCode}
                    onChange={(e) => setCouponCode(e.target.value.toUpperCase())}
                    placeholder="e.g. NEXUS10 or NIGHT200"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent focus:outline-none focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1.5">Team / Special Notes</label>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Optional match details"
                    className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent focus:outline-none focus:border-emerald-500"
                  />
                </div>
              </div>

              {/* Summary Footer */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t border-zinc-200 dark:border-zinc-800">
                <div>
                  <div className="text-xs text-zinc-500">Estimated Slot Total (15-min hold upon reserve)</div>
                  <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                    {formatBdt(estimatedPrice)}
                  </div>
                </div>
                <button
                  type="button"
                  disabled={submitting || loadingSlots}
                  onClick={handleCreateHold}
                  className="px-6 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white transition-colors whitespace-nowrap"
                >
                  {submitting ? 'Reserving...' : 'Hold Slot (15 Min) & Proceed'}
                </button>
              </div>
            </>
          ) : step === 'pay' && heldBooking ? (
            <div className="space-y-5">
              {/* 15-Minute Hold Countdown Banner */}
              <div className="flex items-center justify-between p-4 rounded-lg bg-amber-500/10 border border-amber-500/30">
                <div className="flex items-center gap-3">
                  <Clock className="w-5 h-5 text-amber-500 shrink-0" />
                  <div>
                    <div className="text-sm font-semibold">Temporary Hold Active · {heldBooking.bookingCode}</div>
                    <div className="text-xs text-zinc-600 dark:text-zinc-400">
                      Submit your Transaction ID before expiry to permanently lock this slot for Admin verification.
                    </div>
                  </div>
                </div>
                <div className="font-mono text-xl font-bold tabular-nums text-amber-600 dark:text-amber-400">
                  {mins}:{secs}
                </div>
              </div>

              {/* Payment Summary */}
              <div className="grid grid-cols-3 gap-4 p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 text-sm tabular-nums">
                <div>
                  <div className="text-xs text-zinc-500">Total Payable</div>
                  <div className="font-mono font-semibold text-base">{formatBdt(heldBooking.totalAmount)}</div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">Discount Applied</div>
                  <div className="font-mono font-semibold text-base text-emerald-600 dark:text-emerald-400">
                    -{formatBdt(heldBooking.discountAmount)}
                  </div>
                </div>
                <div>
                  <div className="text-xs text-zinc-500">Slot</div>
                  <div className="font-mono text-xs mt-1">
                    {formatDate(heldBooking.businessDate)} · {formatHour(heldBooking.startHour)}
                  </div>
                </div>
              </div>

              {/* Payment Method & Instructions */}
              <div className="space-y-3">
                <label className="block text-xs font-medium text-zinc-500">Payment Method</label>
                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {(['bkash', 'nagad', 'rocket', 'bank_transfer', 'cash'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setPayMethod(m)}
                      className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors uppercase ${
                        payMethod === m
                          ? 'border-emerald-500 bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                          : 'border-zinc-200 dark:border-zinc-800 text-zinc-600 dark:text-zinc-400'
                      }`}
                    >
                      {m.replace('_', ' ')}
                    </button>
                  ))}
                </div>
                {paymentAccounts[payMethod] && (
                  <div className="p-3 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-xs font-mono">
                    Send Advance to: <strong>{paymentAccounts[payMethod]}</strong>
                  </div>
                )}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Advance Amount (৳)</label>
                  <input
                    type="number"
                    min={100}
                    max={heldBooking.totalAmount}
                    value={payAmount}
                    onChange={(e) => setPayAmount(Number(e.target.value))}
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">
                    Transaction ID {payMethod === 'cash' ? '(Optional)' : '(Required)'}
                  </label>
                  <input
                    value={transactionId}
                    onChange={(e) => setTransactionId(e.target.value)}
                    placeholder="e.g. BKS8X92KLP"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-zinc-500 mb-1">Sender Number</label>
                  <input
                    value={senderNumber}
                    onChange={(e) => setSenderNumber(e.target.value)}
                    placeholder="017XXXXXXXX"
                    className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                  />
                </div>
              </div>

              <div className="flex items-center justify-between pt-3 border-t border-zinc-200 dark:border-zinc-800">
                <p className="text-xs text-zinc-500 max-w-sm">
                  Payment verification and booking approval are processed separately by NEXUS 7 staff. Final QR voucher unlocks upon approval.
                </p>
                <button
                  type="button"
                  disabled={submitting}
                  onClick={handleSubmitPayment}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap"
                >
                  <CreditCard className="w-4 h-4" />
                  {submitting ? 'Submitting...' : 'Submit Payment'}
                </button>
              </div>
            </div>
          ) : (
            <div className="py-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-full bg-emerald-500/15 text-emerald-500 flex items-center justify-center mx-auto">
                <CheckCircle2 className="w-6 h-6" />
              </div>
              <h3 className="text-xl font-bold font-display">Slot Locked — Pending Verification</h3>
              <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md mx-auto">
                Booking <span className="font-mono font-semibold text-zinc-900 dark:text-white">{heldBooking?.bookingCode}</span> is now secured and will not expire while our team verifies your transaction and approves your voucher.
              </p>
              <div className="inline-flex items-center gap-2 text-xs text-zinc-500 font-mono">
                <ShieldCheck className="w-4 h-4 text-emerald-500" />
                Save your Booking ID {heldBooking?.bookingCode} for tracking
              </div>
              <div className="pt-2">
                <button
                  onClick={onClose}
                  className="px-6 py-2.5 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                >
                  Done
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {showVoucher && trackedResult?.voucher && (
        <VoucherModal
          booking={trackedResult.booking}
          voucher={trackedResult.voucher}
          onClose={() => setShowVoucher(false)}
        />
      )}
    </div>
  );
}

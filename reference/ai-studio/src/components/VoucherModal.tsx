import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, X, CheckCircle2, ShieldCheck } from 'lucide-react';
import { BookingRecord, VoucherRecord, formatBdt, formatDate, formatHour } from '../types/nexus.ts';

interface VoucherModalProps {
  booking: BookingRecord;
  voucher: VoucherRecord;
  customerCode?: string;
  onClose: () => void;
}

export function VoucherModal({ booking, voucher, customerCode, onClose }: VoucherModalProps) {
  const [qrDataUrl, setQrDataUrl] = useState<string>('');

  useEffect(() => {
    QRCode.toDataURL(voucher.qrPayload, {
      width: 220,
      margin: 1,
      color: { dark: '#09090b', light: '#ffffff' },
    })
      .then(setQrDataUrl)
      .catch(() => setQrDataUrl(''));
  }, [voucher.qrPayload]);

  const handlePrint = () => {
    window.print();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
      <div className="w-full max-w-xl bg-white dark:bg-[#101614] text-zinc-900 dark:text-zinc-100 border border-zinc-200 dark:border-zinc-800 rounded-xl shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800 no-print">
          <div>
            <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">
              Official Approved Voucher
            </p>
            <h3 className="text-lg font-semibold font-display">{voucher.voucherCode}</h3>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={handlePrint}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / Save PDF
            </button>
            <button
              onClick={onClose}
              aria-label="Close voucher"
              className="p-2 rounded-lg text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Header Block */}
          <div className="flex items-start justify-between gap-4 pb-5 border-b border-zinc-200 dark:border-zinc-800">
            <div>
              <div className="text-2xl font-bold font-display tracking-tight text-zinc-900 dark:text-white">
                NEXUS 7
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5">
                Play More. Connect More. Enjoy More.
              </p>
              <div className="mt-3 flex items-center gap-1.5 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-4 h-4" />
                <span>Verified & Approved Entry Pass</span>
              </div>
            </div>
            <div className="text-right font-mono text-xs tabular-nums space-y-1">
              <div className="text-zinc-500 dark:text-zinc-400">Voucher ID</div>
              <div className="font-semibold text-zinc-900 dark:text-white">{voucher.voucherCode}</div>
              <div className="text-zinc-500 dark:text-zinc-400 pt-1">Booking ID</div>
              <div className="font-medium text-zinc-800 dark:text-zinc-200">{booking.bookingCode}</div>
            </div>
          </div>

          {/* Core Details Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-6 items-center">
            <div className="sm:col-span-2 grid grid-cols-2 gap-y-4 gap-x-4 text-sm">
              <div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Customer</div>
                <div className="font-medium mt-0.5">{booking.guestName || 'Registered Player'}</div>
                {customerCode && (
                  <div className="text-xs font-mono text-zinc-500 mt-0.5">{customerCode}</div>
                )}
              </div>
              <div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Mobile</div>
                <div className="font-mono text-sm tabular-nums mt-0.5">
                  {booking.guestMobile || 'On File'}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Facility & Resource</div>
                <div className="font-medium capitalize mt-0.5">
                  {booking.facilitySlug.replace('_', ' ')} · {booking.resourceCode.replace('_', ' ')}
                </div>
              </div>
              <div>
                <div className="text-xs text-zinc-500 dark:text-zinc-400">Business Date & Slot</div>
                <div className="font-mono text-xs tabular-nums mt-0.5">
                  {formatDate(booking.businessDate)}
                </div>
                <div className="font-mono text-xs text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatHour(booking.startHour)} – {formatHour(booking.endHour)}
                </div>
              </div>
            </div>

            <div className="flex flex-col items-center justify-center p-3 bg-white rounded-lg border border-zinc-200">
              {qrDataUrl ? (
                <img
                  src={qrDataUrl}
                  alt={`QR Code for ${voucher.voucherCode}`}
                  className="w-32 h-32 object-contain"
                />
              ) : (
                <div className="w-32 h-32 flex items-center justify-center text-xs text-zinc-400">
                  Generating QR...
                </div>
              )}
              <span className="text-[11px] font-mono text-zinc-600 mt-1.5">Scan at Arena Gate</span>
            </div>
          </div>

          {/* Financial Summary */}
          <div className="grid grid-cols-3 gap-4 py-4 border-y border-zinc-200 dark:border-zinc-800 text-sm tabular-nums">
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Total Amount</div>
              <div className="font-mono font-semibold text-base mt-0.5">
                {formatBdt(booking.totalAmount)}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Advance Paid</div>
              <div className="font-mono font-semibold text-base text-emerald-600 dark:text-emerald-400 mt-0.5">
                {formatBdt(booking.advancePaid)}
              </div>
            </div>
            <div>
              <div className="text-xs text-zinc-500 dark:text-zinc-400">Due at Venue</div>
              <div className="font-mono font-semibold text-base mt-0.5">
                {formatBdt(booking.dueAmount)}
              </div>
            </div>
          </div>

          {/* Approval Metadata */}
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500 dark:text-zinc-400">
            <div className="flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Approved by {voucher.approvedBy}</span>
            </div>
            <div className="font-mono tabular-nums">
              Status: {booking.bookingStatus.toUpperCase()} · Payment: {booking.paymentStatus.toUpperCase()}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

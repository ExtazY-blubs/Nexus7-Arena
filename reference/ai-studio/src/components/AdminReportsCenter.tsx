import React, { useMemo, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Download, FileJson, FileSpreadsheet, Printer } from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import { t } from '../lib/i18n.ts';
import {
  BookingRecord,
  PaymentRecord,
  UserProfile,
  formatBdt,
  formatDate,
  formatDateTime,
} from '../types/nexus.ts';
import { OverviewKpis } from './Overview.tsx';

export interface ReportSaleRow {
  id: number;
  invoiceCode: string;
  itemsJson: { productId: number; name: string; quantity: number; unitPrice: number; lineTotal: number }[];
  subtotal: number;
  discount: number;
  totalAmount: number;
  totalCost: number;
  paymentMethod: string;
  customerName: string;
  staffName: string;
  businessDate: string;
  createdAt: string;
}

export interface ReportExpenseRow {
  id: number;
  category: string;
  title: string;
  amount: number;
  businessDate: string;
  notes: string;
  recordedBy: string;
}

export interface ReportLoyaltyRow {
  id: number;
  userId: number;
  pointsDelta: number;
  reason: string;
  createdAt: string;
}

interface AdminReportsCenterProps {
  kpis: OverviewKpis;
  bookings: BookingRecord[];
  payments: PaymentRecord[];
  sales: ReportSaleRow[];
  users: UserProfile[];
  expenses: ReportExpenseRow[];
  loyaltyTransactions: ReportLoyaltyRow[];
  facilityChartData: { name: string; revenue: number }[];
}

function getTier(points: number): string {
  if (points >= 500) return 'Gold Captain';
  if (points >= 250) return 'Silver Squad';
  return 'Bronze Member';
}

function offsetIso(baseIso: string, deltaDays: number): string {
  const parts = baseIso.split('-').map(Number);
  if (parts.length !== 3) return baseIso;
  const dt = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  dt.setUTCDate(dt.getUTCDate() + deltaDays);
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function rowsToCsv(rows: Record<string, unknown>[]): string {
  if (rows.length === 0) return '';
  const headers = Object.keys(rows[0]);
  const escapeCell = (val: unknown) => {
    const str = String(val ?? '');
    if (/[",\n\r]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };
  return [
    headers.join(','),
    ...rows.map((r) => headers.map((h) => escapeCell(r[h])).join(',')),
  ].join('\n');
}

export const AdminReportsCenter: React.FC<AdminReportsCenterProps> = ({
  kpis,
  bookings,
  payments,
  sales,
  users,
  expenses,
  loyaltyTransactions,
  facilityChartData,
}) => {
  const { lang, theme, toast } = useApp();
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const isDark = theme === 'dark';

  const inRange = (dateStr: string) => {
    if (!dateStr) return true;
    const d = dateStr.slice(0, 10);
    if (fromDate && d < fromDate) return false;
    if (toDate && d > toDate) return false;
    return true;
  };

  const filtered = useMemo(() => {
    const fBookings = bookings.filter((b) => inRange(b.businessDate));
    const fPayments = payments.filter((p) => inRange(p.businessDate));
    const fSales = sales.filter((s) => inRange(s.businessDate));
    const fExpenses = expenses.filter((e) => inRange(e.businessDate));
    const fLoyalty = loyaltyTransactions.filter((lt) => inRange(lt.createdAt));

    const verifiedPayTotal = fPayments
      .filter((p) => p.status === 'verified')
      .reduce((sum, p) => sum + Number(p.amount || 0), 0);
    const posRevenue = fSales.reduce((sum, s) => sum + Number(s.totalAmount || 0), 0);
    const posCost = fSales.reduce((sum, s) => sum + Number(s.totalCost || 0), 0);
    const posProfit = posRevenue - posCost;
    const expenseTotal = fExpenses.reduce((sum, e) => sum + Number(e.amount || 0), 0);
    const totalDue = fBookings
      .filter((b) => ['approved', 'pending_approval', 'pending_verification'].includes(b.bookingStatus))
      .reduce((sum, b) => sum + Math.max(0, Number(b.dueAmount || 0)), 0);

    const grossRevenue = verifiedPayTotal + posRevenue + (fromDate || toDate ? 0 : kpis.financials.tournamentRevenue);
    const netProfit = grossRevenue - posCost - expenseTotal - (fromDate || toDate ? 0 : kpis.financials.totalRefunds);

    return {
      bookings: fBookings,
      payments: fPayments,
      sales: fSales,
      expenses: fExpenses,
      loyalty: fLoyalty,
      verifiedPayTotal,
      posRevenue,
      posCost,
      posProfit,
      expenseTotal,
      totalDue,
      grossRevenue,
      netProfit,
    };
  }, [bookings, payments, sales, expenses, loyaltyTransactions, fromDate, toDate, kpis.financials]);

  const displayRange =
    fromDate || toDate
      ? `${fromDate ? formatDate(fromDate) : 'Start'} to ${toDate ? formatDate(toDate) : 'Now'}`
      : 'All Time';
  const dateSuffix = fromDate || toDate ? `${fromDate || 'start'}_to_${toDate || 'now'}` : 'all-time';
  const userNameById = useMemo(() => new Map(users.map((u) => [u.id, u.fullName])), [users]);

  const downloadCsvReport = (baseName: string, rows: Record<string, unknown>[]) => {
    if (rows.length === 0) {
      toast('No records match the selected date range', 'error');
      return;
    }
    triggerFileDownload(`${baseName}-${dateSuffix}.csv`, rowsToCsv(rows), 'text/csv;charset=utf-8;');
    toast(`Downloaded ${baseName}-${dateSuffix}.csv`, 'success');
  };

  const downloadJsonReport = (baseName: string, payload: unknown) => {
    triggerFileDownload(
      `${baseName}-${dateSuffix}.json`,
      JSON.stringify(payload, null, 2),
      'application/json;charset=utf-8;'
    );
    toast(`Downloaded ${baseName}-${dateSuffix}.json`, 'success');
  };

  const financialRows = [
    {
      Metric: 'Verified Booking Revenue',
      AmountBDT: filtered.verifiedPayTotal,
      DateRange: displayRange,
    },
    {
      Metric: 'POS Counter Sales Revenue',
      AmountBDT: filtered.posRevenue,
      DateRange: displayRange,
    },
    {
      Metric: 'POS Purchase Cost (COGS)',
      AmountBDT: filtered.posCost,
      DateRange: displayRange,
    },
    {
      Metric: 'POS Gross Profit',
      AmountBDT: filtered.posProfit,
      DateRange: displayRange,
    },
    {
      Metric: 'Tournament Registration Revenue',
      AmountBDT: fromDate || toDate ? 0 : kpis.financials.tournamentRevenue,
      DateRange: displayRange,
    },
    {
      Metric: 'Total Operational Expenses',
      AmountBDT: filtered.expenseTotal,
      DateRange: displayRange,
    },
    {
      Metric: 'Total Gross Revenue',
      AmountBDT: filtered.grossRevenue,
      DateRange: displayRange,
    },
    {
      Metric: 'Estimated Net Profit',
      AmountBDT: filtered.netProfit,
      DateRange: displayRange,
    },
    {
      Metric: 'Outstanding Booking Due',
      AmountBDT: filtered.totalDue,
      DateRange: displayRange,
    },
  ];

  const bookingRows = filtered.bookings.map((b) => ({
    bookingCode: b.bookingCode,
    facility: b.facilitySlug,
    resource: b.resourceCode,
    businessDate: formatDate(b.businessDate),
    startHour: b.startHour,
    endHour: b.endHour,
    players: b.playerCount,
    totalAmount: b.totalAmount,
    discountAmount: b.discountAmount,
    advancePaid: b.advancePaid,
    dueAmount: b.dueAmount,
    bookingStatus: b.bookingStatus,
    paymentStatus: b.paymentStatus,
    customerType: b.isGuest ? `Guest (${b.guestName})` : 'Registered',
  }));

  const posRows = filtered.sales.map((s) => ({
    invoiceCode: s.invoiceCode,
    businessDate: formatDate(s.businessDate),
    customerName: s.customerName,
    items: (s.itemsJson || []).map((i) => `${i.name} x${i.quantity}`).join('; '),
    subtotal: s.subtotal,
    discount: s.discount,
    totalAmount: s.totalAmount,
    totalCost: s.totalCost,
    grossProfit: s.totalAmount - s.totalCost,
    paymentMethod: s.paymentMethod,
    staffName: s.staffName,
  }));

  const paymentRows = filtered.payments.map((p) => ({
    paymentCode: p.paymentCode,
    businessDate: formatDate(p.businessDate),
    method: p.method,
    amount: p.amount,
    transactionId: p.transactionId || '',
    senderNumber: p.senderNumber,
    status: p.status,
    verifiedBy: p.verifiedBy,
  }));

  const customerLoyaltyRows = users
    .filter((u) => u.role === 'customer')
    .map((u) => ({
      customerCode: u.customerCode,
      fullName: u.fullName,
      email: u.email,
      mobile: u.mobile,
      tier: getTier(u.loyaltyPoints),
      loyaltyPoints: u.loyaltyPoints,
      preferredSport: u.preferredSport,
      status: u.status,
    }));

  const expenseRows = filtered.expenses.map((e) => ({
    businessDate: formatDate(e.businessDate),
    category: e.category,
    title: e.title,
    amount: e.amount,
    recordedBy: e.recordedBy,
    notes: e.notes,
  }));

  const applyPreset = (preset: 'all' | 'today' | '7d' | '30d') => {
    const today = kpis.businessDate;
    if (preset === 'all') {
      setFromDate('');
      setToDate('');
    } else if (preset === 'today') {
      setFromDate(today);
      setToDate(today);
    } else if (preset === '7d') {
      setFromDate(offsetIso(today, -6));
      setToDate(today);
    } else {
      setFromDate(offsetIso(today, -29));
      setToDate(today);
    }
  };

  const reportCards = [
    {
      title: 'Financial P&L Statement',
      subtitle: `Net Profit ${formatBdt(filtered.netProfit)} · Gross ${formatBdt(filtered.grossRevenue)}`,
      count: `${financialRows.length} line items`,
      onCsv: () => downloadCsvReport('nexus7-financial-pnl', financialRows),
      onJson: () =>
        downloadJsonReport('nexus7-financial-pnl', {
          generatedAt: formatDateTime(new Date()),
          range: displayRange,
          summary: financialRows,
        }),
    },
    {
      title: 'Bookings & Utilization',
      subtitle: `${filtered.bookings.filter((b) => b.bookingStatus === 'approved').length} approved · Due ${formatBdt(filtered.totalDue)}`,
      count: `${bookingRows.length} bookings`,
      onCsv: () => downloadCsvReport('nexus7-bookings', bookingRows),
      onJson: () => downloadJsonReport('nexus7-bookings', bookingRows),
    },
    {
      title: 'POS Counter Sales & Margin',
      subtitle: `Sales ${formatBdt(filtered.posRevenue)} · Profit ${formatBdt(filtered.posProfit)}`,
      count: `${posRows.length} invoices`,
      onCsv: () => downloadCsvReport('nexus7-pos-sales', posRows),
      onJson: () => downloadJsonReport('nexus7-pos-sales', posRows),
    },
    {
      title: 'Payments & Reconciliation',
      subtitle: `Verified ${formatBdt(filtered.verifiedPayTotal)}`,
      count: `${paymentRows.length} transactions`,
      onCsv: () => downloadCsvReport('nexus7-payments', paymentRows),
      onJson: () => downloadJsonReport('nexus7-payments', paymentRows),
    },
    {
      title: 'Customer Loyalty Points',
      subtitle: `${customerLoyaltyRows.reduce((s, c) => s + c.loyaltyPoints, 0).toLocaleString()} total active points`,
      count: `${customerLoyaltyRows.length} members · ${filtered.loyalty.length} ledger rows`,
      onCsv: () => downloadCsvReport('nexus7-customer-loyalty', customerLoyaltyRows),
      onJson: () =>
        downloadJsonReport('nexus7-customer-loyalty', {
          members: customerLoyaltyRows,
          transactions: filtered.loyalty.map((lt) => ({
            ...lt,
            createdAt: formatDateTime(lt.createdAt),
            customerName: userNameById.get(lt.userId) || `User #${lt.userId}`,
          })),
        }),
    },
    {
      title: 'Operational Expenses',
      subtitle: `Total Expenses ${formatBdt(filtered.expenseTotal)}`,
      count: `${expenseRows.length} entries`,
      onCsv: () => downloadCsvReport('nexus7-expenses', expenseRows),
      onJson: () => downloadJsonReport('nexus7-expenses', expenseRows),
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header + Date Filter + Print/PDF */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold font-display">{t(lang, 'admReports')}</h2>
          <p className="text-xs text-zinc-500 mt-1">
            Filter by business date and export clean CSV, JSON, or printable PDF executive reports.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => downloadCsvReport('nexus7-executive-pnl', financialRows)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            Download P&amp;L CSV
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
          >
            <Printer className="w-3.5 h-3.5" />
            Print / Save PDF
          </button>
        </div>
      </div>

      {/* Date Range Filter Bar */}
      <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-zinc-500 font-medium">Range:</span>
          <input
            type="date"
            value={fromDate}
            onChange={(e) => setFromDate(e.target.value)}
            aria-label="Report start date"
            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent font-mono"
          />
          <span className="text-zinc-500">to</span>
          <input
            type="date"
            value={toDate}
            onChange={(e) => setToDate(e.target.value)}
            aria-label="Report end date"
            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent font-mono"
          />
          <span className="font-mono text-emerald-600 dark:text-emerald-400 font-medium pl-1">
            ({displayRange})
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {(
            [
              ['all', 'All Time'],
              ['today', 'Today'],
              ['7d', 'Last 7D'],
              ['30d', 'Last 30D'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => applyPreset(id)}
              className="px-2.5 py-1.5 text-[11px] font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Filtered Executive Summary KPIs */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
          <div className="text-[11px] text-zinc-500">Gross Revenue ({dateSuffix})</div>
          <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
            {formatBdt(filtered.grossRevenue)}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
          <div className="text-[11px] text-zinc-500">POS Sales &amp; Profit</div>
          <div className="text-xl font-bold font-mono mt-1">{formatBdt(filtered.posRevenue)}</div>
          <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
            Margin {formatBdt(filtered.posProfit)}
          </div>
        </div>
        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
          <div className="text-[11px] text-zinc-500">Operational Expenses</div>
          <div className="text-xl font-bold font-mono mt-1">{formatBdt(filtered.expenseTotal)}</div>
        </div>
        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
          <div className="text-[11px] text-zinc-500">Estimated Net Profit</div>
          <div
            className={`text-xl font-bold font-mono mt-1 ${
              filtered.netProfit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-500'
            }`}
          >
            {formatBdt(filtered.netProfit)}
          </div>
        </div>
      </div>

      {/* 6 Downloadable Report Cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {reportCards.map((card) => (
          <div
            key={card.title}
            className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-col justify-between gap-4"
          >
            <div className="space-y-1">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">{card.title}</h3>
                <span className="text-[11px] font-mono text-zinc-500">{card.count}</span>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 tabular-nums">{card.subtitle}</p>
            </div>
            <div className="flex items-center gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
              <button
                type="button"
                onClick={card.onCsv}
                className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <FileSpreadsheet className="w-3.5 h-3.5" />
                Download CSV
              </button>
              <button
                type="button"
                onClick={card.onJson}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
              >
                <FileJson className="w-3.5 h-3.5" />
                JSON
              </button>
            </div>
          </div>
        ))}
      </div>

      {/* Facility Revenue Breakdown Chart */}
      <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold">Verified Booking Revenue by Facility</h3>
          <span className="text-xs font-mono text-zinc-500">BDT (৳)</span>
        </div>
        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={facilityChartData}>
              <CartesianGrid strokeDasharray="3 3" stroke={isDark ? '#27272a' : '#e4e4e7'} vertical={false} />
              <XAxis dataKey="name" tick={{ fontSize: 12, fill: isDark ? '#a1a1aa' : '#71717a' }} />
              <YAxis tick={{ fontSize: 12, fill: isDark ? '#a1a1aa' : '#71717a' }} />
              <Tooltip
                formatter={(val) => [formatBdt(Number(val ?? 0)), 'Revenue']}
                contentStyle={{
                  backgroundColor: isDark ? '#0D1311' : '#ffffff',
                  borderColor: isDark ? '#27272a' : '#e4e4e7',
                  fontSize: '12px',
                  color: isDark ? '#f4f4f5' : '#18181b',
                }}
              />
              <Bar dataKey="revenue" fill="#10b981" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
};

export default AdminReportsCenter;

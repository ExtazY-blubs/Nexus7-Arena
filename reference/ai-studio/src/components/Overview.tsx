import React, { useMemo, useState } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { Activity, ArrowUpRight, Clock, TrendingUp, Wallet } from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import {
  BookingRecord,
  FacilityRecord,
  PaymentRecord,
  formatBdt,
  formatDate,
  formatHour,
} from '../types/nexus.ts';

export interface OverviewFinancials {
  totalRevenue: number;
  bookingRevenueTotal: number;
  productSalesRevenue: number;
  productPurchaseCost: number;
  productGrossProfit: number;
  tournamentRevenue: number;
  totalExpenses: number;
  grossProfit: number;
  netProfit: number;
  outstandingDue: number;
  totalRefunds: number;
  facilityRevenueBreakdown: Record<string, number>;
}

export interface OverviewKpis {
  businessDate: string;
  totalBookings: number;
  todayBookings: number;
  todayRevenue: number;
  monthlyRevenue: number;
  pendingApprovals: number;
  pendingPayments: number;
  totalCustomers: number;
  availableFacilities: number;
  activeBookings: number;
  todayExpenses: number;
  additionalItemsSales: number;
  upcomingTournaments: number;
  financials: OverviewFinancials;
}

export interface OverviewSaleSummary {
  invoiceCode?: string;
  customerName?: string;
  paymentMethod?: string;
  totalAmount: number;
  businessDate: string;
}

export type OverviewTargetModule =
  | 'bookings'
  | 'payments'
  | 'additional_items'
  | 'facilities'
  | 'finance'
  | 'reports';

export interface OverviewProps {
  kpis: OverviewKpis;
  bookings: BookingRecord[];
  payments: PaymentRecord[];
  sales: OverviewSaleSummary[];
  facilities: FacilityRecord[];
  onNavigate: (module: OverviewTargetModule, posSubTab?: 'pos') => void;
}

type TrendRange = 7 | 14 | 30;

interface DailyTrendPoint {
  isoDate: string;
  label: string;
  fullDate: string;
  totalBookings: number;
  approvedBookings: number;
  revenue: number;
  isToday: boolean;
}

interface FacilityRevenuePoint {
  slug: string;
  name: string;
  shortName: string;
  revenue: number;
  sharePct: number;
  bookingCount: number;
}

interface CustomTooltipPayloadItem<T> {
  payload?: T;
}

interface CustomTooltipProps<T> {
  active?: boolean;
  payload?: CustomTooltipPayloadItem<T>[];
}

const FACILITY_ORDER: { slug: string; shortEn: string; shortBn: string }[] = [
  { slug: 'football', shortEn: 'Football', shortBn: 'ফুটবল' },
  { slug: 'cricket', shortEn: 'Cricket', shortBn: 'ক্রিকেট' },
  { slug: 'mini_bar', shortEn: 'Mini Bar', shortBn: 'মিনি বার' },
  { slug: 'swimming_pool', shortEn: 'Swimming', shortBn: 'সুইমিং' },
  { slug: 'badminton', shortEn: 'Badminton', shortBn: 'ব্যাডমিন্টন' },
  { slug: 'eight_ball_pool', shortEn: '8-Ball', shortBn: '৮-বল' },
];

function parseIsoUtc(iso: string): Date {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  }
  return new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
}

function toIsoUtc(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatAxisBdt(value: number): string {
  if (value >= 1000000) return `৳${(value / 1000000).toFixed(1)}M`;
  if (value >= 1000) return `৳${Math.round(value / 1000)}k`;
  return `৳${value}`;
}

function BookingTrendTooltip({ active, payload }: CustomTooltipProps<DailyTrendPoint>) {
  if (!active || !payload || payload.length === 0 || !payload[0].payload) {
    return null;
  }
  const point = payload[0].payload;
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0D1311] px-3.5 py-2.5 shadow-lg text-xs tabular-nums min-w-[176px]">
      <div className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1.5 flex items-center justify-between gap-3">
        <span>{point.fullDate}</span>
        {point.isToday && (
          <span className="text-[10px] font-mono uppercase text-emerald-600 dark:text-emerald-400">
            Today
          </span>
        )}
      </div>
      <div className="space-y-1 text-zinc-600 dark:text-zinc-400">
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            Total Bookings
          </span>
          <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
            {point.totalBookings}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span className="inline-flex items-center gap-1.5">
            <span className="w-2 h-2 rounded-full bg-sky-500" />
            Approved
          </span>
          <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
            {point.approvedBookings}
          </span>
        </div>
        <div className="pt-1 mt-1 border-t border-zinc-200 dark:border-zinc-800 flex items-center justify-between gap-4">
          <span>Verified Revenue</span>
          <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
            {formatBdt(point.revenue)}
          </span>
        </div>
      </div>
    </div>
  );
}

function FacilityRevenueTooltip({ active, payload }: CustomTooltipProps<FacilityRevenuePoint>) {
  if (!active || !payload || payload.length === 0 || !payload[0].payload) {
    return null;
  }
  const item = payload[0].payload;
  return (
    <div className="rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0D1311] px-3.5 py-2.5 shadow-lg text-xs tabular-nums min-w-[176px]">
      <div className="font-semibold text-zinc-900 dark:text-zinc-100 mb-1.5">{item.name}</div>
      <div className="space-y-1 text-zinc-600 dark:text-zinc-400">
        <div className="flex items-center justify-between gap-4">
          <span>Verified Revenue</span>
          <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
            {formatBdt(item.revenue)}
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span>Revenue Share</span>
          <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
            {item.sharePct.toFixed(1)}%
          </span>
        </div>
        <div className="flex items-center justify-between gap-4">
          <span>Active Bookings</span>
          <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
            {item.bookingCount}
          </span>
        </div>
      </div>
    </div>
  );
}

export const Overview: React.FC<OverviewProps> = ({
  kpis,
  bookings,
  payments,
  sales,
  facilities,
  onNavigate,
}) => {
  const { theme, lang } = useApp();
  const [range, setRange] = useState<TrendRange>(14);

  const isDark = theme === 'dark';
  const gridStroke = isDark ? '#27272a' : '#e4e4e7';
  const tickColor = isDark ? '#a1a1aa' : '#71717a';

  const { dailySeries, todayLabel, periodTotals } = useMemo(() => {
    const todayDate = parseIsoUtc(kpis.businessDate);
    const todayIso = toIsoUtc(todayDate);

    // Include upcoming booked dates up to 7 days ahead so freshly booked slots appear immediately
    let anchorDate = todayDate;
    const maxAhead = new Date(todayDate.getTime());
    maxAhead.setUTCDate(maxAhead.getUTCDate() + 7);
    const maxAheadIso = toIsoUtc(maxAhead);

    for (const b of bookings) {
      if (
        b.bookingStatus !== 'cancelled' &&
        b.bookingStatus !== 'rejected' &&
        b.businessDate > todayIso &&
        b.businessDate <= maxAheadIso
      ) {
        const d = parseIsoUtc(b.businessDate);
        if (d.getTime() > anchorDate.getTime()) {
          anchorDate = d;
        }
      }
    }

    const bookingsByDate = new Map<string, { total: number; approved: number }>();
    for (const b of bookings) {
      if (b.bookingStatus === 'cancelled' || b.bookingStatus === 'rejected') continue;
      const entry = bookingsByDate.get(b.businessDate) || { total: 0, approved: 0 };
      entry.total += 1;
      if (b.bookingStatus === 'approved') {
        entry.approved += 1;
      }
      bookingsByDate.set(b.businessDate, entry);
    }

    const revenueByDate = new Map<string, number>();
    for (const p of payments) {
      if (p.status !== 'verified') continue;
      revenueByDate.set(p.businessDate, (revenueByDate.get(p.businessDate) || 0) + Number(p.amount || 0));
    }
    for (const s of sales) {
      revenueByDate.set(s.businessDate, (revenueByDate.get(s.businessDate) || 0) + Number(s.totalAmount || 0));
    }

    const weekdayFmt = new Intl.DateTimeFormat('en-US', {
      weekday: 'short',
      timeZone: 'UTC',
    });

    const series: DailyTrendPoint[] = [];
    let totalInPeriod = 0;
    let approvedInPeriod = 0;
    let revenueInPeriod = 0;
    let peakCount = 0;
    let peakLabel = '—';
    let matchedTodayLabel: string | null = null;

    for (let offset = range - 1; offset >= 0; offset -= 1) {
      const d = new Date(anchorDate.getTime());
      d.setUTCDate(d.getUTCDate() - offset);
      const iso = toIsoUtc(d);
      const label = formatDate(iso);
      const stats = bookingsByDate.get(iso) || { total: 0, approved: 0 };
      const rev = revenueByDate.get(iso) || 0;
      const isToday = iso === todayIso;
      if (isToday) matchedTodayLabel = label;

      totalInPeriod += stats.total;
      approvedInPeriod += stats.approved;
      revenueInPeriod += rev;

      if (stats.total > peakCount) {
        peakCount = stats.total;
        peakLabel = label;
      }

      series.push({
        isoDate: iso,
        label,
        fullDate: `${weekdayFmt.format(d)}, ${label}`,
        totalBookings: stats.total,
        approvedBookings: stats.approved,
        revenue: rev,
        isToday,
      });
    }

    return {
      dailySeries: series,
      todayLabel: matchedTodayLabel,
      periodTotals: {
        total: totalInPeriod,
        approved: approvedInPeriod,
        avgPerDay: range > 0 ? totalInPeriod / range : 0,
        revenue: revenueInPeriod,
        peakCount,
        peakLabel,
        approvalRate: totalInPeriod > 0 ? Math.round((approvedInPeriod / totalInPeriod) * 100) : 0,
      },
    };
  }, [bookings, payments, sales, kpis.businessDate, range]);

  const { facilityRevenueSeries, totalFacilityBookingRevenue, topFacilitySlug } = useMemo(() => {
    const breakdown = kpis.financials.facilityRevenueBreakdown || {};
    const facilityBySlug = new Map(facilities.map((f) => [f.slug, f]));
    const bookingCountBySlug = new Map<string, number>();

    for (const b of bookings) {
      if (b.bookingStatus === 'cancelled' || b.bookingStatus === 'rejected') continue;
      bookingCountBySlug.set(b.facilitySlug, (bookingCountBySlug.get(b.facilitySlug) || 0) + 1);
    }

    const total = FACILITY_ORDER.reduce((sum, item) => sum + Number(breakdown[item.slug] || 0), 0);
    let topSlug = '';
    let topRev = 0;

    const list: FacilityRevenuePoint[] = FACILITY_ORDER.map((item) => {
      const rev = Number(breakdown[item.slug] || 0);
      if (rev > topRev) {
        topRev = rev;
        topSlug = item.slug;
      }
      const record = facilityBySlug.get(item.slug);
      return {
        slug: item.slug,
        name: record ? (lang === 'bn' ? record.nameBn : record.nameEn) : item.shortEn,
        shortName: lang === 'bn' ? item.shortBn : item.shortEn,
        revenue: rev,
        sharePct: total > 0 ? (rev / total) * 100 : 0,
        bookingCount: bookingCountBySlug.get(item.slug) || 0,
      };
    });

    return {
      facilityRevenueSeries: list,
      totalFacilityBookingRevenue: total,
      topFacilitySlug: topSlug,
    };
  }, [kpis.financials.facilityRevenueBreakdown, facilities, bookings, lang]);

  const revenueStreams = useMemo(() => {
    const fin = kpis.financials;
    const total = Math.max(fin.totalRevenue, 0);
    const pct = (part: number) => (total > 0 ? (part / total) * 100 : 0);
    return {
      total,
      bookingPct: pct(fin.bookingRevenueTotal),
      posPct: pct(fin.productSalesRevenue),
      tournamentPct: pct(fin.tournamentRevenue),
    };
  }, [kpis.financials]);

  const kpiCards: {
    label: string;
    value: string | number;
    accent?: boolean;
    warn?: boolean;
    target?: OverviewTargetModule;
    posSubTab?: 'pos';
  }[] = [
    { label: lang === 'bn' ? 'মোট বুকিং' : 'Total Bookings', value: kpis.totalBookings, target: 'bookings' },
    { label: lang === 'bn' ? 'আজকের বুকিং' : "Today's Bookings", value: kpis.todayBookings, target: 'bookings' },
    { label: lang === 'bn' ? 'আজকের আয়' : "Today's Revenue", value: formatBdt(kpis.todayRevenue), accent: true, target: 'finance' },
    { label: lang === 'bn' ? 'মাসিক আয়' : 'Monthly Revenue', value: formatBdt(kpis.monthlyRevenue), accent: true, target: 'finance' },
    {
      label: lang === 'bn' ? 'অনুমোদন বাকি' : 'Pending Approvals',
      value: kpis.pendingApprovals,
      warn: kpis.pendingApprovals > 0,
      target: 'bookings',
    },
    {
      label: lang === 'bn' ? 'পেমেন্ট যাচাই বাকি' : 'Pending Payments',
      value: kpis.pendingPayments,
      warn: kpis.pendingPayments > 0,
      target: 'payments',
    },
    { label: lang === 'bn' ? 'মোট গ্রাহক' : 'Total Customers', value: kpis.totalCustomers },
    {
      label: lang === 'bn' ? 'সক্রিয় ফ্যাসিলিটি' : 'Active Facilities',
      value: `${kpis.availableFacilities} / 6`,
      target: 'facilities',
    },
    { label: lang === 'bn' ? 'চলমান বুকিং' : 'Active Bookings', value: kpis.activeBookings, target: 'bookings' },
    { label: lang === 'bn' ? 'আজকের খরচ' : "Today's Expenses", value: formatBdt(kpis.todayExpenses), target: 'finance' },
    {
      label: lang === 'bn' ? 'POS বিক্রি' : 'POS Items Sales',
      value: formatBdt(kpis.additionalItemsSales),
      target: 'additional_items',
      posSubTab: 'pos',
    },
    { label: lang === 'bn' ? 'সক্রিয় টুর্নামেন্ট' : 'Active Tournaments', value: kpis.upcomingTournaments },
  ];

  return (
    <div className="space-y-6">
      {/* 1. All 12 Blueprint Operational KPIs */}
      <section aria-label="Operational KPIs" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-4 tabular-nums">
        {kpiCards.map((card) => {
          const interactive = Boolean(card.target);
          const content = (
            <>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center justify-between gap-1">
                <span className="truncate">{card.label}</span>
                {interactive && (
                  <ArrowUpRight className="w-3 h-3 shrink-0 opacity-0 group-hover:opacity-100 transition-opacity text-emerald-500" />
                )}
              </div>
              <div
                className={`text-xl font-bold font-mono mt-1 tracking-tight ${
                  card.accent
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : card.warn
                      ? 'text-amber-500'
                      : 'text-zinc-900 dark:text-zinc-100'
                }`}
              >
                {card.value}
              </div>
            </>
          );

          if (interactive && card.target) {
            return (
              <button
                key={card.label}
                type="button"
                onClick={() => onNavigate(card.target!, card.posSubTab)}
                className="group text-left p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] hover:border-emerald-500/60 transition-colors"
              >
                {content}
              </button>
            );
          }

          return (
            <div
              key={card.label}
              className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]"
            >
              {content}
            </div>
          );
        })}
      </section>

      {/* 2. Primary Recharts Analytics: Daily Booking Trends & Total Facility Revenue */}
      <section className="grid grid-cols-1 xl:grid-cols-12 gap-6">
        {/* Daily Booking Trends */}
        <div className="xl:col-span-7 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-col justify-between gap-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <TrendingUp className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {lang === 'bn' ? 'দৈনিক বুকিং প্রবণতা' : 'Daily Booking Trends'}
                </h2>
              </div>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-1 tabular-nums">
                {periodTotals.total} {lang === 'bn' ? 'বুকিং' : 'bookings'} ·{' '}
                {periodTotals.avgPerDay.toFixed(1)}/day avg ·{' '}
                {periodTotals.peakCount > 0
                  ? `Peak ${periodTotals.peakCount} (${periodTotals.peakLabel})`
                  : 'No active bookings in range'}
              </p>
            </div>

            <div
              role="group"
              aria-label="Booking trend range"
              className="inline-flex items-center p-0.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-[#080C0B]"
            >
              {([7, 14, 30] as TrendRange[]).map((days) => {
                const active = range === days;
                return (
                  <button
                    key={days}
                    type="button"
                    onClick={() => setRange(days)}
                    className={`px-2.5 py-1 text-[11px] font-mono font-medium rounded-md transition-colors ${
                      active
                        ? 'bg-emerald-600 text-white'
                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                    }`}
                  >
                    {days}D
                  </button>
                );
              })}
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={dailySeries} margin={{ top: 8, right: 10, left: -18, bottom: 0 }}>
                <defs>
                  <linearGradient id="nexusBookingsFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#10b981" stopOpacity={isDark ? 0.34 : 0.24} />
                    <stop offset="95%" stopColor="#10b981" stopOpacity={0} />
                  </linearGradient>
                  <linearGradient id="nexusApprovedFill" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="5%" stopColor="#0ea5e9" stopOpacity={isDark ? 0.22 : 0.14} />
                    <stop offset="95%" stopColor="#0ea5e9" stopOpacity={0} />
                  </linearGradient>
                </defs>
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} opacity={0.65} />
                <XAxis
                  dataKey="label"
                  tick={{ fontSize: 11, fill: tickColor }}
                  tickLine={false}
                  axisLine={{ stroke: gridStroke }}
                  minTickGap={range === 30 ? 22 : 10}
                />
                <YAxis
                  allowDecimals={false}
                  tick={{ fontSize: 11, fill: tickColor }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip content={<BookingTrendTooltip />} />
                {todayLabel && (
                  <ReferenceLine
                    x={todayLabel}
                    stroke="#10b981"
                    strokeDasharray="3 3"
                    strokeOpacity={0.55}
                  />
                )}
                <Area
                  type="monotone"
                  dataKey="totalBookings"
                  name="Total Bookings"
                  stroke="#10b981"
                  strokeWidth={2}
                  fill="url(#nexusBookingsFill)"
                  activeDot={{ r: 4, fill: '#10b981', strokeWidth: 0 }}
                />
                <Area
                  type="monotone"
                  dataKey="approvedBookings"
                  name="Approved"
                  stroke="#0ea5e9"
                  strokeWidth={1.75}
                  fill="url(#nexusApprovedFill)"
                  activeDot={{ r: 3.5, fill: '#0ea5e9', strokeWidth: 0 }}
                />
              </AreaChart>
            </ResponsiveContainer>
          </div>

          <div className="pt-3 border-t border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3 text-xs tabular-nums">
            <div className="flex items-center gap-4 text-zinc-500 dark:text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-emerald-500 rounded-full" />
                Total Bookings
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="w-2.5 h-0.5 bg-sky-500 rounded-full" />
                Approved ({periodTotals.approvalRate}%)
              </span>
            </div>
            <div className="font-mono text-zinc-600 dark:text-zinc-300">
              {range}D Revenue:{' '}
              <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                {formatBdt(periodTotals.revenue)}
              </span>
            </div>
          </div>
        </div>

        {/* Total Facility Revenue */}
        <div className="xl:col-span-5 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-col justify-between gap-4">
          <div className="flex items-start justify-between gap-3">
            <div>
              <div className="flex items-center gap-2">
                <Wallet className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                <h2 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                  {lang === 'bn' ? 'মোট ফ্যাসিলিটি আয়' : 'Total Facility Revenue'}
                </h2>
              </div>
              <div className="text-2xl font-bold font-mono tracking-tight text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">
                {formatBdt(kpis.financials.totalRevenue)}
              </div>
              <p className="text-[11px] text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                Bookings {formatBdt(kpis.financials.bookingRevenueTotal)} · POS{' '}
                {formatBdt(kpis.financials.productSalesRevenue)} · Tournaments{' '}
                {formatBdt(kpis.financials.tournamentRevenue)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('reports')}
              className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-0.5 shrink-0"
            >
              Reports
              <ArrowUpRight className="w-3 h-3" />
            </button>
          </div>

          <div className="h-52 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={facilityRevenueSeries}
                margin={{ top: 6, right: 6, left: -12, bottom: 0 }}
                barCategoryGap="24%"
              >
                <CartesianGrid strokeDasharray="3 3" stroke={gridStroke} vertical={false} opacity={0.65} />
                <XAxis
                  dataKey="shortName"
                  tick={{ fontSize: 11, fill: tickColor }}
                  tickLine={false}
                  axisLine={{ stroke: gridStroke }}
                />
                <YAxis
                  tickFormatter={formatAxisBdt}
                  tick={{ fontSize: 11, fill: tickColor }}
                  tickLine={false}
                  axisLine={false}
                />
                <Tooltip
                  cursor={{ fill: isDark ? 'rgba(255,255,255,0.04)' : 'rgba(16,185,129,0.06)' }}
                  content={<FacilityRevenueTooltip />}
                />
                <Bar dataKey="revenue" radius={[6, 6, 0, 0]} maxBarSize={38}>
                  {facilityRevenueSeries.map((entry) => (
                    <Cell
                      key={entry.slug}
                      fill={
                        entry.slug === topFacilitySlug && entry.revenue > 0
                          ? '#10b981'
                          : isDark
                            ? '#059669'
                            : '#34d399'
                      }
                    />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs tabular-nums">
            {facilityRevenueSeries.map((item) => (
              <div key={item.slug} className="flex items-baseline justify-between gap-2 min-w-0">
                <span className="text-zinc-500 dark:text-zinc-400 truncate">{item.shortName}</span>
                <span className="font-mono font-medium text-zinc-900 dark:text-zinc-100 shrink-0">
                  {formatBdt(item.revenue)}
                </span>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* 3. Revenue Mix & Quick Operations */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {lang === 'bn' ? 'আয়ের উৎস ও আর্থিক সারসংক্ষেপ' : 'Revenue Streams & Net Position'}
              </h3>
              <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 tabular-nums">
                Verified Facility Bookings {formatBdt(totalFacilityBookingRevenue)} · Outstanding Due{' '}
                {formatBdt(kpis.financials.outstandingDue)}
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('finance')}
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              Ledger
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* Stacked Proportion Bar */}
          <div className="h-2.5 w-full rounded-full bg-zinc-100 dark:bg-zinc-900 overflow-hidden flex">
            {revenueStreams.total > 0 ? (
              <>
                <div
                  style={{ width: `${revenueStreams.bookingPct}%` }}
                  className="bg-emerald-500 h-full transition-all"
                  title={`Facility Bookings: ${revenueStreams.bookingPct.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${revenueStreams.posPct}%` }}
                  className="bg-sky-500 h-full transition-all"
                  title={`POS Counter Sales: ${revenueStreams.posPct.toFixed(1)}%`}
                />
                <div
                  style={{ width: `${revenueStreams.tournamentPct}%` }}
                  className="bg-amber-500 h-full transition-all"
                  title={`Tournaments: ${revenueStreams.tournamentPct.toFixed(1)}%`}
                />
              </>
            ) : (
              <div className="w-full h-full bg-zinc-200 dark:bg-zinc-800" />
            )}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1 tabular-nums">
            <div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-emerald-500" />
                Booking Revenue
              </div>
              <div className="text-base font-bold font-mono mt-1 text-zinc-900 dark:text-zinc-100">
                {formatBdt(kpis.financials.bookingRevenueTotal)}
              </div>
              <div className="text-[11px] font-mono text-zinc-500">
                {revenueStreams.bookingPct.toFixed(1)}% share
              </div>
            </div>

            <div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-sky-500" />
                POS Sales
              </div>
              <div className="text-base font-bold font-mono mt-1 text-zinc-900 dark:text-zinc-100">
                {formatBdt(kpis.financials.productSalesRevenue)}
              </div>
              <div className="text-[11px] font-mono text-zinc-500">
                Profit {formatBdt(kpis.financials.productGrossProfit)}
              </div>
            </div>

            <div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400 flex items-center gap-1.5">
                <span className="w-2 h-2 rounded-full bg-amber-500" />
                Tournaments
              </div>
              <div className="text-base font-bold font-mono mt-1 text-zinc-900 dark:text-zinc-100">
                {formatBdt(kpis.financials.tournamentRevenue)}
              </div>
              <div className="text-[11px] font-mono text-zinc-500">
                {revenueStreams.tournamentPct.toFixed(1)}% share
              </div>
            </div>

            <div>
              <div className="text-[11px] text-zinc-500 dark:text-zinc-400">Net Profit</div>
              <div
                className={`text-base font-bold font-mono mt-1 ${
                  kpis.financials.netProfit >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-red-500'
                }`}
              >
                {formatBdt(kpis.financials.netProfit)}
              </div>
              <div className="text-[11px] font-mono text-zinc-500">
                Expenses {formatBdt(kpis.financials.totalExpenses)}
              </div>
            </div>
          </div>
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4">
          <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
            {lang === 'bn' ? 'দ্রুত অপারেশন' : 'Quick Operations'}
          </h3>
          <div className="space-y-2 tabular-nums">
            <button
              type="button"
              onClick={() => onNavigate('payments')}
              className="w-full text-left px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 text-xs flex items-center justify-between transition-colors"
            >
              <span>Verify Pending Payments</span>
              <span className="font-mono font-bold text-amber-500">{kpis.pendingPayments}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('bookings')}
              className="w-full text-left px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 text-xs flex items-center justify-between transition-colors"
            >
              <span>Approve Bookings &amp; Issue Vouchers</span>
              <span className="font-mono font-bold text-emerald-500">{kpis.pendingApprovals}</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('additional_items', 'pos')}
              className="w-full text-left px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 text-xs flex items-center justify-between transition-colors"
            >
              <span>Open POS Counter Sales</span>
              <span className="font-mono text-zinc-500">Coffee / Juice</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate('facilities')}
              className="w-full text-left px-3.5 py-2.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 text-xs flex items-center justify-between transition-colors"
            >
              <span>Configure Facility Pricing &amp; Capacity</span>
              <span className="font-mono text-zinc-500">6 Sports</span>
            </button>
          </div>
        </div>
      </section>

      {/* 4. Today's Live Sessions & Recent Activity Feed */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Clock className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {lang === 'bn' ? 'আজকের লাইভ সেশন তালিকা' : "Today's Live Arena Schedule"}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('bookings')}
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              All Bookings
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-xs tabular-nums">
            {bookings
              .filter(
                (b) =>
                  b.businessDate === kpis.businessDate &&
                  b.bookingStatus !== 'cancelled' &&
                  b.bookingStatus !== 'rejected'
              )
              .sort((a, b) => a.startHour - b.startHour)
              .slice(0, 6)
              .map((b) => (
                <div key={b.id} className="py-2.5 flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <div className="font-medium text-zinc-900 dark:text-zinc-100 flex items-center gap-2">
                      <span className="font-mono text-emerald-600 dark:text-emerald-400">
                        {formatHour(b.startHour)}
                      </span>
                      <span className="capitalize truncate">{b.facilitySlug.replace('_', ' ')}</span>
                      <span className="text-zinc-500 font-mono text-[11px]">{b.bookingCode}</span>
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      {b.resourceCode} · {b.playerCount} players · {b.isGuest ? b.guestName || 'Guest' : 'Member'}
                    </div>
                  </div>
                  <div className="text-right shrink-0">
                    <div className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                      {formatBdt(b.totalAmount)}
                    </div>
                    <div
                      className={`text-[11px] font-medium capitalize ${
                        b.bookingStatus === 'approved'
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-amber-500'
                      }`}
                    >
                      {b.bookingStatus.replace('_', ' ')}
                    </div>
                  </div>
                </div>
              ))}
            {bookings.filter(
              (b) =>
                b.businessDate === kpis.businessDate &&
                b.bookingStatus !== 'cancelled' &&
                b.bookingStatus !== 'rejected'
            ).length === 0 && (
              <div className="py-6 text-center text-zinc-500">No active sessions booked for today yet.</div>
            )}
          </div>
        </div>

        <div className="lg:col-span-5 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                {lang === 'bn' ? 'সাম্প্রতিক পেমেন্ট ও POS লেনদেন' : 'Recent Payments & Counter Sales'}
              </h3>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('payments')}
              className="text-xs font-medium text-emerald-600 dark:text-emerald-400 hover:underline inline-flex items-center gap-1"
            >
              Payments
              <ArrowUpRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-zinc-100 dark:divide-zinc-800/80 text-xs tabular-nums">
            {payments.slice(0, 4).map((p) => (
              <div key={`pay-${p.id}`} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {p.paymentCode} · <span className="uppercase font-mono text-[11px]">{p.method}</span>
                  </div>
                  <div className="text-[11px] text-zinc-500 font-mono truncate">
                    {formatDate(p.businessDate)} · {p.transactionId || 'Counter Receipt'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                    +{formatBdt(p.amount)}
                  </div>
                  <div
                    className={`text-[11px] capitalize ${
                      p.status === 'verified' ? 'text-zinc-500' : 'text-amber-500 font-medium'
                    }`}
                  >
                    {p.status}
                  </div>
                </div>
              </div>
            ))}
            {sales.slice(0, 2).map((s, idx) => (
              <div key={`sale-${s.invoiceCode || idx}`} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="font-medium text-zinc-900 dark:text-zinc-100 truncate">
                    {s.invoiceCode || 'POS Sale'} · Counter
                  </div>
                  <div className="text-[11px] text-zinc-500 truncate">
                    <span className="font-mono">{formatDate(s.businessDate)}</span> · {s.customerName || 'Walk-in'}
                  </div>
                </div>
                <div className="text-right shrink-0">
                  <div className="font-mono font-semibold text-sky-600 dark:text-sky-400">
                    +{formatBdt(s.totalAmount)}
                  </div>
                  <div className="text-[11px] text-zinc-500 uppercase">{s.paymentMethod || 'POS'}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
};

export default Overview;

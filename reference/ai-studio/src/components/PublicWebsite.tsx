import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  Award,
  Calendar,
  Clock,
  Coffee,
  Copy,
  MapPin,
  Moon,
  Phone,
  RefreshCw,
  Shield,
  Sun,
  Tag,
  Trophy,
  User,
  Users,
  X,
  Globe,
  Check,
  Home,
  ShoppingBag,
} from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import { t } from '../lib/i18n.ts';
import {
  AvailabilitySlot,
  FacilityRecord,
  PlayerRequestRecord,
  PublicProduct,
  TournamentRecord,
  formatBdt,
  formatDate,
  formatHour,
} from '../types/nexus.ts';
import { BookingModal } from './BookingModal.tsx';

interface PublicDiscount {
  id: number;
  code: string;
  name: string;
  type: string;
  value: number;
  category: string;
  validUntil: string;
}

interface FacilityLiveStatus {
  slug: string;
  bookedToday: number;
  isActiveNow: boolean;
  nextBookedHour: number | null;
}

interface OverviewResponse {
  businessDate: string;
  serverTimestamp?: string;
  facilities: FacilityRecord[];
  categories: { id: number; nameEn: string; nameBn: string; slug: string }[];
  products: PublicProduct[];
  tournaments: TournamentRecord[];
  playerRequests: PlayerRequestRecord[];
  discounts?: PublicDiscount[];
  livePulse?: {
    todayBookingsCount: number;
    activeHoldsCount: number;
    openSlotsToday: number;
    facilityStatus: FacilityLiveStatus[];
  };
  settings: Record<string, Record<string, string>>;
}

interface TournamentDetail {
  tournament: TournamentRecord;
  teams: {
    id: number;
    teamName: string;
    captainName: string;
    playersJson: string[];
    played: number;
    won: number;
    drawn: number;
    lost: number;
    points: number;
  }[];
  matches: {
    id: number;
    stage: string;
    teamA: string;
    teamB: string;
    scoreA: number | null;
    scoreB: number | null;
    scheduledTime: string;
    status: string;
  }[];
}

export function PublicWebsite() {
  const { user, isStaff, setPortal, theme, toggleTheme, lang, toggleLang, signInWithGoogle, apiFetch, toast } =
    useApp();

  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [activeFacilitySlug, setActiveFacilitySlug] = useState('football');
  const [selectedDate, setSelectedDate] = useState('');
  const [slots, setSlots] = useState<AvailabilitySlot[]>([]);
  const [slotsLoading, setSlotsLoading] = useState(false);

  const [selectedShopCat, setSelectedShopCat] = useState<number | 'all'>('all');
  const [detailFacility, setDetailFacility] = useState<FacilityRecord | null>(null);
  const [bookingModalProps, setBookingModalProps] = useState<{
    open: boolean;
    facility?: string;
    resource?: string;
    date?: string;
    hour?: number;
    tab?: 'book' | 'track';
  }>({ open: false });

  // Tournament modal & registration
  const [activeTournament, setActiveTournament] = useState<TournamentDetail | null>(null);
  const [regTeamName, setRegTeamName] = useState('');
  const [regCaptain, setRegCaptain] = useState('');
  const [regMobile, setRegMobile] = useState('');
  const [regPlayers, setRegPlayers] = useState('');

  // New Player Request modal
  const [showRequestForm, setShowRequestForm] = useState(false);
  const [reqSport, setReqSport] = useState('Football');
  const [reqCount, setReqCount] = useState(2);
  const [reqDate, setReqDate] = useState('');
  const [reqTime, setReqTime] = useState('8:00 PM – 9:00 PM');
  const [reqLevel, setReqLevel] = useState('Intermediate');
  const [reqContact, setReqContact] = useState('');
  const [reqDesc, setReqDesc] = useState('');

  const [nowClock, setNowClock] = useState(() =>
    new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [copiedCode, setCopiedCode] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNowClock(
        new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const data = await apiFetch<OverviewResponse>('/api/public/overview');
      setOverview(data);
      setSelectedDate((prev) => prev || data.businessDate);
      setReqDate((prev) => prev || data.businessDate);
    } catch (error) {
      console.error(error);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  const loadAvailability = useCallback(async () => {
    if (!selectedDate) return;
    setSlotsLoading(true);
    try {
      const data = await apiFetch<{ slots: AvailabilitySlot[] }>(
        `/api/public/availability?facility=${encodeURIComponent(activeFacilitySlug)}&date=${encodeURIComponent(selectedDate)}`
      );
      setSlots(data.slots);
    } catch {
      setSlots([]);
    } finally {
      setSlotsLoading(false);
    }
  }, [activeFacilitySlug, selectedDate, apiFetch]);

  useEffect(() => {
    loadAvailability();
  }, [loadAvailability]);

  // Visibility-aware live refresh with randomized jitter (28s–38s) to avoid synchronized bursts at scale
  useEffect(() => {
    let timerId: number | undefined;

    const scheduleNext = () => {
      const jitterMs = 28000 + Math.floor(Math.random() * 10000);
      timerId = window.setTimeout(() => {
        if (document.visibilityState === 'visible') {
          loadOverview();
          loadAvailability();
        }
        scheduleNext();
      }, jitterMs);
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        loadOverview();
        loadAvailability();
      }
    };

    scheduleNext();
    document.addEventListener('visibilitychange', handleVisibility);
    return () => {
      if (timerId !== undefined) window.clearTimeout(timerId);
      document.removeEventListener('visibilitychange', handleVisibility);
    };
  }, [loadOverview, loadAvailability]);

  const handleCopyCoupon = (code: string) => {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(code).catch(() => {});
    }
    setCopiedCode(code);
    toast(`Coupon code ${code} copied`, 'success');
    window.setTimeout(() => setCopiedCode((prev) => (prev === code ? null : prev)), 2500);
  };

  const openTournamentDetail = async (id: number) => {
    try {
      const data = await apiFetch<TournamentDetail>(`/api/public/tournaments/${id}`);
      setActiveTournament(data);
    } catch {
      toast('Failed to load tournament details', 'error');
    }
  };

  const handleRegisterTeam = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeTournament) return;
    if (!user) {
      await signInWithGoogle();
      return;
    }
    try {
      const players = regPlayers
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      await apiFetch(`/api/tournaments/${activeTournament.tournament.id}/register`, {
        method: 'POST',
        body: JSON.stringify({
          teamName: regTeamName,
          captainName: regCaptain || user.fullName,
          captainMobile: regMobile || user.mobile || '01700000000',
          players: players.length > 0 ? players : [regCaptain || user.fullName],
        }),
      });
      toast('Team registered for tournament!', 'success');
      setRegTeamName('');
      setRegPlayers('');
      openTournamentDetail(activeTournament.tournament.id);
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Registration failed', 'error');
    }
  };

  const handleJoinPlayerRequest = async (id: number) => {
    if (!user) {
      await signInWithGoogle();
      return;
    }
    try {
      await apiFetch(`/api/community/requests/${id}/join`, { method: 'POST' });
      toast('You joined the match squad!', 'success');
      loadOverview();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Could not join request', 'error');
    }
  };

  const handleCreatePlayerRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      await signInWithGoogle();
      return;
    }
    try {
      await apiFetch('/api/community/requests', {
        method: 'POST',
        body: JSON.stringify({
          sportName: reqSport,
          requiredPlayers: Number(reqCount),
          playDate: reqDate,
          playTime: reqTime,
          playingLevel: reqLevel,
          location: 'NEXUS 7 Arena',
          contactInfo: reqContact,
          description: reqDesc,
        }),
      });
      toast('Player request published to community!', 'success');
      setShowRequestForm(false);
      setReqDesc('');
      loadOverview();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to publish request', 'error');
    }
  };

  const facilities = overview?.facilities || [];
  const filteredProducts = (overview?.products || []).filter(
    (p) => selectedShopCat === 'all' || p.categoryId === selectedShopCat
  );
  const contact = overview?.settings?.contact_info || {};
  const paymentAccounts = overview?.settings?.payment_accounts || {};

  return (
    <div className="min-h-screen bg-[#F8FAF9] dark:bg-[#080C0B] text-zinc-900 dark:text-zinc-100 pb-20 md:pb-0">
      {/* STRICT 3-ZONE TOP BAR CONTRACT: Brand — 5 single-line nav links — 1 primary CTA */}
      <header className="sticky top-0 z-40 bg-[#F8FAF9]/90 dark:bg-[#080C0B]/90 backdrop-blur-md border-b border-zinc-200/80 dark:border-zinc-800/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="text-xl font-bold font-display tracking-tight text-zinc-900 dark:text-white whitespace-nowrap shrink-0"
          >
            NEXUS 7
          </a>

          <nav className="hidden md:flex items-center gap-7 text-sm font-medium text-zinc-600 dark:text-zinc-400">
            <a href="#facilities" className="hover:text-zinc-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'navFacilities')}
            </a>
            <a href="#availability" className="hover:text-zinc-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'navAvailability')}
            </a>
            <a href="#tournaments" className="hover:text-zinc-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'navTournaments')}
            </a>
            <a href="#community" className="hover:text-zinc-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'navCommunity')}
            </a>
            <a href="#shop" className="hover:text-zinc-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0">
              {t(lang, 'navShop')}
            </a>
          </nav>

          <button
            onClick={() => setBookingModalProps({ open: true, tab: 'book' })}
            className="px-4 py-2 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap shrink-0"
          >
            {t(lang, 'bookNow')}
          </button>
        </div>
      </header>

      {/* HERO SECTION */}
      <section id="top" className="relative overflow-hidden border-b border-zinc-200 dark:border-zinc-800/80">
        <div className="relative min-h-[540px] lg:min-h-[600px] flex items-end">
          <img
            src="/src/assets/images/hero_nexus7_arena_1795873839593.jpg"
            alt="NEXUS 7 floodlit multi-sport turf arena at twilight"
            referrerPolicy="no-referrer"
            className="absolute inset-0 w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-[#080C0B] via-[#080C0B]/65 to-[#080C0B]/25" />

          <div className="relative z-10 max-w-7xl mx-auto w-full px-4 sm:px-6 pt-24 pb-12 sm:pb-16">
            <div className="max-w-2xl space-y-5">
              <p className="text-sm font-medium text-emerald-400 tracking-wide">
                {t(lang, 'tagline')} · {t(lang, 'operatingHours')}
              </p>
              <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold font-display tracking-tight text-white leading-[1.08] text-balance">
                {t(lang, 'heroTitle')}
              </h1>
              <p className="text-base sm:text-lg text-zinc-300 leading-relaxed max-w-xl">
                {t(lang, 'heroSubtitle')}
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  onClick={() => setBookingModalProps({ open: true, tab: 'book' })}
                  className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold rounded-lg bg-emerald-500 hover:bg-emerald-400 text-zinc-950 transition-colors whitespace-nowrap"
                >
                  {t(lang, 'bookNow')}
                  <ArrowRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => setBookingModalProps({ open: true, tab: 'track' })}
                  className="px-5 py-3 text-sm font-medium rounded-lg bg-white/10 hover:bg-white/15 backdrop-blur-md border border-white/20 text-white transition-colors whitespace-nowrap"
                >
                  {t(lang, 'guestTrack')}
                </button>
              </div>
            </div>
          </div>
        </div>

        {/* Workspace Portal & Preferences Bar (Placed below Hero per Top Bar Contract) */}
        <div className="bg-white dark:bg-[#0D1311] border-t border-zinc-200 dark:border-zinc-800/80">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs sm:text-sm text-zinc-600 dark:text-zinc-400 tabular-nums">
              <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">
                {nowClock}
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-mono text-zinc-900 dark:text-zinc-100">
                  {overview?.livePulse?.todayBookingsCount ?? 0}
                </strong>{' '}
                Bookings Today
              </span>
              <span aria-hidden="true">·</span>
              <span>
                <strong className="font-mono text-zinc-900 dark:text-zinc-100">
                  {overview?.livePulse?.openSlotsToday ?? 0}
                </strong>{' '}
                Open Slots Today
              </span>
              <span aria-hidden="true" className="hidden sm:inline">·</span>
              <span className="hidden sm:inline">21h Daily (6 AM – 3 AM)</span>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {user ? (
                <>
                  <button
                    onClick={() => setPortal('customer')}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500/60 transition-colors whitespace-nowrap"
                  >
                    <User className="w-3.5 h-3.5 text-emerald-500" />
                    {t(lang, 'customerPanel')}
                  </button>
                  {isStaff && (
                    <button
                      onClick={() => setPortal('admin')}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-zinc-900 dark:bg-emerald-600/20 text-white dark:text-emerald-300 border border-zinc-800 dark:border-emerald-500/40 hover:opacity-90 transition-opacity whitespace-nowrap"
                    >
                      <Shield className="w-3.5 h-3.5" />
                      {t(lang, 'adminPanel')}
                    </button>
                  )}
                </>
              ) : (
                <button
                  onClick={signInWithGoogle}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 transition-colors whitespace-nowrap"
                >
                  <User className="w-3.5 h-3.5" />
                  {t(lang, 'signIn')} (Customer / Admin)
                </button>
              )}

              <button
                onClick={toggleLang}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors whitespace-nowrap"
                title="Switch English / Bangla"
              >
                <Globe className="w-3.5 h-3.5" />
                {lang === 'en' ? 'বাংলা' : 'English'}
              </button>

              <button
                onClick={toggleTheme}
                aria-label="Toggle Light/Dark theme"
                className="p-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-900 transition-colors"
              >
                {theme === 'dark' ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4 text-zinc-700" />}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* SIX FACILITIES SHOWCASE (Asymmetric Bento Grid) */}
      <section id="facilities" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
          <div className="space-y-2 max-w-xl">
            <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tracking-wide">
              01. Arena Facilities
            </p>
            <h2 className="text-3xl sm:text-4xl font-bold font-display tracking-tight text-balance">
              Six Dedicated Experiences Under One Roof
            </h2>
          </div>
          <p className="text-sm text-zinc-600 dark:text-zinc-400 max-w-md">
            Football, Box Cricket, and twin Mini Bar zones share our floodlit main turf with real-time conflict protection, alongside our open Swimming Pool, indoor Badminton Court, and twin 8-Ball Pool tables.
          </p>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
            {[1, 2, 3, 4, 5, 6].map((n) => (
              <div key={n} className="h-72 rounded-xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-6 gap-6">
            {facilities.map((fac, idx) => {
              const spanClass = idx < 2 ? 'md:col-span-3' : 'md:col-span-2';
              return (
                <article
                  key={fac.slug}
                  className={`${spanClass} group rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#101614] flex flex-col transition-colors hover:border-emerald-500/50`}
                >
                  <div className="relative aspect-[16/10] overflow-hidden bg-zinc-900">
                    <img
                      src={fac.imageUrl}
                      alt={fac.nameEn}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-black/75 via-black/15 to-transparent" />
                    <div className="absolute bottom-3 left-4 right-4 flex items-end justify-between text-white">
                      <div>
                        <h3 className="text-lg font-bold font-display">
                          {lang === 'bn' ? fac.nameBn : fac.nameEn}
                        </h3>
                        <p className="text-xs text-zinc-300 font-mono tabular-nums">
                          {t(lang, 'normalRate')} {formatBdt(fac.normalPrice)}/hr · {t(lang, 'peakRate')} {formatBdt(fac.peakPrice)}/hr
                        </p>
                      </div>
                    </div>
                  </div>
                  <div className="p-5 flex-1 flex flex-col justify-between space-y-4">
                    <div className="space-y-2">
                      <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed line-clamp-2">
                        {lang === 'bn' ? fac.descriptionBn : fac.descriptionEn}
                      </p>
                      <div className="text-xs text-zinc-500 dark:text-zinc-400 font-mono tabular-nums">
                        {fac.isExclusive ? 'Exclusive Slot' : `Capacity: ${fac.capacity} / session`} · Peak {formatHour(fac.peakStartHour)} – {formatHour(fac.peakEndHour)}
                      </div>
                    </div>
                    <div className="flex items-center justify-between pt-3 border-t border-zinc-100 dark:border-zinc-800/80">
                      <button
                        onClick={() => setDetailFacility(fac)}
                        className="text-xs font-medium text-zinc-700 dark:text-zinc-300 hover:text-emerald-500 transition-colors"
                      >
                        View Rules & Details
                      </button>
                      <button
                        onClick={() =>
                          setBookingModalProps({ open: true, facility: fac.slug, date: selectedDate, tab: 'book' })
                        }
                        className="px-3.5 py-1.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap"
                      >
                        {t(lang, 'bookNow')}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      {/* LIVE PUBLIC AVAILABILITY MATRIX */}
      <section
        id="availability"
        className="border-y border-zinc-200 dark:border-zinc-800/80 bg-white/70 dark:bg-[#0C110F]"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-8">
          <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tracking-wide">
                02. Real-Time Slot Engine
              </p>
              <h2 className="text-3xl font-bold font-display tracking-tight">{t(lang, 'liveAvailability')}</h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Check open slots across our 21-hour Business Day (6:00 AM – 3:00 AM next day). No account needed to browse.
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <div className="flex items-center gap-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                <Calendar className="w-4 h-4 text-emerald-500" />
                <span className="text-xs font-mono font-semibold text-emerald-600 dark:text-emerald-400 tabular-nums">
                  {formatDate(selectedDate)}
                </span>
                <input
                  type="date"
                  value={selectedDate}
                  onChange={(e) => setSelectedDate(e.target.value)}
                  aria-label="Select business date"
                  className="text-xs font-mono bg-transparent text-zinc-500 focus:outline-none w-32"
                />
              </div>
              <button
                type="button"
                onClick={() => {
                  loadOverview();
                  loadAvailability();
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] hover:border-emerald-500 transition-colors"
                title="Refresh live slot grid"
              >
                <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 ${slotsLoading ? 'animate-spin' : ''}`} />
                Sync
              </button>
            </div>
          </div>

          {/* Real-Time 6-Arena Live Status Strip */}
          {overview?.livePulse && facilities.length > 0 && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 tabular-nums">
              {facilities.map((fac) => {
                const st = overview.livePulse?.facilityStatus.find((s) => s.slug === fac.slug);
                const selected = activeFacilitySlug === fac.slug;
                return (
                  <button
                    key={fac.slug}
                    type="button"
                    onClick={() => setActiveFacilitySlug(fac.slug)}
                    className={`text-left p-3.5 rounded-xl border transition-colors ${
                      selected
                        ? 'border-emerald-500 bg-emerald-500/5 dark:bg-emerald-500/10'
                        : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] hover:border-emerald-500/50'
                    }`}
                  >
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100 truncate">
                      {lang === 'bn' ? fac.nameBn : fac.nameEn}
                    </div>
                    <div
                      className={`text-[11px] font-medium mt-1 ${
                        st?.isActiveNow
                          ? 'text-amber-600 dark:text-amber-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {st?.isActiveNow ? 'In Session Now' : 'Available Now'}
                    </div>
                    <div className="text-[11px] font-mono text-zinc-500 mt-1">
                      {st?.bookedToday ?? 0} booked ·{' '}
                      {st?.nextBookedHour !== null && st?.nextBookedHour !== undefined
                        ? `Next ${formatHour(st.nextBookedHour)}`
                        : 'Open tonight'}
                    </div>
                  </button>
                );
              })}
            </div>
          )}

          {/* Interactive Facility Filter Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 p-1.5 rounded-xl bg-zinc-100 dark:bg-zinc-900/90 border border-zinc-200/70 dark:border-zinc-800 w-fit">
            {facilities.map((f) => (
              <button
                key={f.slug}
                onClick={() => setActiveFacilitySlug(f.slug)}
                className={`px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  activeFacilitySlug === f.slug
                    ? 'bg-emerald-600 text-white shadow-sm'
                    : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white'
                }`}
              >
                {lang === 'bn' ? f.nameBn : f.nameEn}
              </button>
            ))}
          </div>

          {/* Legend (Clean text, no static pills) */}
          <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs text-zinc-600 dark:text-zinc-400">
            <span className="font-medium text-emerald-600 dark:text-emerald-400">Available — Click to Book</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-amber-600 dark:text-amber-400">15-Min Hold / Pending Verification</span>
            <span aria-hidden="true">·</span>
            <span className="font-medium text-red-600 dark:text-red-400">Booked / Turf Conflict</span>
            <span aria-hidden="true">·</span>
            <span>Peak Hours highlighted in bold rate</span>
          </div>

          {/* 21-Hour Slot Grid */}
          {slotsLoading ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-7 gap-3">
              {Array.from({ length: 14 }).map((_, i) => (
                <div key={i} className="h-24 rounded-lg bg-zinc-200/60 dark:bg-zinc-900 animate-pulse" />
              ))}
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-7 gap-3">
              {slots.map((slot) => (
                <div
                  key={slot.hour}
                  className="p-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#101614] space-y-2.5 flex flex-col justify-between"
                >
                  <div>
                    <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                      <span className="font-semibold text-zinc-900 dark:text-zinc-100">{slot.label}</span>
                      <span className={slot.isPeak ? 'font-semibold text-emerald-600 dark:text-emerald-400' : 'text-zinc-500'}>
                        {formatBdt(slot.price)}
                      </span>
                    </div>
                    <div className="text-[11px] text-zinc-500 mt-0.5">
                      {slot.isPeak ? 'Peak Hour' : 'Normal Hour'}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    {slot.resources.map((res) => {
                      const isOpen = res.status === 'available';
                      const isHold = res.status === 'temporary_hold' || res.status === 'pending_verification';
                      const statusLabel = isOpen
                        ? res.capacity > 1
                          ? `Open (${res.capacity - res.bookedCount}/${res.capacity})`
                          : t(lang, 'available')
                        : res.status === 'temporary_hold'
                          ? t(lang, 'temporaryHold')
                          : res.status === 'pending_verification'
                            ? t(lang, 'pendingVerification')
                            : res.status === 'maintenance'
                              ? t(lang, 'maintenance')
                              : t(lang, 'booked');

                      return (
                        <button
                          key={res.resourceCode}
                          disabled={!isOpen}
                          onClick={() =>
                            setBookingModalProps({
                              open: true,
                              facility: activeFacilitySlug,
                              resource: res.resourceCode,
                              date: selectedDate,
                              hour: slot.hour,
                              tab: 'book',
                            })
                          }
                          className={`w-full text-left px-2.5 py-1.5 rounded-lg text-xs border transition-colors ${
                            isOpen
                              ? 'border-emerald-500/30 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300 cursor-pointer'
                              : isHold
                                ? 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300 cursor-not-allowed'
                                : 'border-zinc-200 dark:border-zinc-800 bg-zinc-100 dark:bg-zinc-900/70 text-zinc-400 cursor-not-allowed'
                          }`}
                        >
                          <div className="font-medium truncate">{lang === 'bn' ? res.resourceNameBn : res.resourceNameEn}</div>
                          <div className="text-[11px] opacity-90">{statusLabel}</div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* SHOP & REFRESHMENTS (Live Admin Inventory Sync) */}
      <section id="shop" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-10">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          <div className="lg:col-span-5 relative rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 min-h-[280px]">
            <img
              src="/src/assets/images/facility_coffee_juice_bar_1795873842689.jpg"
              alt="NEXUS 7 Coffee Station and Cold-Pressed Juice Bar"
              referrerPolicy="no-referrer"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/30 to-transparent" />
            <div className="absolute bottom-5 left-5 right-5 text-white space-y-1.5">
              <p className="text-xs font-medium text-emerald-400">Coffee Station · Juice Bar · Sports Fuel</p>
              <h2 className="text-2xl font-bold font-display">{t(lang, 'shopRefreshments')}</h2>
              <p className="text-xs text-zinc-300">
                Live availability synced directly with our counter POS. Available for instant counter purchase during your session.
              </p>
            </div>
          </div>

          <div className="lg:col-span-7 flex flex-col justify-between space-y-6">
            <div className="flex flex-wrap items-center gap-1.5 p-1 bg-zinc-100 dark:bg-zinc-900 rounded-lg w-fit">
              <button
                onClick={() => setSelectedShopCat('all')}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
                  selectedShopCat === 'all'
                    ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                    : 'text-zinc-600 dark:text-zinc-400'
                }`}
              >
                All Items
              </button>
              {(overview?.categories || []).map((c) => (
                <button
                  key={c.id}
                  onClick={() => setSelectedShopCat(c.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    selectedShopCat === c.id
                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                      : 'text-zinc-600 dark:text-zinc-400'
                  }`}
                >
                  {lang === 'bn' ? c.nameBn : c.nameEn}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {filteredProducts.map((prod) => (
                <div
                  key={prod.id}
                  className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800/90 bg-white dark:bg-[#101614] flex flex-col justify-between gap-3"
                >
                  <div className="space-y-1">
                    <div className="flex items-start justify-between gap-3">
                      <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                        {lang === 'bn' ? prod.nameBn : prod.nameEn}
                      </h3>
                      <span className="font-mono text-sm font-bold tabular-nums text-emerald-600 dark:text-emerald-400 shrink-0">
                        {formatBdt(prod.sellingPrice)}
                      </span>
                    </div>
                    <div className="text-xs text-zinc-500">
                      {lang === 'bn' ? prod.categoryNameBn : prod.categoryNameEn} · per {prod.unit}
                    </div>
                    <p className="text-xs text-zinc-600 dark:text-zinc-400 pt-1 line-clamp-2">
                      {prod.description}
                    </p>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-zinc-100 dark:border-zinc-800/80 text-xs">
                    <span
                      className={
                        prod.availabilityStatus === 'sold_out' || prod.availabilityStatus === 'temporarily_unavailable'
                          ? 'font-semibold text-red-600 dark:text-red-400'
                          : prod.availabilityStatus === 'low_stock'
                            ? 'font-medium text-amber-600 dark:text-amber-400'
                            : 'font-medium text-emerald-600 dark:text-emerald-400'
                      }
                    >
                      {prod.availabilityStatus === 'sold_out'
                        ? 'Sold Out'
                        : prod.availabilityStatus === 'low_stock'
                          ? 'Low Stock'
                          : prod.availabilityStatus === 'temporarily_unavailable'
                            ? 'Temporarily Unavailable'
                            : 'Available at Counter'}
                    </span>
                    <Coffee className="w-3.5 h-3.5 text-zinc-400" />
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* TOURNAMENTS & PLAYER COMMUNITY */}
      <section
        id="tournaments"
        className="border-t border-zinc-200 dark:border-zinc-800/80 bg-white/70 dark:bg-[#0C110F]"
      >
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-16">
          {/* Tournaments */}
          <div className="space-y-8">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tracking-wide">
                  04. Competitive Leagues
                </p>
                <h2 className="text-3xl font-bold font-display tracking-tight">{t(lang, 'upcomingTournaments')}</h2>
              </div>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Inspect fixtures, points tables, and register your squad directly.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {(overview?.tournaments || []).map((tur) => (
                <div
                  key={tur.id}
                  className="p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-col justify-between space-y-5"
                >
                  <div className="space-y-2.5">
                    <div className="flex items-center justify-between text-xs text-zinc-500 font-mono">
                      <span>{tur.sportCategory}</span>
                      <span className="text-emerald-600 dark:text-emerald-400 font-medium capitalize">
                        {tur.status.replace('_', ' ')}
                      </span>
                    </div>
                    <h3 className="text-lg font-bold font-display">{tur.name}</h3>
                    <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed">
                      {tur.description}
                    </p>
                  </div>

                  <div className="space-y-4">
                    <div className="grid grid-cols-2 gap-3 pt-3 border-t border-zinc-100 dark:border-zinc-800 text-xs font-mono tabular-nums">
                      <div>
                        <span className="text-zinc-500 block">Prize Pool</span>
                        <span className="text-sm font-bold text-zinc-900 dark:text-white">{formatBdt(tur.prizeMoney)}</span>
                      </div>
                      <div>
                        <span className="text-zinc-500 block">Entry Fee</span>
                        <span className="text-sm font-semibold">{formatBdt(tur.registrationFee)}</span>
                      </div>
                      <div className="col-span-2 text-zinc-500 font-mono tabular-nums">
                        {formatDate(tur.startDate)} – {formatDate(tur.endDate)} · Max {tur.maxTeams} Teams
                      </div>
                    </div>

                    <button
                      onClick={() => openTournamentDetail(tur.id)}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-medium rounded-lg border border-emerald-600/50 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-600 hover:text-white transition-colors"
                    >
                      <Trophy className="w-3.5 h-3.5" />
                      Fixtures, Standings & Team Entry
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Player Community */}
          <div id="community" className="space-y-8 pt-6 border-t border-zinc-200 dark:border-zinc-800/80">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
              <div className="space-y-2">
                <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tracking-wide">
                  05. Find Teammates
                </p>
                <h2 className="text-3xl font-bold font-display tracking-tight">{t(lang, 'playerCommunity')}</h2>
                <p className="text-sm text-zinc-600 dark:text-zinc-400">
                  Short on players for tonight&apos;s match? Browse open requests freely or sign in to post and join squads.
                </p>
              </div>
              <button
                onClick={() => (user ? setShowRequestForm(true) : signInWithGoogle())}
                className="px-4 py-2.5 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors whitespace-nowrap self-start sm:self-auto"
              >
                Post Player Request
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {(overview?.playerRequests || []).map((req) => {
                const joined = Array.isArray(req.joinedPlayersJson) ? req.joinedPlayersJson : [];
                const spotsLeft = Math.max(0, req.requiredPlayers - joined.length);
                return (
                  <div
                    key={req.id}
                    className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-col justify-between space-y-4"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-xs text-zinc-500">
                        <span className="font-semibold text-emerald-600 dark:text-emerald-400">{req.sportName}</span>
                        <span className="font-mono tabular-nums">{formatDate(req.playDate)} · {req.playTime}</span>
                      </div>
                      <h3 className="font-semibold text-base">
                        Need {spotsLeft} more player{spotsLeft === 1 ? '' : 's'} ({req.playingLevel})
                      </h3>
                      <p className="text-sm text-zinc-600 dark:text-zinc-400">{req.description}</p>
                    </div>
                    <div className="space-y-3 pt-3 border-t border-zinc-100 dark:border-zinc-800 text-xs">
                      <div className="flex items-center justify-between text-zinc-500">
                        <span>Host: {req.creatorName}</span>
                        <span className="font-mono">{req.contactInfo}</span>
                      </div>
                      <button
                        onClick={() => handleJoinPlayerRequest(req.id)}
                        disabled={spotsLeft === 0}
                        className="w-full inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-emerald-500 hover:text-emerald-600 dark:hover:text-emerald-400 font-medium transition-colors disabled:opacity-50"
                      >
                        <Users className="w-3.5 h-3.5" />
                        {spotsLeft === 0 ? 'Squad Full' : `Join Match (${joined.length}/${req.requiredPlayers})`}
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* ACTIVE OFFERS, PROMO COUPONS & LOYALTY REWARDS */}
      <section id="offers" className="max-w-7xl mx-auto px-4 sm:px-6 py-16 sm:py-20 space-y-12">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-start">
          {/* Active Promo Coupons */}
          <div className="lg:col-span-7 space-y-6">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-emerald-600 dark:text-emerald-400 tracking-wide">
                06. Offers &amp; Promo Codes
              </p>
              <h2 className="text-3xl font-bold font-display tracking-tight">
                {lang === 'bn' ? 'সক্রিয় ডিসকাউন্ট ও প্রোমো কোড' : 'Active Arena Offers'}
              </h2>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">
                Apply any verified NEXUS 7 coupon directly during checkout for instant booking savings.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {(overview?.discounts || []).map((offer) => (
                <div
                  key={offer.id}
                  className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-col justify-between gap-4"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 font-mono font-bold text-emerald-600 dark:text-emerald-400">
                        <Tag className="w-3.5 h-3.5" />
                        {offer.code}
                      </span>
                      <span className="font-mono font-semibold text-zinc-900 dark:text-zinc-100">
                        {offer.type === 'percentage' ? `${offer.value}% OFF` : `${formatBdt(offer.value)} OFF`}
                      </span>
                    </div>
                    <h3 className="font-semibold text-sm text-zinc-900 dark:text-zinc-100">
                      {offer.name}
                    </h3>
                    <p className="text-xs text-zinc-500 capitalize">
                      Category: {offer.category} · Valid until <span className="font-mono tabular-nums">{formatDate(offer.validUntil)}</span>
                    </p>
                  </div>

                  <div className="flex items-center gap-2 pt-3 border-t border-zinc-100 dark:border-zinc-800">
                    <button
                      type="button"
                      onClick={() => handleCopyCoupon(offer.code)}
                      className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
                    >
                      {copiedCode === offer.code ? <Check className="w-3.5 h-3.5 text-emerald-500" /> : <Copy className="w-3.5 h-3.5" />}
                      {copiedCode === offer.code ? 'Copied' : 'Copy Code'}
                    </button>
                    <button
                      type="button"
                      onClick={() => setBookingModalProps({ open: true, date: selectedDate, tab: 'book' })}
                      className="px-3.5 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                    >
                      Use Now
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Loyalty & Recurring Membership Tiers */}
          <div className="lg:col-span-5 p-6 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-5">
            <div className="space-y-1.5">
              <div className="flex items-center gap-2 text-emerald-600 dark:text-emerald-400 text-xs font-semibold">
                <Award className="w-4 h-4" />
                NEXUS 7 Loyalty &amp; Recurring Passes
              </div>
              <h3 className="text-xl font-bold font-display">Earn Points on Every Session</h3>
              <p className="text-xs text-zinc-600 dark:text-zinc-400 leading-relaxed">
                Signed-in athletes earn loyalty points automatically on every approved booking, unlock recurring weekly slot locks, and access instant QR gate vouchers.
              </p>
            </div>

            <div className="space-y-3 text-xs tabular-nums">
              {[
                { tier: 'Bronze Member', req: '0+ pts', perk: 'Instant QR vouchers · Booking history · Community match join' },
                { tier: 'Silver Squad', req: '250+ pts', perk: 'Weekly recurring slot priority · Off-peak bundle discounts' },
                { tier: 'Gold Captain', req: '500+ pts', perk: 'Priority tournament invites · Complimentary Mini Bar drink voucher' },
              ].map((row) => (
                <div key={row.tier} className="p-3.5 rounded-lg border border-zinc-200 dark:border-zinc-800/90 space-y-1">
                  <div className="flex items-center justify-between font-semibold text-zinc-900 dark:text-zinc-100">
                    <span>{row.tier}</span>
                    <span className="font-mono text-emerald-600 dark:text-emerald-400">{row.req}</span>
                  </div>
                  <p className="text-zinc-500 dark:text-zinc-400">{row.perk}</p>
                </div>
              ))}
            </div>

            <button
              type="button"
              onClick={() => (user ? setPortal('customer') : signInWithGoogle())}
              className="w-full py-2.5 text-xs font-semibold rounded-lg bg-zinc-900 dark:bg-emerald-600 hover:opacity-90 text-white transition-opacity"
            >
              {user ? 'Open My Loyalty & Bookings Portal' : 'Sign In to Activate Rewards'}
            </button>
          </div>
        </div>
      </section>

      {/* CONTACT & LOCATION + QUIET FOOTER */}
      <footer className="border-t border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#080C0B]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-16 grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-5 space-y-4">
            <div className="text-2xl font-bold font-display">NEXUS 7</div>
            <p className="text-sm text-zinc-600 dark:text-zinc-400 leading-relaxed max-w-sm">
              One Platform. Multiple Experiences. Complete Management. Serving athletes and recreational players 21 hours daily.
            </p>
            <div className="space-y-2.5 pt-2 text-sm text-zinc-600 dark:text-zinc-300">
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-emerald-500 mt-0.5 shrink-0" />
                <span>{lang === 'bn' ? contact.addressBn || contact.addressEn : contact.addressEn}</span>
              </div>
              <div className="flex items-center gap-2.5 font-mono text-xs">
                <Phone className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>{contact.phone || '+880 1700-777007'} · {contact.email || 'hello@nexus7arena.com'}</span>
              </div>
              <div className="flex items-center gap-2.5 text-xs">
                <Clock className="w-4 h-4 text-emerald-500 shrink-0" />
                <span>{t(lang, 'operatingHours')}</span>
              </div>
            </div>
          </div>

          <div className="lg:col-span-7 rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 h-60 bg-zinc-100 dark:bg-zinc-900">
            <iframe
              title="NEXUS 7 Arena Location Map"
              src={
                typeof contact.mapEmbedUrl === 'string' &&
                (contact.mapEmbedUrl.startsWith('https://maps.google.com/') ||
                  contact.mapEmbedUrl.startsWith('https://www.google.com/maps/'))
                  ? contact.mapEmbedUrl
                  : 'https://maps.google.com/maps?q=Uttara,Dhaka&t=&z=14&ie=UTF8&iwloc=&output=embed'
              }
              className="w-full h-full border-0 grayscale contrast-110 opacity-90"
              loading="lazy"
            />
          </div>
        </div>

        <div className="border-t border-zinc-200 dark:border-zinc-800/80 py-5 px-4 sm:px-6">
          <div className="max-w-7xl mx-auto flex flex-wrap items-center justify-between gap-4 text-xs text-zinc-500">
            <span>© {new Date().getFullYear()} NEXUS 7 Multi-Sport Arena. All rights reserved.</span>
            <div className="flex items-center gap-5">
              <button onClick={() => setBookingModalProps({ open: true, tab: 'track' })} className="hover:text-emerald-500">
                {t(lang, 'guestTrack')}
              </button>
              <button onClick={() => (user ? setPortal('customer') : signInWithGoogle())} className="hover:text-emerald-500">
                {t(lang, 'customerPanel')}
              </button>
              <button onClick={() => (isStaff ? setPortal('admin') : signInWithGoogle())} className="hover:text-emerald-500">
                {t(lang, 'adminPanel')}
              </button>
            </div>
          </div>
        </div>
      </footer>

      {/* MOBILE BOTTOM NAVIGATION BAR (Blueprint Page 6: Book Now prominently centered, <=56px) */}
      <nav className="md:hidden fixed bottom-0 inset-x-0 z-40 h-14 bg-white/95 dark:bg-[#0D1311]/95 backdrop-blur-md border-t border-zinc-200 dark:border-zinc-800 px-2 flex items-center justify-around">
        <a href="#top" className="flex flex-col items-center gap-0.5 text-[10px] text-zinc-600 dark:text-zinc-400">
          <Home className="w-4 h-4" />
          <span>Home</span>
        </a>
        <a href="#availability" className="flex flex-col items-center gap-0.5 text-[10px] text-zinc-600 dark:text-zinc-400">
          <Calendar className="w-4 h-4" />
          <span>Slots</span>
        </a>
        <button
          onClick={() => setBookingModalProps({ open: true, tab: 'book' })}
          className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white shadow-md whitespace-nowrap"
        >
          {t(lang, 'bookNow')}
        </button>
        <a href="#shop" className="flex flex-col items-center gap-0.5 text-[10px] text-zinc-600 dark:text-zinc-400">
          <ShoppingBag className="w-4 h-4" />
          <span>Shop</span>
        </a>
        <button
          onClick={() => (user ? setPortal(isStaff ? 'admin' : 'customer') : signInWithGoogle())}
          className="flex flex-col items-center gap-0.5 text-[10px] text-zinc-600 dark:text-zinc-400"
        >
          <User className="w-4 h-4" />
          <span>Portal</span>
        </button>
      </nav>

      {/* FACILITY DETAILS MODAL */}
      {detailFacility && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-xl bg-white dark:bg-[#101614] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-2xl my-auto">
            <div className="relative h-56">
              <img
                src={detailFacility.imageUrl}
                alt={detailFacility.nameEn}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-black/80 via-black/20 to-transparent" />
              <button
                onClick={() => setDetailFacility(null)}
                aria-label="Close details"
                className="absolute top-3 right-3 p-2 rounded-lg bg-black/50 text-white hover:bg-black/70"
              >
                <X className="w-4 h-4" />
              </button>
              <div className="absolute bottom-4 left-5 text-white">
                <h3 className="text-2xl font-bold font-display">
                  {lang === 'bn' ? detailFacility.nameBn : detailFacility.nameEn}
                </h3>
                <p className="text-xs text-emerald-300 font-mono">
                  {t(lang, 'operatingHours')}
                </p>
              </div>
            </div>
            <div className="p-6 space-y-5">
              <p className="text-sm text-zinc-600 dark:text-zinc-300 leading-relaxed">
                {lang === 'bn' ? detailFacility.descriptionBn : detailFacility.descriptionEn}
              </p>
              <div className="grid grid-cols-3 gap-3 p-4 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs font-mono tabular-nums">
                <div>
                  <span className="text-zinc-500 block">Normal Hour</span>
                  <span className="text-base font-bold">{formatBdt(detailFacility.normalPrice)}</span>
                </div>
                <div>
                  <span className="text-zinc-500 block">Peak Hour</span>
                  <span className="text-base font-bold text-emerald-600 dark:text-emerald-400">
                    {formatBdt(detailFacility.peakPrice)}
                  </span>
                </div>
                <div>
                  <span className="text-zinc-500 block">Peak Window</span>
                  <span className="text-xs font-semibold">
                    {formatHour(detailFacility.peakStartHour)} – {formatHour(detailFacility.peakEndHour)}
                  </span>
                </div>
              </div>
              <div className="space-y-1.5">
                <div className="text-xs font-semibold text-zinc-500">Features</div>
                <div className="grid grid-cols-2 gap-2 text-xs">
                  {(detailFacility.featuresJson || []).map((feat) => (
                    <div key={feat} className="flex items-center gap-1.5 text-zinc-700 dark:text-zinc-300">
                      <Check className="w-3.5 h-3.5 text-emerald-500" />
                      <span>{feat}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="space-y-1">
                <div className="text-xs font-semibold text-zinc-500">Booking Rules</div>
                <p className="text-xs text-zinc-600 dark:text-zinc-400">
                  {lang === 'bn' ? detailFacility.rulesBn : detailFacility.rulesEn}
                </p>
              </div>
              <button
                onClick={() => {
                  const slug = detailFacility.slug;
                  setDetailFacility(null);
                  setBookingModalProps({ open: true, facility: slug, date: selectedDate, tab: 'book' });
                }}
                className="w-full py-2.5 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
              >
                {t(lang, 'bookNow')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TOURNAMENT DETAIL & REGISTRATION MODAL */}
      {activeTournament && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4 overflow-y-auto">
          <div className="w-full max-w-2xl bg-white dark:bg-[#101614] border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden shadow-2xl my-auto">
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
              <div>
                <p className="text-xs font-mono text-emerald-600 dark:text-emerald-400">
                  {activeTournament.tournament.tournamentCode} · {activeTournament.tournament.sportCategory}
                </p>
                <h3 className="text-lg font-bold font-display">{activeTournament.tournament.name}</h3>
              </div>
              <button
                onClick={() => setActiveTournament(null)}
                className="p-2 rounded-lg text-zinc-500 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-6 max-h-[80vh] overflow-y-auto space-y-6">
              {/* Points Table */}
              <div>
                <h4 className="text-sm font-semibold mb-2">Standings & Points Table</h4>
                <div className="overflow-x-auto border border-zinc-200 dark:border-zinc-800 rounded-lg">
                  <table className="w-full text-xs">
                    <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                      <tr>
                        <th className="text-left px-3 py-2">Team</th>
                        <th className="text-right px-2 py-2">P</th>
                        <th className="text-right px-2 py-2">W</th>
                        <th className="text-right px-2 py-2">D</th>
                        <th className="text-right px-2 py-2">L</th>
                        <th className="text-right px-3 py-2">Pts</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                      {activeTournament.teams.length === 0 ? (
                        <tr>
                          <td colSpan={6} className="px-3 py-4 text-center text-zinc-500">
                            No teams registered yet.
                          </td>
                        </tr>
                      ) : (
                        activeTournament.teams.map((tm) => (
                          <tr key={tm.id}>
                            <td className="px-3 py-2 font-medium">{tm.teamName}</td>
                            <td className="px-2 py-2 text-right font-mono">{tm.played}</td>
                            <td className="px-2 py-2 text-right font-mono">{tm.won}</td>
                            <td className="px-2 py-2 text-right font-mono">{tm.drawn}</td>
                            <td className="px-2 py-2 text-right font-mono">{tm.lost}</td>
                            <td className="px-3 py-2 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                              {tm.points}
                            </td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Fixtures */}
              <div>
                <h4 className="text-sm font-semibold mb-2">Match Fixtures & Results</h4>
                <div className="space-y-2">
                  {activeTournament.matches.length === 0 ? (
                    <p className="text-xs text-zinc-500">Fixtures will be generated once registration closes.</p>
                  ) : (
                    activeTournament.matches.map((m) => (
                      <div
                        key={m.id}
                        className="flex items-center justify-between p-3 rounded-lg border border-zinc-200 dark:border-zinc-800 text-xs"
                      >
                        <div>
                          <div className="font-semibold">
                            {m.teamA} vs {m.teamB}
                          </div>
                          <div className="text-zinc-500">{m.stage} · {m.scheduledTime}</div>
                        </div>
                        <div className="font-mono font-bold text-sm tabular-nums">
                          {m.status === 'completed' ? `${m.scoreA} – ${m.scoreB}` : 'Upcoming'}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Register Team Form */}
              {activeTournament.tournament.status === 'registration_open' && (
                <form
                  onSubmit={handleRegisterTeam}
                  className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-zinc-50 dark:bg-zinc-900/50 space-y-3"
                >
                  <h4 className="text-sm font-semibold">
                    Register Your Team (Entry Fee: {formatBdt(activeTournament.tournament.registrationFee)})
                  </h4>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <input
                      required
                      value={regTeamName}
                      onChange={(e) => setRegTeamName(e.target.value)}
                      placeholder="Team Name"
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                    />
                    <input
                      required
                      value={regCaptain}
                      onChange={(e) => setRegCaptain(e.target.value)}
                      placeholder="Captain Name"
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                    />
                    <input
                      required
                      value={regMobile}
                      onChange={(e) => setRegMobile(e.target.value)}
                      placeholder="Captain Mobile"
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                    />
                  </div>
                  <input
                    value={regPlayers}
                    onChange={(e) => setRegPlayers(e.target.value)}
                    placeholder="Squad Player Names (comma separated)"
                    className="w-full px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-950"
                  />
                  <button
                    type="submit"
                    className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                  >
                    {user ? 'Submit Team Registration' : 'Sign In & Register Team'}
                  </button>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* POST PLAYER REQUEST MODAL */}
      {showRequestForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <form
            onSubmit={handleCreatePlayerRequest}
            className="w-full max-w-lg bg-white dark:bg-[#101614] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold font-display">Post a Player Request</h3>
              <button type="button" onClick={() => setShowRequestForm(false)} className="p-1.5 text-zinc-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <select
                value={reqSport}
                onChange={(e) => setReqSport(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
              >
                <option>Football</option>
                <option>Cricket</option>
                <option>Mini Bar</option>
                <option>Badminton</option>
                <option>8-Ball Pool</option>
              </select>
              <input
                type="number"
                min={1}
                max={14}
                value={reqCount}
                onChange={(e) => setReqCount(Number(e.target.value))}
                placeholder="Players Needed"
                className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
              />
              <input
                type="date"
                required
                value={reqDate}
                onChange={(e) => setReqDate(e.target.value)}
                className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
              />
              <input
                required
                value={reqTime}
                onChange={(e) => setReqTime(e.target.value)}
                placeholder="8:00 PM – 9:00 PM"
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
              />
              <select
                value={reqLevel}
                onChange={(e) => setReqLevel(e.target.value)}
                className="px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
              >
                <option>Beginner</option>
                <option>Intermediate</option>
                <option>Competitive</option>
                <option>All Levels</option>
              </select>
              <input
                required
                value={reqContact}
                onChange={(e) => setReqContact(e.target.value)}
                placeholder="Contact Mobile / WhatsApp"
                className="px-3 py-2 text-sm font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
              />
            </div>
            <textarea
              required
              rows={3}
              value={reqDesc}
              onChange={(e) => setReqDesc(e.target.value)}
              placeholder="Describe positions needed, split turf cost, or rules..."
              className="w-full px-3 py-2 text-sm rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
            />
            <button
              type="submit"
              className="w-full py-2.5 text-sm font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
            >
              Publish Request
            </button>
          </form>
        </div>
      )}

      {/* BOOKING & GUEST TRACK MODAL */}
      {bookingModalProps.open && (
        <BookingModal
          facilities={facilities}
          paymentAccounts={paymentAccounts}
          initialFacility={bookingModalProps.facility}
          initialResource={bookingModalProps.resource}
          initialDate={bookingModalProps.date || selectedDate}
          initialHour={bookingModalProps.hour}
          initialTab={bookingModalProps.tab || 'book'}
          onClose={() => setBookingModalProps({ open: false })}
          onSuccess={() => {
            loadAvailability();
          }}
        />
      )}
    </div>
  );
}

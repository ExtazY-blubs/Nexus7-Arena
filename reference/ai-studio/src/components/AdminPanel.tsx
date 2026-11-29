import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BarChart3,
  Bell,
  Building2,
  Calendar,
  Check,
  CreditCard,
  Database,
  Download,
  Globe,
  Home,
  LayoutDashboard,
  LogOut,
  Minus,
  Moon,
  Plus,
  Printer,
  RefreshCw,
  Repeat,
  Search,
  Settings,
  ShieldCheck,
  ShoppingCart,
  Sun,
  Ticket,
  Trophy,
  UserCheck,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext.tsx';
import { t } from '../lib/i18n.ts';
import {
  AdminProduct,
  BookingRecord,
  FacilityRecord,
  PaymentRecord,
  PlayerRequestRecord,
  ResourceRecord,
  TournamentRecord,
  UserProfile,
  VoucherRecord,
  formatBdt,
  formatDate,
  formatDateTime,
  formatHour,
} from '../types/nexus.ts';
import { VoucherModal } from './VoucherModal.tsx';
import { BookingModal } from './BookingModal.tsx';
import { Overview } from './Overview.tsx';
import { AdminReportsCenter } from './AdminReportsCenter.tsx';

type AdminModule =
  | 'dashboard'
  | 'bookings'
  | 'facilities'
  | 'customers'
  | 'payments'
  | 'recurring'
  | 'vouchers'
  | 'additional_items'
  | 'tournaments'
  | 'community'
  | 'discounts'
  | 'finance'
  | 'staff'
  | 'notifications'
  | 'reports'
  | 'settings';

interface SaleRecord {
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

interface AdminOverviewData {
  kpis: {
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
    financials: {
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
    };
  };
  bookings: BookingRecord[];
  recurring: {
    id: number;
    recurringCode: string;
    facilitySlug: string;
    frequency: string;
    startDate: string;
    endDate: string;
    totalOccurrences: number;
    totalAmount: number;
    minAdvanceRequired: number;
  }[];
  payments: PaymentRecord[];
  refunds: { id: number; bookingId: number; amount: number; status: string; reason: string; reviewedBy: string }[];
  vouchers: VoucherRecord[];
  users: UserProfile[];
  facilities: FacilityRecord[];
  resources: ResourceRecord[];
  maintenance: { id: number; resourceCode: string; businessDate: string; startHour: number; endHour: number; reason: string }[];
  categories: { id: number; nameEn: string; nameBn: string; slug: string }[];
  products: AdminProduct[];
  stockMovements: { id: number; productId: number; type: string; quantityDelta: number; note: string; staffName: string; createdAt: string }[];
  purchases: { id: number; supplierName: string; productId: number; quantity: number; unitCost: number; totalCost: number; businessDate: string }[];
  sales: SaleRecord[];
  shifts: {
    id: number;
    staffName: string;
    businessDate: string;
    openingCash: number;
    expectedCash: number;
    closingCash: number | null;
    variance: number | null;
    status: string;
  }[];
  tournaments: TournamentRecord[];
  teams: { id: number; tournamentId: number; teamName: string; captainName: string; points: number }[];
  matches: {
    id: number;
    tournamentId: number;
    stage: string;
    teamA: string;
    teamB: string;
    scoreA: number | null;
    scoreB: number | null;
    status: string;
  }[];
  playerRequests: PlayerRequestRecord[];
  discounts: { id: number; code: string; name: string; type: string; value: number; category: string; isActive: boolean; usageCount: number }[];
  expenses: { id: number; category: string; title: string; amount: number; businessDate: string; notes: string; recordedBy: string }[];
  notifications: { id: number; title: string; message: string; type: string; isRead?: boolean; createdAt: string }[];
  roles: { id: number; role: string; label: string; description: string; modulesJson: string[] }[];
  auditLogs: { id: number; actorEmail: string; actorRole: string; action: string; entityType: string; entityId: string; details: string; createdAt: string }[];
  loyaltyTransactions?: { id: number; userId: number; pointsDelta: number; reason: string; createdAt: string }[];
  settings: Record<string, Record<string, unknown>>;
}

export function AdminPanel() {
  const { user, permissions, setPortal, theme, toggleTheme, lang, toggleLang, signOut, apiFetch, toast } = useApp();

  const [mod, setMod] = useState<AdminModule>('dashboard');
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [loading, setLoading] = useState(true);
  const [bookingFilter, setBookingFilter] = useState('all');
  const [exportingCode, setExportingCode] = useState(false);
  const [exportingDb, setExportingDb] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [liveClock, setLiveClock] = useState(() =>
    new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  );
  const [activeVoucher, setActiveVoucher] = useState<{ booking: BookingRecord; voucher: VoucherRecord } | null>(null);
  const [printInvoice, setPrintInvoice] = useState<SaleRecord | null>(null);
  const [showCounterBooking, setShowCounterBooking] = useState(false);
  const [voucherQuery, setVoucherQuery] = useState('');
  const [dueCollectModal, setDueCollectModal] = useState<{
    booking: BookingRecord;
    method: 'cash' | 'bkash' | 'nagad' | 'rocket' | 'bank_transfer';
  } | null>(null);

  // Additional Items & POS sub-tab
  const [posTab, setPosTab] = useState<'pos' | 'products' | 'inventory' | 'shifts' | 'reports'>('pos');
  const [posCart, setPosCart] = useState<{ productId: number; quantity: number }[]>([]);
  const [posSearch, setPosSearch] = useState('');
  const [posCategoryId, setPosCategoryId] = useState<number | 'all'>('all');
  const [posDiscount, setPosDiscount] = useState(0);
  const [posMethod, setPosMethod] = useState<'cash' | 'bkash' | 'nagad' | 'rocket' | 'bank_transfer'>('cash');
  const [posCustomerId, setPosCustomerId] = useState<number | ''>('');
  const [posRedeemPoints, setPosRedeemPoints] = useState(0);
  const [posCashTendered, setPosCashTendered] = useState('');
  const [posCustomer, setPosCustomer] = useState('');

  // Customer Loyalty management state
  const [custSearch, setCustSearch] = useState('');
  const [custTierFilter, setCustTierFilter] = useState<'all' | 'gold' | 'silver' | 'bronze'>('all');
  const [loyaltyModal, setLoyaltyModal] = useState<{
    user: UserProfile;
    mode: 'award' | 'redeem';
    points: number;
    reason: string;
  } | null>(null);

  // New Product form
  const [newProd, setNewProd] = useState({
    categoryId: 1,
    nameEn: '',
    nameBn: '',
    description: '',
    purchasePrice: 80,
    sellingPrice: 150,
    stockQuantity: 20,
    unit: 'pcs',
  });

  // New Purchase form
  const [newPurchase, setNewPurchase] = useState({
    supplierName: '',
    productId: 1,
    quantity: 20,
    unitCost: 80,
  });

  // Shift form
  const [openingCash, setOpeningCash] = useState(5000);
  const [closingCash, setClosingCash] = useState(5000);

  // Facility pricing edits
  const [editingFacility, setEditingFacility] = useState<FacilityRecord | null>(null);
  const [maintForm, setMaintForm] = useState({
    resourceCode: 'shared_turf',
    businessDate: new Date().toISOString().slice(0, 10),
    startHour: 10,
    endHour: 12,
    reason: 'Turf brushing & floodlight check',
  });

  // Expense form
  const [expForm, setExpForm] = useState({
    category: 'electricity',
    title: '',
    amount: 1000,
    notes: '',
  });

  // Tournament form
  const [turForm, setTurForm] = useState({
    name: '',
    sportCategory: 'Football',
    startDate: new Date(Date.now() + 86400000 * 7).toISOString().slice(0, 10),
    endDate: new Date(Date.now() + 86400000 * 14).toISOString().slice(0, 10),
    registrationFee: 5000,
    prizeMoney: 40000,
    maxTeams: 8,
    description: '',
  });

  // Discount form
  const [discForm, setDiscForm] = useState({
    code: '',
    name: '',
    type: 'percentage' as 'percentage' | 'fixed',
    value: 10,
    category: 'promotional',
  });

  // System settings forms (initialized once from server so 30s polling does not overwrite edits)
  const settingsInitializedRef = useRef(false);
  const [paymentForm, setPaymentForm] = useState({
    bkash: '',
    nagad: '',
    rocket: '',
    bank_transfer: '',
  });
  const [contactForm, setContactForm] = useState({
    phone: '',
    email: '',
    addressEn: '',
    addressBn: '',
    mapEmbedUrl: '',
  });
  const [savingSettings, setSavingSettings] = useState(false);

  const loadAdmin = useCallback(async () => {
    setSyncing(true);
    try {
      const res = await apiFetch<AdminOverviewData>('/api/admin/overview');
      if (!res || !res.kpis || !res.kpis.financials) {
        throw new Error('Incomplete admin overview response');
      }
      setData(res);
      if (Array.isArray(res.categories) && res.categories.length > 0) {
        setNewProd((p) => ({ ...p, categoryId: p.categoryId || res.categories[0].id }));
      }
      if (Array.isArray(res.products) && res.products.length > 0) {
        setNewPurchase((p) => ({ ...p, productId: p.productId || res.products[0].id }));
      }
      if (!settingsInitializedRef.current && res.settings) {
        const pay = (res.settings.payment_accounts || {}) as Record<string, string>;
        const contact = (res.settings.contact_info || {}) as Record<string, string>;
        setPaymentForm({
          bkash: pay.bkash || '',
          nagad: pay.nagad || '',
          rocket: pay.rocket || '',
          bank_transfer: pay.bank_transfer || '',
        });
        setContactForm({
          phone: contact.phone || '',
          email: contact.email || '',
          addressEn: contact.addressEn || '',
          addressBn: contact.addressBn || '',
          mapEmbedUrl: contact.mapEmbedUrl || '',
        });
        settingsInitializedRef.current = true;
      }
    } catch (error) {
      console.error('Admin overview sync skipped:', error);
    } finally {
      setLoading(false);
      setSyncing(false);
    }
  }, [apiFetch]);

  const handleSavePaymentAccounts = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingSettings(true);
    try {
      await apiFetch('/api/admin/settings/payment_accounts', {
        method: 'PUT',
        body: JSON.stringify({
          valueJson: {
            bkash: paymentForm.bkash.trim(),
            nagad: paymentForm.nagad.trim(),
            rocket: paymentForm.rocket.trim(),
            bank_transfer: paymentForm.bank_transfer.trim(),
          },
        }),
      });
      toast('Payment accounts updated for public checkout', 'success');
      loadAdmin();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Unable to save payment accounts', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleSaveContactInfo = async (e: React.FormEvent) => {
    e.preventDefault();
    const mapUrl = contactForm.mapEmbedUrl.trim();
    if (
      mapUrl &&
      !mapUrl.startsWith('https://www.google.com/maps/') &&
      !mapUrl.startsWith('https://maps.google.com/')
    ) {
      toast('Map embed URL must start with https://www.google.com/maps/ or https://maps.google.com/', 'error');
      return;
    }
    setSavingSettings(true);
    try {
      await apiFetch('/api/admin/settings/contact_info', {
        method: 'PUT',
        body: JSON.stringify({
          valueJson: {
            phone: contactForm.phone.trim(),
            email: contactForm.email.trim(),
            addressEn: contactForm.addressEn.trim(),
            addressBn: contactForm.addressBn.trim(),
            mapEmbedUrl: mapUrl,
          },
        }),
      });
      toast('Venue contact details & map updated', 'success');
      loadAdmin();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Unable to save contact details', 'error');
    } finally {
      setSavingSettings(false);
    }
  };

  const handleMarkAllNotificationsRead = async () => {
    try {
      await apiFetch('/api/admin/notifications/read-all', { method: 'POST' });
      toast('All notifications marked as read', 'success');
      loadAdmin();
    } catch (error) {
      toast(error instanceof Error ? error.message : 'Failed to update notifications', 'error');
    }
  };

  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);

  useEffect(() => {
    const poll = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        loadAdmin();
      }
    }, 30000);
    return () => window.clearInterval(poll);
  }, [loadAdmin]);

  useEffect(() => {
    const tick = window.setInterval(() => {
      setLiveClock(
        new Date().toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
      );
    }, 1000);
    return () => window.clearInterval(tick);
  }, []);

  const canAccess = (m: AdminModule) => {
    if (user?.role === 'super_admin') return true;
    return permissions.includes(m);
  };

  const allNavItems: { id: AdminModule; label: string; icon: React.ComponentType<{ className?: string }> }[] = [
    { id: 'dashboard', label: t(lang, 'admDashboard'), icon: LayoutDashboard },
    { id: 'bookings', label: t(lang, 'admBookings'), icon: Calendar },
    { id: 'facilities', label: t(lang, 'admFacilities'), icon: Building2 },
    { id: 'customers', label: t(lang, 'admCustomers'), icon: Users },
    { id: 'payments', label: t(lang, 'admPayments'), icon: CreditCard },
    { id: 'recurring', label: t(lang, 'admRecurring'), icon: Repeat },
    { id: 'vouchers', label: t(lang, 'admVouchers'), icon: Ticket },
    { id: 'additional_items', label: t(lang, 'admPos'), icon: ShoppingCart },
    { id: 'tournaments', label: t(lang, 'admTournaments'), icon: Trophy },
    { id: 'community', label: t(lang, 'admCommunity'), icon: UserCheck },
    { id: 'discounts', label: t(lang, 'admDiscounts'), icon: Award },
    { id: 'finance', label: t(lang, 'admFinance'), icon: Wallet },
    { id: 'staff', label: t(lang, 'admStaff'), icon: ShieldCheck },
    { id: 'notifications', label: t(lang, 'admNotifications'), icon: Bell },
    { id: 'reports', label: t(lang, 'admReports'), icon: BarChart3 },
    { id: 'settings', label: t(lang, 'admSettings'), icon: Settings },
  ];
  const navItems = allNavItems.filter((item) => canAccess(item.id));

  // Action Handlers
  const handleVerifyPayment = async (paymentId: number, action: 'verify' | 'reject') => {
    try {
      await apiFetch(`/api/admin/payments/${paymentId}/verify`, {
        method: 'POST',
        body: JSON.stringify({
          action,
          rejectionReason: action === 'reject' ? 'Transaction ID mismatch during verification' : undefined,
        }),
      });
      toast(
        action === 'verify'
          ? 'Payment verified! Proceed to Booking Management for final approval.'
          : 'Payment rejected and customer notified.',
        action === 'verify' ? 'success' : 'info'
      );
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Action failed', 'error');
    }
  };

  const handleCollectDue = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dueCollectModal) return;
    try {
      await apiFetch(`/api/admin/bookings/${dueCollectModal.booking.id}/collect-due`, {
        method: 'POST',
        body: JSON.stringify({
          method: dueCollectModal.method,
          amount: dueCollectModal.booking.dueAmount,
        }),
      });
      toast(
        `Collected ${formatBdt(dueCollectModal.booking.dueAmount)} (${dueCollectModal.method.toUpperCase()}) for ${dueCollectModal.booking.bookingCode}`,
        'success'
      );
      setDueCollectModal(null);
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to collect due balance', 'error');
    }
  };

  const handleBookingDecision = async (bookingId: number, action: 'approve' | 'reject' | 'complete' | 'no_show') => {
    try {
      const res = await apiFetch<{ voucher?: VoucherRecord }>(`/api/admin/bookings/${bookingId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      toast(
        action === 'approve' && res.voucher
          ? `Booking Approved! Unique QR Voucher ${res.voucher.voucherCode} generated.`
          : `Booking marked as ${action.replace('_', ' ')}.`,
        'success'
      );
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Decision failed', 'error');
    }
  };

  const handleRefundDecision = async (refundId: number, action: 'approve' | 'reject') => {
    try {
      await apiFetch(`/api/admin/refunds/${refundId}/decision`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      });
      toast(`Refund ${action}d.`, 'success');
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Refund update failed', 'error');
    }
  };

  const handleSaveFacility = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingFacility) return;
    try {
      await apiFetch(`/api/admin/facilities/${editingFacility.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          normalPrice: Number(editingFacility.normalPrice),
          peakPrice: Number(editingFacility.peakPrice),
          peakStartHour: Number(editingFacility.peakStartHour),
          peakEndHour: Number(editingFacility.peakEndHour),
          weekendPrice: Number(editingFacility.weekendPrice),
          sessionDurationMin: Number(editingFacility.sessionDurationMin),
          capacity: Number(editingFacility.capacity),
          isActive: editingFacility.isActive,
        }),
      });
      toast(`${editingFacility.nameEn} configuration updated`, 'success');
      setEditingFacility(null);
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Update failed', 'error');
    }
  };

  const handleAddMaintenance = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/maintenance', {
        method: 'POST',
        body: JSON.stringify({
          ...maintForm,
          startHour: Number(maintForm.startHour),
          endHour: Number(maintForm.endHour),
        }),
      });
      toast('Maintenance block scheduled', 'success');
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to schedule maintenance', 'error');
    }
  };

  const addToPosCart = (productId: number) => {
    setPosCart((prev) => {
      const existing = prev.find((i) => i.productId === productId);
      if (existing) {
        return prev.map((i) => (i.productId === productId ? { ...i, quantity: i.quantity + 1 } : i));
      }
      return [...prev, { productId, quantity: 1 }];
    });
  };

  const updatePosCartQty = (productId: number, delta: number) => {
    const prod = data?.products.find((p) => p.id === productId);
    setPosCart((prev) =>
      prev
        .map((item) => {
          if (item.productId !== productId) return item;
          const nextQty = item.quantity + delta;
          if (prod && nextQty > prod.stockQuantity) {
            toast(`Only ${prod.stockQuantity} ${prod.unit} in stock`, 'error');
            return item;
          }
          return { ...item, quantity: nextQty };
        })
        .filter((item) => item.quantity > 0)
    );
  };

  const posSubtotal = useMemo(() => {
    const prods = data?.products || [];
    return posCart.reduce((sum, item) => {
      const p = prods.find((x) => x.id === item.productId);
      return sum + (p ? p.sellingPrice * item.quantity : 0);
    }, 0);
  }, [posCart, data?.products]);

  const selectedPosMember = useMemo(
    () => (posCustomerId ? (data?.users || []).find((u) => u.id === posCustomerId) || null : null),
    [posCustomerId, data?.users]
  );

  const effectiveRedeemPts = useMemo(() => {
    if (!selectedPosMember) return 0;
    const maxAffordable = Math.max(0, posSubtotal - Number(posDiscount || 0));
    return Math.min(Math.max(0, Number(posRedeemPoints || 0)), selectedPosMember.loyaltyPoints, maxAffordable);
  }, [selectedPosMember, posSubtotal, posDiscount, posRedeemPoints]);

  const posFinalTotal = Math.max(0, posSubtotal - Number(posDiscount || 0) - effectiveRedeemPts);
  const posEstimatedEarnPts = selectedPosMember ? Math.floor(posFinalTotal / 50) : 0;

  const handleCheckoutPos = async () => {
    if (posCart.length === 0) return;
    try {
      const res = await apiFetch<{
        sale: SaleRecord;
        loyaltySummary?: { redeemedPoints: number; earnedPoints: number; newBalance: number } | null;
      }>('/api/admin/pos/sales', {
        method: 'POST',
        body: JSON.stringify({
          items: posCart,
          discount: Number(posDiscount || 0),
          paymentMethod: posMethod,
          customerId: selectedPosMember ? selectedPosMember.id : undefined,
          redeemPoints: effectiveRedeemPts,
          customerName: posCustomer.trim() || selectedPosMember?.fullName || 'Walk-in Guest',
        }),
      });
      const loyaltyNote = res.loyaltySummary
        ? ` · Loyalty +${res.loyaltySummary.earnedPoints}${res.loyaltySummary.redeemedPoints > 0 ? ` / -${res.loyaltySummary.redeemedPoints}` : ''} pts`
        : '';
      toast(`POS Sale completed · Invoice ${res.sale.invoiceCode}${loyaltyNote}`, 'success');
      setPosCart([]);
      setPosDiscount(0);
      setPosCustomerId('');
      setPosRedeemPoints(0);
      setPosCashTendered('');
      setPosCustomer('');
      setPrintInvoice(res.sale);
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'POS checkout failed', 'error');
    }
  };

  const handleAdjustLoyalty = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!loyaltyModal) return;
    const pts = Math.abs(Math.trunc(Number(loyaltyModal.points || 0)));
    if (pts <= 0) {
      toast('Enter a positive point amount', 'error');
      return;
    }
    const delta = loyaltyModal.mode === 'award' ? pts : -pts;
    try {
      await apiFetch(`/api/admin/customers/${loyaltyModal.user.id}/loyalty`, {
        method: 'POST',
        body: JSON.stringify({
          pointsDelta: delta,
          reason: loyaltyModal.reason.trim() || (loyaltyModal.mode === 'award' ? 'Admin Bonus Points' : 'Counter Reward Redemption'),
        }),
      });
      toast(
        `${delta > 0 ? 'Awarded' : 'Redeemed'} ${pts} pts for ${loyaltyModal.user.fullName}`,
        'success'
      );
      setLoyaltyModal(null);
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Loyalty adjustment failed', 'error');
    }
  };

  const handleCreateProduct = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/products', {
        method: 'POST',
        body: JSON.stringify({
          ...newProd,
          categoryId: Number(newProd.categoryId),
          purchasePrice: Number(newProd.purchasePrice),
          sellingPrice: Number(newProd.sellingPrice),
          stockQuantity: Number(newProd.stockQuantity),
        }),
      });
      toast('Product added & synced to Public Shop', 'success');
      setNewProd({ ...newProd, nameEn: '', nameBn: '', description: '' });
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Could not add product', 'error');
    }
  };

  const handleRecordPurchase = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/purchases', {
        method: 'POST',
        body: JSON.stringify({
          ...newPurchase,
          productId: Number(newPurchase.productId),
          quantity: Number(newPurchase.quantity),
          unitCost: Number(newPurchase.unitCost),
        }),
      });
      toast('Stock purchase recorded & inventory replenished', 'success');
      setNewPurchase({ ...newPurchase, supplierName: '' });
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Purchase entry failed', 'error');
    }
  };

  const handleOpenCloseShift = async (action: 'open' | 'close', shiftId?: number) => {
    try {
      await apiFetch('/api/admin/pos/shifts', {
        method: 'POST',
        body: JSON.stringify(
          action === 'open'
            ? { action: 'open', openingCash: Number(openingCash) }
            : { action: 'close', shiftId, closingCash: Number(closingCash) }
        ),
      });
      toast(action === 'open' ? 'Cash drawer shift opened' : 'Shift closed & cash reconciled', 'success');
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Shift operation failed', 'error');
    }
  };

  const handleAddExpense = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/expenses', {
        method: 'POST',
        body: JSON.stringify({ ...expForm, amount: Number(expForm.amount) }),
      });
      toast('Expense logged to financial ledger', 'success');
      setExpForm({ ...expForm, title: '', notes: '' });
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to log expense', 'error');
    }
  };

  const handleCreateTournament = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/tournaments', {
        method: 'POST',
        body: JSON.stringify({
          ...turForm,
          registrationFee: Number(turForm.registrationFee),
          prizeMoney: Number(turForm.prizeMoney),
          maxTeams: Number(turForm.maxTeams),
        }),
      });
      toast('Tournament created & published', 'success');
      setTurForm({ ...turForm, name: '', description: '' });
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to create tournament', 'error');
    }
  };

  const handleCreateDiscount = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await apiFetch('/api/admin/discounts', {
        method: 'POST',
        body: JSON.stringify({ ...discForm, value: Number(discForm.value) }),
      });
      toast('Discount coupon created', 'success');
      setDiscForm({ ...discForm, code: '', name: '' });
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to create discount', 'error');
    }
  };

  const exportCsv = (filename: string, rows: Record<string, unknown>[]) => {
    if (rows.length === 0) return;
    const headers = Object.keys(rows[0]);
    const csv = [
      headers.join(','),
      ...rows.map((r) => headers.map((h) => JSON.stringify(r[h] ?? '')).join(',')),
    ].join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleDownloadCodebase = async () => {
    setExportingCode(true);
    try {
      const res = await apiFetch<{ filename: string; content: string }>('/api/admin/export-codebase');
      const blob = new Blob([res.content], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename || 'nexus7-complete-codebase.md';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast('Downloaded nexus7-complete-codebase.md', 'success');
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to download source bundle', 'error');
    } finally {
      setExportingCode(false);
    }
  };

  const handleDownloadDatabaseBackup = async () => {
    setExportingDb(true);
    try {
      const res = await apiFetch<{
        filename: string;
        backup: { totalTables: number; totalRecords: number };
      }>('/api/admin/export-database');
      const jsonContent = JSON.stringify(res.backup, null, 2);
      const blob = new Blob([jsonContent], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = res.filename || 'nexus7-database-backup.json';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      toast(
        `Exported ${res.backup.totalTables} tables (${res.backup.totalRecords} records) to ${res.filename}`,
        'success'
      );
      loadAdmin();
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Failed to export database backup', 'error');
    } finally {
      setExportingDb(false);
    }
  };

  const facilityChartData = useMemo(() => {
    const bd = data?.kpis?.financials?.facilityRevenueBreakdown || {};
    return [
      { name: 'Football', revenue: bd.football || 0 },
      { name: 'Cricket', revenue: bd.cricket || 0 },
      { name: 'Mini Bar', revenue: bd.mini_bar || 0 },
      { name: 'Swimming', revenue: bd.swimming_pool || 0 },
      { name: 'Badminton', revenue: bd.badminton || 0 },
      { name: '8-Ball', revenue: bd.eight_ball_pool || 0 },
    ];
  }, [data?.kpis?.financials?.facilityRevenueBreakdown]);

  const filteredBookings = (data?.bookings || []).filter(
    (b) => bookingFilter === 'all' || b.bookingStatus === bookingFilter
  );

  const openShift = (data?.shifts || []).find((s) => s.status === 'open');
  const bookingPolicy = (data?.settings?.booking_policy || {}) as Record<string, unknown>;

  return (
    <div className="min-h-screen bg-[#F8FAF9] dark:bg-[#080C0B] text-zinc-900 dark:text-zinc-100 flex flex-col lg:flex-row">
      {/* Admin Sidebar */}
      <aside className="w-full lg:w-64 shrink-0 border-b lg:border-b-0 lg:border-r border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#0D1311] flex flex-col">
        <div className="px-5 h-16 flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800">
          <button onClick={() => setPortal('public')} className="text-lg font-bold font-display tracking-tight">
            NEXUS 7
          </button>
          <span className="text-xs font-mono text-emerald-600 dark:text-emerald-400 uppercase">
            {user?.role.replace('_', ' ')}
          </span>
        </div>

        <nav className="p-2.5 flex lg:flex-col gap-1 overflow-x-auto lg:overflow-y-auto flex-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = mod === item.id;
            const badgeCount =
              item.id === 'bookings'
                ? data?.kpis?.pendingApprovals || 0
                : item.id === 'payments'
                ? data?.kpis?.pendingPayments || 0
                : item.id === 'notifications'
                ? (data?.notifications || []).filter((n) => !n.isRead).length
                : 0;
            return (
              <button
                key={item.id}
                onClick={() => setMod(item.id)}
                className={`inline-flex items-center gap-2.5 px-3 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-emerald-600 text-white'
                    : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
                {badgeCount > 0 && (
                  <span
                    className={`ml-auto font-mono tabular-nums text-[11px] font-semibold ${
                      active ? 'text-white/90' : 'text-amber-600 dark:text-amber-400'
                    }`}
                  >
                    {badgeCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="p-3 border-t border-zinc-200 dark:border-zinc-800 hidden lg:flex flex-col gap-1">
          <button
            onClick={() => setPortal('public')}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-900 rounded-lg"
          >
            <Home className="w-4 h-4" />
            {t(lang, 'publicSite')}
          </button>
          <button
            onClick={signOut}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 rounded-lg"
          >
            <LogOut className="w-4 h-4" />
            {t(lang, 'signOut')}
          </button>
        </div>
      </aside>

      {/* Main Operations Viewport */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-16 px-6 border-b border-zinc-200 dark:border-zinc-800 bg-white/80 dark:bg-[#0D1311]/80 backdrop-blur-md flex items-center justify-between gap-4">
          <div className="text-sm font-medium text-zinc-600 dark:text-zinc-400 truncate">
            NEXUS 7 Control Center /{' '}
            <span className="text-zinc-900 dark:text-white font-semibold capitalize">{mod.replace('_', ' ')}</span>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <span className="hidden md:inline text-xs font-mono text-zinc-500 tabular-nums">
              {formatDate(data?.kpis?.businessDate)} · <span className="text-emerald-600 dark:text-emerald-400">{liveClock}</span>
            </span>
            <button
              type="button"
              onClick={loadAdmin}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
              title="Sync live data now"
            >
              <RefreshCw className={`w-3.5 h-3.5 text-emerald-500 ${syncing ? 'animate-spin' : ''}`} />
              <span className="hidden sm:inline">Sync</span>
            </button>
            {(user?.role === 'super_admin' || user?.role === 'admin') && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadDatabaseBackup}
                  disabled={exportingDb}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 disabled:opacity-50 transition-colors"
                >
                  <Database className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  {exportingDb ? 'Exporting DB...' : 'Backup DB'}
                </button>
                <button
                  type="button"
                  onClick={handleDownloadCodebase}
                  disabled={exportingCode}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 disabled:opacity-50 transition-colors"
                >
                  <Download className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                  {exportingCode ? 'Exporting...' : 'Download Code'}
                </button>
              </>
            )}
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

        <main className="p-6 max-w-7xl w-full mx-auto space-y-6">
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="h-24 rounded-xl bg-zinc-200/60 dark:bg-zinc-900 animate-pulse" />
              ))}
            </div>
          ) : !data || !data.kpis ? (
            <div className="p-8 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] text-center space-y-3">
              <div className="text-sm font-semibold">Unable to load Admin Control Center data</div>
              <p className="text-xs text-zinc-500">
                The server may have just restarted or your session needs a quick refresh.
              </p>
              <button
                type="button"
                onClick={loadAdmin}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${syncing ? 'animate-spin' : ''}`} />
                Retry Sync
              </button>
            </div>
          ) : (
            <>
              {/* A. DASHBOARD OVERVIEW (All 12 Blueprint KPIs + Recharts Analytics) */}
              {mod === 'dashboard' && (
                <Overview
                  kpis={data.kpis}
                  bookings={data.bookings}
                  payments={data.payments}
                  sales={data.sales}
                  facilities={data.facilities}
                  onNavigate={(target, posSubTab) => {
                    setMod(target);
                    if (posSubTab) setPosTab(posSubTab);
                  }}
                />
              )}

              {/* B. BOOKING MANAGEMENT */}
              {mod === 'bookings' && (() => {
                const userById = new Map(data.users.map((u) => [u.id, u]));
                return (
                  <div className="space-y-4">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3">
                        <h2 className="text-xl font-bold font-display">{t(lang, 'admBookings')}</h2>
                        <button
                          type="button"
                          onClick={() => setShowCounterBooking(true)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          Counter / Phone Booking
                        </button>
                      </div>
                      <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900">
                        {['all', 'temporary_hold', 'pending_verification', 'pending_approval', 'approved', 'cancelled'].map(
                          (st) => (
                            <button
                              key={st}
                              onClick={() => setBookingFilter(st)}
                              className={`px-3 py-1.5 text-xs font-medium rounded-md capitalize ${
                                bookingFilter === st
                                  ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                                  : 'text-zinc-500'
                              }`}
                            >
                              {st.replace('_', ' ')}
                            </button>
                          )
                        )}
                      </div>
                    </div>

                    {dueCollectModal && (
                      <form
                        onSubmit={handleCollectDue}
                        className="p-4 rounded-xl border border-emerald-500/60 bg-white dark:bg-[#101614] flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div>
                          <div className="font-semibold">
                            Collect Remaining Due for {dueCollectModal.booking.bookingCode}
                          </div>
                          <div className="text-zinc-500 font-mono">
                            Due Amount: <strong className="text-emerald-600 dark:text-emerald-400">{formatBdt(dueCollectModal.booking.dueAmount)}</strong> · Automatically updates revenue &amp; cash shift
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          <select
                            value={dueCollectModal.method}
                            onChange={(e) =>
                              setDueCollectModal((m) =>
                                m ? { ...m, method: e.target.value as typeof m.method } : null
                              )
                            }
                            className="px-3 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                          >
                            <option value="cash">Cash</option>
                            <option value="bkash">bKash</option>
                            <option value="nagad">Nagad</option>
                            <option value="rocket">Rocket</option>
                            <option value="bank_transfer">Bank Transfer</option>
                          </select>
                          <button
                            type="submit"
                            className="px-3.5 py-1.5 font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                          >
                            Confirm Paid
                          </button>
                          <button
                            type="button"
                            onClick={() => setDueCollectModal(null)}
                            className="px-2.5 py-1.5 rounded-lg border border-zinc-200 dark:border-zinc-800"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                          <tr>
                            <th className="text-left px-4 py-3">Booking ID</th>
                            <th className="text-left px-4 py-3">Customer / Guest</th>
                            <th className="text-left px-4 py-3">Facility &amp; Slot</th>
                            <th className="text-right px-4 py-3">Total / Paid / Due</th>
                            <th className="text-left px-4 py-3">Booking / Payment</th>
                            <th className="text-right px-4 py-3">Approval Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                          {filteredBookings.map((b) => {
                            const voucher = data.vouchers.find((v) => v.bookingId === b.id);
                            const member = b.userId ? userById.get(b.userId) : null;
                            return (
                              <tr key={b.id}>
                                <td className="px-4 py-3 font-mono font-semibold">{b.bookingCode}</td>
                                <td className="px-4 py-3">
                                  <div className="font-medium">
                                    {member?.fullName || b.guestName || 'Registered Player'}
                                  </div>
                                  <div className="text-[11px] font-mono text-zinc-500">
                                    {b.isGuest ? 'Guest' : member?.customerCode || 'Member'} ·{' '}
                                    {member?.mobile || b.guestMobile || '—'}
                                  </div>
                                </td>
                                <td className="px-4 py-3">
                                  <div className="capitalize font-medium">
                                    {b.facilitySlug.replace('_', ' ')} · {b.resourceCode.replace('_', ' ')}
                                  </div>
                                  <div className="text-[11px] font-mono text-zinc-500">
                                    {formatDate(b.businessDate)} ({formatHour(b.startHour)} – {formatHour(b.endHour)})
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-right font-mono">
                                  {formatBdt(b.totalAmount)} / {formatBdt(b.advancePaid)} /{' '}
                                  <span className={b.dueAmount > 0 ? 'text-amber-500 font-semibold' : 'text-zinc-500'}>
                                    {formatBdt(b.dueAmount)}
                                  </span>
                                </td>
                                <td className="px-4 py-3 capitalize">
                                  <div className="font-medium">{b.bookingStatus.replace('_', ' ')}</div>
                                  <div className="text-[11px] text-zinc-500">Pay: {b.paymentStatus}</div>
                                </td>
                                <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                                  {b.dueAmount > 0 && !['cancelled', 'rejected'].includes(b.bookingStatus) && (
                                    <button
                                      type="button"
                                      onClick={() => setDueCollectModal({ booking: b, method: 'cash' })}
                                      className="px-2.5 py-1 rounded border border-emerald-500/50 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white font-medium transition-colors"
                                    >
                                      Collect {formatBdt(b.dueAmount)}
                                    </button>
                                  )}
                                  {['pending_approval', 'pending_verification', 'temporary_hold', 'pending_payment'].includes(
                                    b.bookingStatus
                                  ) && (
                                    <>
                                      <button
                                        onClick={() => handleBookingDecision(b.id, 'approve')}
                                        className="px-2.5 py-1 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-medium"
                                      >
                                        Approve &amp; Voucher
                                      </button>
                                      <button
                                        onClick={() => handleBookingDecision(b.id, 'reject')}
                                        className="px-2.5 py-1 rounded border border-red-500/40 text-red-500 hover:bg-red-500/10"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                  {b.bookingStatus === 'approved' && (
                                    <>
                                      {voucher && (
                                        <button
                                          onClick={() => setActiveVoucher({ booking: b, voucher })}
                                          className="text-emerald-500 font-medium hover:underline"
                                        >
                                          Voucher
                                        </button>
                                      )}
                                      <button
                                        onClick={() => handleBookingDecision(b.id, 'complete')}
                                        className="text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
                                      >
                                        Complete
                                      </button>
                                      <button
                                        onClick={() => handleBookingDecision(b.id, 'no_show')}
                                        className="text-amber-500 hover:underline"
                                      >
                                        No Show
                                      </button>
                                    </>
                                  )}
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* C. FACILITY & PRICING MANAGEMENT */}
              {mod === 'facilities' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-bold font-display">{t(lang, 'admFacilities')}</h2>
                    <p className="text-xs text-zinc-500 mt-1">
                      Every facility fee, peak hour window, Swimming Pool capacity, and operational status is dynamically configurable in PostgreSQL.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                    {data.facilities.map((f) => (
                      <div
                        key={f.id}
                        className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-3"
                      >
                        <div className="flex items-center justify-between">
                          <h3 className="font-bold font-display">{f.nameEn}</h3>
                          <span className={`text-xs font-mono ${f.isActive ? 'text-emerald-500' : 'text-red-500'}`}>
                            {f.isActive ? 'Active' : 'Closed'}
                          </span>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-xs font-mono tabular-nums">
                          <div>Normal: {formatBdt(f.normalPrice)}/hr</div>
                          <div>Peak: {formatBdt(f.peakPrice)}/hr</div>
                          <div>Weekend: {formatBdt(f.weekendPrice)}/hr</div>
                          <div>Capacity: {f.capacity}</div>
                          <div className="col-span-2 text-zinc-500">
                            Peak: {formatHour(f.peakStartHour)} – {formatHour(f.peakEndHour)}
                          </div>
                        </div>
                        <button
                          onClick={() => setEditingFacility({ ...f })}
                          className="w-full py-2 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700 hover:border-emerald-500"
                        >
                          Edit Pricing, Capacity & Status
                        </button>
                      </div>
                    ))}
                  </div>

                  {/* Maintenance Scheduler */}
                  <form
                    onSubmit={handleAddMaintenance}
                    className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4"
                  >
                    <h3 className="text-sm font-semibold">Schedule Resource Maintenance Block</h3>
                    <div className="grid grid-cols-1 sm:grid-cols-5 gap-3">
                      <select
                        value={maintForm.resourceCode}
                        onChange={(e) => setMaintForm((m) => ({ ...m, resourceCode: e.target.value }))}
                        className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                      >
                        {data.resources.map((r) => (
                          <option key={r.code} value={r.code}>
                            {r.nameEn}
                          </option>
                        ))}
                      </select>
                      <input
                        type="date"
                        value={maintForm.businessDate}
                        onChange={(e) => setMaintForm((m) => ({ ...m, businessDate: e.target.value }))}
                        className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                      />
                      <input
                        type="number"
                        min={6}
                        max={26}
                        value={maintForm.startHour}
                        onChange={(e) => setMaintForm((m) => ({ ...m, startHour: Number(e.target.value) }))}
                        placeholder="Start Hr"
                        className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                      />
                      <input
                        type="number"
                        min={7}
                        max={27}
                        value={maintForm.endHour}
                        onChange={(e) => setMaintForm((m) => ({ ...m, endHour: Number(e.target.value) }))}
                        placeholder="End Hr"
                        className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                      />
                      <input
                        required
                        value={maintForm.reason}
                        onChange={(e) => setMaintForm((m) => ({ ...m, reason: e.target.value }))}
                        placeholder="Maintenance reason"
                        className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                      />
                    </div>
                    <button type="submit" className="px-4 py-2 text-xs font-medium rounded-lg bg-emerald-600 text-white">
                      Add Maintenance Block
                    </button>
                  </form>

                  {data.maintenance.length > 0 && (
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                      <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 text-xs font-semibold">
                        Scheduled Maintenance Blocks
                      </div>
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                          <tr>
                            <th className="text-left px-4 py-2.5">Date</th>
                            <th className="text-left px-4 py-2.5">Resource</th>
                            <th className="text-left px-4 py-2.5">Time Window</th>
                            <th className="text-left px-4 py-2.5">Reason</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                          {data.maintenance.map((m) => (
                            <tr key={m.id}>
                              <td className="px-4 py-2.5 font-mono">{formatDate(m.businessDate)}</td>
                              <td className="px-4 py-2.5 capitalize">{m.resourceCode.replace('_', ' ')}</td>
                              <td className="px-4 py-2.5 font-mono">
                                {formatHour(m.startHour)} – {formatHour(m.endHour)}
                              </td>
                              <td className="px-4 py-2.5 text-zinc-500">{m.reason}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {/* D. CUSTOMER MANAGEMENT & LOYALTY POINTS */}
              {mod === 'customers' && (() => {
                const getTierInfo = (pts: number) =>
                  pts >= 500
                    ? { id: 'gold' as const, label: 'Gold Captain', cls: 'text-amber-500' }
                    : pts >= 250
                      ? { id: 'silver' as const, label: 'Silver Squad', cls: 'text-sky-500' }
                      : { id: 'bronze' as const, label: 'Bronze Member', cls: 'text-zinc-500' };

                const memberUsers = data.users.filter((u) => u.role === 'customer');
                const totalPointsPool = memberUsers.reduce((sum, u) => sum + u.loyaltyPoints, 0);
                const goldCount = memberUsers.filter((u) => u.loyaltyPoints >= 500).length;
                const silverCount = memberUsers.filter((u) => u.loyaltyPoints >= 250 && u.loyaltyPoints < 500).length;
                const userNameMap = new Map(data.users.map((u) => [u.id, u.fullName]));

                const filteredUsers = data.users.filter((u) => {
                  const tier = getTierInfo(u.loyaltyPoints).id;
                  if (custTierFilter !== 'all' && tier !== custTierFilter) return false;
                  if (!custSearch.trim()) return true;
                  const q = custSearch.toLowerCase();
                  return (
                    u.fullName.toLowerCase().includes(q) ||
                    u.email.toLowerCase().includes(q) ||
                    u.customerCode.toLowerCase().includes(q) ||
                    (u.mobile || '').includes(q)
                  );
                });

                return (
                  <div className="space-y-6">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-xl font-bold font-display">{t(lang, 'admCustomers')} &amp; Loyalty Points</h2>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Award bonus points, process counter redemptions (1 pt = ৳1), and track member tiers.
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          exportCsv(
                            'nexus7-customer-loyalty.csv',
                            memberUsers.map((u) => ({
                              customerCode: u.customerCode,
                              fullName: u.fullName,
                              email: u.email,
                              mobile: u.mobile,
                              tier: getTierInfo(u.loyaltyPoints).label,
                              loyaltyPoints: u.loyaltyPoints,
                              preferredSport: u.preferredSport,
                              status: u.status,
                            }))
                          )
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500 transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-emerald-500" />
                        Export Loyalty CSV
                      </button>
                    </div>

                    {/* Loyalty KPI Cards */}
                    <div className="grid grid-cols-2 md:grid-cols-4 gap-4 tabular-nums">
                      <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                        <div className="text-[11px] text-zinc-500">Registered Customers</div>
                        <div className="text-xl font-bold font-mono mt-1">{memberUsers.length}</div>
                      </div>
                      <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                        <div className="text-[11px] text-zinc-500">Active Points Pool</div>
                        <div className="text-xl font-bold font-mono text-emerald-600 dark:text-emerald-400 mt-1">
                          {totalPointsPool.toLocaleString()} pts
                        </div>
                      </div>
                      <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                        <div className="text-[11px] text-zinc-500">Gold Captains (500+ pts)</div>
                        <div className="text-xl font-bold font-mono text-amber-500 mt-1">{goldCount}</div>
                      </div>
                      <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                        <div className="text-[11px] text-zinc-500">Silver Squad (250–499 pts)</div>
                        <div className="text-xl font-bold font-mono text-sky-500 mt-1">{silverCount}</div>
                      </div>
                    </div>

                    {/* Search & Tier Filter */}
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="relative flex-1 min-w-[220px] max-w-sm">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          value={custSearch}
                          onChange={(e) => setCustSearch(e.target.value)}
                          placeholder="Search by name, code, mobile, or email..."
                          className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]"
                        />
                      </div>
                      <div className="flex items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900">
                        {(['all', 'gold', 'silver', 'bronze'] as const).map((tier) => (
                          <button
                            key={tier}
                            type="button"
                            onClick={() => setCustTierFilter(tier)}
                            className={`px-3 py-1 text-xs font-medium rounded-md capitalize ${
                              custTierFilter === tier
                                ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                                : 'text-zinc-500'
                            }`}
                          >
                            {tier}
                          </button>
                        ))}
                      </div>
                    </div>

                    {/* Inline Award / Redeem Form */}
                    {loyaltyModal && (
                      <form
                        onSubmit={handleAdjustLoyalty}
                        className="p-5 rounded-xl border border-emerald-500/60 bg-white dark:bg-[#101614] space-y-4"
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div>
                            <h3 className="text-sm font-semibold">
                              {loyaltyModal.mode === 'award' ? 'Award Loyalty Points' : 'Redeem Loyalty Points'} —{' '}
                              {loyaltyModal.user.fullName}
                            </h3>
                            <p className="text-xs text-zinc-500 font-mono">
                              Current Balance: {loyaltyModal.user.loyaltyPoints} pts ({loyaltyModal.user.customerCode})
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => setLoyaltyModal(null)}
                            className="p-1.5 rounded-lg hover:bg-zinc-100 dark:hover:bg-zinc-900"
                          >
                            <X className="w-4 h-4" />
                          </button>
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                          <input
                            type="number"
                            min={1}
                            max={loyaltyModal.mode === 'redeem' ? loyaltyModal.user.loyaltyPoints : 50000}
                            required
                            value={loyaltyModal.points}
                            onChange={(e) =>
                              setLoyaltyModal((m) => (m ? { ...m, points: Number(e.target.value) } : null))
                            }
                            placeholder="Points"
                            className="px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                          <input
                            required
                            value={loyaltyModal.reason}
                            onChange={(e) =>
                              setLoyaltyModal((m) => (m ? { ...m, reason: e.target.value } : null))
                            }
                            placeholder="Reason (e.g. Tournament MVP Bonus / Counter Discount)"
                            className="sm:col-span-2 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="submit"
                            className={`px-4 py-2 text-xs font-semibold rounded-lg text-white ${
                              loyaltyModal.mode === 'award'
                                ? 'bg-emerald-600 hover:bg-emerald-500'
                                : 'bg-amber-600 hover:bg-amber-500'
                            }`}
                          >
                            {loyaltyModal.mode === 'award'
                              ? `Confirm +${loyaltyModal.points} pts`
                              : `Confirm −${loyaltyModal.points} pts`}
                          </button>
                          <button
                            type="button"
                            onClick={() => setLoyaltyModal(null)}
                            className="px-3.5 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    )}

                    {/* Customer Directory Table */}
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                          <tr>
                            <th className="text-left px-4 py-3">Customer ID</th>
                            <th className="text-left px-4 py-3">Name &amp; Email</th>
                            <th className="text-left px-4 py-3">Mobile</th>
                            <th className="text-left px-4 py-3">Tier / Role</th>
                            <th className="text-right px-4 py-3">Loyalty Points</th>
                            <th className="text-right px-4 py-3">Loyalty Actions</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                          {filteredUsers.map((u) => {
                            const tier = getTierInfo(u.loyaltyPoints);
                            return (
                              <tr key={u.id}>
                                <td className="px-4 py-3 font-mono font-semibold">{u.customerCode}</td>
                                <td className="px-4 py-3">
                                  <div className="font-medium">{u.fullName}</div>
                                  <div className="text-[11px] text-zinc-500">{u.email}</div>
                                </td>
                                <td className="px-4 py-3 font-mono">{u.mobile || '—'}</td>
                                <td className="px-4 py-3">
                                  <div className={`font-semibold ${tier.cls}`}>{tier.label}</div>
                                  <div className="text-[11px] text-zinc-500 capitalize">
                                    {u.role.replace('_', ' ')} · {u.status}
                                  </div>
                                </td>
                                <td className="px-4 py-3 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                  {u.loyaltyPoints.toLocaleString()} pts
                                </td>
                                <td className="px-4 py-3 text-right">
                                  <div className="inline-flex items-center gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setLoyaltyModal({
                                          user: u,
                                          mode: 'award',
                                          points: 50,
                                          reason: 'Loyalty Bonus Award',
                                        })
                                      }
                                      className="px-2.5 py-1 text-[11px] font-medium rounded-md bg-emerald-600/10 text-emerald-700 dark:text-emerald-400 hover:bg-emerald-600 hover:text-white transition-colors"
                                    >
                                      + Award
                                    </button>
                                    <button
                                      type="button"
                                      disabled={u.loyaltyPoints <= 0}
                                      onClick={() =>
                                        setLoyaltyModal({
                                          user: u,
                                          mode: 'redeem',
                                          points: Math.min(50, u.loyaltyPoints),
                                          reason: 'Counter Reward Redemption',
                                        })
                                      }
                                      className="px-2.5 py-1 text-[11px] font-medium rounded-md border border-zinc-200 dark:border-zinc-800 hover:border-amber-500 hover:text-amber-500 disabled:opacity-40 transition-colors"
                                    >
                                      − Redeem
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>

                    {/* Recent Loyalty Points Ledger */}
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                      <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
                        <h3 className="text-sm font-semibold">Recent Loyalty Points Ledger</h3>
                        <span className="text-xs font-mono text-zinc-500">
                          {(data.loyaltyTransactions || []).length} transactions
                        </span>
                      </div>
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                          <tr>
                            <th className="text-left px-4 py-2.5">Member</th>
                            <th className="text-left px-4 py-2.5">Reason</th>
                            <th className="text-right px-4 py-2.5">Points</th>
                            <th className="text-right px-4 py-2.5">Timestamp</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                          {(data.loyaltyTransactions || []).slice(0, 15).map((tx) => (
                            <tr key={tx.id}>
                              <td className="px-4 py-2.5 font-medium">
                                {userNameMap.get(tx.userId) || `Member #${tx.userId}`}
                              </td>
                              <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-400">{tx.reason}</td>
                              <td
                                className={`px-4 py-2.5 text-right font-mono font-semibold ${
                                  tx.pointsDelta >= 0
                                    ? 'text-emerald-600 dark:text-emerald-400'
                                    : 'text-amber-500'
                                }`}
                              >
                                {tx.pointsDelta >= 0 ? `+${tx.pointsDelta}` : tx.pointsDelta} pts
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono text-zinc-500">
                                {formatDateTime(tx.createdAt)}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })()}

              {/* E. PAYMENT VERIFICATION & 72-HOUR REFUNDS */}
              {mod === 'payments' && (
                <div className="space-y-6">
                  <div>
                    <h2 className="text-xl font-bold font-display">{t(lang, 'admPayments')}</h2>
                    <p className="text-xs text-zinc-500 mt-1">
                      Payment verification is server-side and strictly separate from Booking Approval. Refunds under the 72-hour rule require explicit Admin approval.
                    </p>
                  </div>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Payment ID</th>
                          <th className="text-left px-4 py-3">Method & Transaction ID</th>
                          <th className="text-left px-4 py-3">Sender</th>
                          <th className="text-right px-4 py-3">Amount</th>
                          <th className="text-left px-4 py-3">Status</th>
                          <th className="text-right px-4 py-3">Verification</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {data.payments.map((p) => (
                          <tr key={p.id}>
                            <td className="px-4 py-3 font-mono font-semibold">{p.paymentCode}</td>
                            <td className="px-4 py-3 font-mono uppercase">
                              {p.method} · {p.transactionId}
                            </td>
                            <td className="px-4 py-3 font-mono">{p.senderNumber || '—'}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold">{formatBdt(p.amount)}</td>
                            <td className="px-4 py-3 capitalize font-medium">{p.status}</td>
                            <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                              {p.status === 'pending' ? (
                                <>
                                  <button
                                    onClick={() => handleVerifyPayment(p.id, 'verify')}
                                    className="px-2.5 py-1 rounded bg-emerald-600 text-white font-medium"
                                  >
                                    Verify Payment
                                  </button>
                                  <button
                                    onClick={() => handleVerifyPayment(p.id, 'reject')}
                                    className="px-2.5 py-1 rounded border border-red-500/40 text-red-500"
                                  >
                                    Reject
                                  </button>
                                </>
                              ) : (
                                <span className="text-zinc-500">{p.verifiedBy || 'Reviewed'}</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  {/* Refund Queue */}
                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold">72-Hour Refund Requests</h3>
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                          <tr>
                            <th className="text-left px-4 py-2.5">Refund #</th>
                            <th className="text-left px-4 py-2.5">Reason</th>
                            <th className="text-right px-4 py-2.5">Amount</th>
                            <th className="text-left px-4 py-2.5">Status</th>
                            <th className="text-right px-4 py-2.5">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                          {data.refunds.length === 0 ? (
                            <tr>
                              <td colSpan={5} className="px-4 py-6 text-center text-zinc-500">
                                No pending refund requests.
                              </td>
                            </tr>
                          ) : (
                            data.refunds.map((r) => (
                              <tr key={r.id}>
                                <td className="px-4 py-3 font-mono">REF-{r.id}</td>
                                <td className="px-4 py-3">{r.reason}</td>
                                <td className="px-4 py-3 text-right font-mono font-semibold">{formatBdt(r.amount)}</td>
                                <td className="px-4 py-3 capitalize">{r.status}</td>
                                <td className="px-4 py-3 text-right space-x-2">
                                  {r.status === 'pending' && (
                                    <>
                                      <button
                                        onClick={() => handleRefundDecision(r.id, 'approve')}
                                        className="px-2.5 py-1 rounded bg-emerald-600 text-white"
                                      >
                                        Approve Refund
                                      </button>
                                      <button
                                        onClick={() => handleRefundDecision(r.id, 'reject')}
                                        className="px-2.5 py-1 rounded border border-red-500/40 text-red-500"
                                      >
                                        Reject
                                      </button>
                                    </>
                                  )}
                                </td>
                              </tr>
                            ))
                          )}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* F. RECURRING SCHEDULES */}
              {mod === 'recurring' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admRecurring')}</h2>
                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Code</th>
                          <th className="text-left px-4 py-3">Facility & Frequency</th>
                          <th className="text-left px-4 py-3">Dates</th>
                          <th className="text-right px-4 py-3">Occurrences</th>
                          <th className="text-right px-4 py-3">Total / Min Advance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {data.recurring.map((r) => (
                          <tr key={r.id}>
                            <td className="px-4 py-3 font-mono font-semibold">{r.recurringCode}</td>
                            <td className="px-4 py-3 capitalize">
                              {r.facilitySlug.replace('_', ' ')} · {r.frequency}
                            </td>
                            <td className="px-4 py-3 font-mono">
                              {formatDate(r.startDate)} → {formatDate(r.endDate)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono">{r.totalOccurrences}</td>
                            <td className="px-4 py-3 text-right font-mono">
                              {formatBdt(r.totalAmount)} / {formatBdt(r.minAdvanceRequired)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* G. VOUCHERS & GATE ENTRY CHECK-IN VERIFIER */}
              {mod === 'vouchers' && (() => {
                const q = voucherQuery.trim().toLowerCase();
                const filteredVouchers = data.vouchers.filter((v) => {
                  const b = data.bookings.find((bk) => bk.id === v.bookingId);
                  if (!b) return false;
                  if (!q) return true;
                  return (
                    v.voucherCode.toLowerCase().includes(q) ||
                    b.bookingCode.toLowerCase().includes(q) ||
                    b.facilitySlug.toLowerCase().includes(q)
                  );
                });

                return (
                  <div className="space-y-5">
                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div>
                        <h2 className="text-xl font-bold font-display">{t(lang, 'admVouchers')} &amp; Gate Check-In</h2>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Search or scan any VCH / NX7 code to verify gate entry, check remaining due balance, and mark session checked in.
                        </p>
                      </div>
                      <div className="relative min-w-[260px]">
                        <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          value={voucherQuery}
                          onChange={(e) => setVoucherQuery(e.target.value)}
                          placeholder="Verify VCH-7501 or NX7-261122..."
                          className="w-full pl-9 pr-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]"
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                      {filteredVouchers.map((v) => {
                        const b = data.bookings.find((bk) => bk.id === v.bookingId);
                        if (!b) return null;
                        return (
                          <div
                            key={v.id}
                            className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-2.5 flex flex-col justify-between"
                          >
                            <div className="space-y-1.5">
                              <div className="flex items-center justify-between gap-2">
                                <div className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                  {v.voucherCode}
                                </div>
                                <span
                                  className={`text-[11px] font-mono font-semibold ${
                                    b.dueAmount > 0 ? 'text-amber-500' : 'text-emerald-600 dark:text-emerald-400'
                                  }`}
                                >
                                  {b.dueAmount > 0 ? `Due ${formatBdt(b.dueAmount)}` : 'Paid in Full'}
                                </span>
                              </div>
                              <div className="text-xs">
                                {b.bookingCode} · <span className="capitalize">{b.facilitySlug.replace('_', ' ')}</span>
                              </div>
                              <div className="text-xs font-mono text-zinc-500">
                                {formatDate(b.businessDate)} ({formatHour(b.startHour)} – {formatHour(b.endHour)}) · {b.bookingStatus}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 pt-2 border-t border-zinc-100 dark:border-zinc-800">
                              <button
                                type="button"
                                onClick={() => setActiveVoucher({ booking: b, voucher: v })}
                                className="flex-1 py-2 text-xs font-medium rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white"
                              >
                                View QR
                              </button>
                              {b.bookingStatus === 'approved' && (
                                <button
                                  type="button"
                                  onClick={() => handleBookingDecision(b.id, 'complete')}
                                  className="px-3 py-2 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500"
                                >
                                  Check In
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })()}

              {/* H. ADDITIONAL ITEMS & POS MODULE (Section 18 + 32.5) */}
              {mod === 'additional_items' && (
                <div className="space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <h2 className="text-xl font-bold font-display">{t(lang, 'admPos')}</h2>
                    <div className="flex flex-wrap gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900">
                      {(
                        [
                          ['pos', 'POS / Sales Entry'],
                          ['products', 'Products & Menu'],
                          ['inventory', 'Inventory & Purchases'],
                          ['shifts', 'Cash Drawer Shifts'],
                          ['reports', 'Sales & P/L'],
                        ] as const
                      ).map(([id, label]) => (
                        <button
                          key={id}
                          onClick={() => setPosTab(id)}
                          className={`px-3 py-1.5 text-xs font-medium rounded-md ${
                            posTab === id
                              ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                              : 'text-zinc-500'
                          }`}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {posTab === 'pos' && (() => {
                    const filteredPosProducts = data.products.filter((prod) => {
                      if (posCategoryId !== 'all' && prod.categoryId !== posCategoryId) return false;
                      if (!posSearch.trim()) return true;
                      const q = posSearch.toLowerCase();
                      return (
                        prod.nameEn.toLowerCase().includes(q) ||
                        prod.nameBn.toLowerCase().includes(q)
                      );
                    });
                    const cashNum = Number(posCashTendered || 0);
                    const changeDue = posMethod === 'cash' && cashNum > posFinalTotal ? cashNum - posFinalTotal : 0;

                    return (
                      <div className="space-y-6">
                        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                          {/* Left: Search, Categories & Product Grid */}
                          <div className="lg:col-span-8 space-y-4">
                            <div className="flex flex-wrap items-center gap-2.5">
                              <div className="relative flex-1 min-w-[200px]">
                                <Search className="w-3.5 h-3.5 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                                <input
                                  value={posSearch}
                                  onChange={(e) => setPosSearch(e.target.value)}
                                  placeholder="Search coffee, juice, sports gear..."
                                  className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]"
                                />
                              </div>
                              <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-zinc-100 dark:bg-zinc-900">
                                <button
                                  type="button"
                                  onClick={() => setPosCategoryId('all')}
                                  className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                    posCategoryId === 'all'
                                      ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                                      : 'text-zinc-500'
                                  }`}
                                >
                                  All
                                </button>
                                {data.categories.map((cat) => (
                                  <button
                                    key={cat.id}
                                    type="button"
                                    onClick={() => setPosCategoryId(cat.id)}
                                    className={`px-2.5 py-1 text-xs font-medium rounded-md ${
                                      posCategoryId === cat.id
                                        ? 'bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white shadow-sm'
                                        : 'text-zinc-500'
                                    }`}
                                  >
                                    {cat.nameEn}
                                  </button>
                                ))}
                              </div>
                            </div>

                            <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3">
                              {filteredPosProducts.map((prod) => {
                                const inCart = posCart.find((c) => c.productId === prod.id)?.quantity || 0;
                                return (
                                  <button
                                    key={prod.id}
                                    type="button"
                                    disabled={prod.stockQuantity <= 0}
                                    onClick={() => addToPosCart(prod.id)}
                                    className={`p-4 text-left rounded-xl border bg-white dark:bg-[#101614] hover:border-emerald-500 disabled:opacity-45 transition-colors space-y-1.5 ${
                                      inCart > 0
                                        ? 'border-emerald-500/80'
                                        : 'border-zinc-200 dark:border-zinc-800'
                                    }`}
                                  >
                                    <div className="flex justify-between gap-2">
                                      <span className="font-semibold text-xs">{prod.nameEn}</span>
                                      <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">
                                        {formatBdt(prod.sellingPrice)}
                                      </span>
                                    </div>
                                    <div className="flex items-center justify-between text-[11px] font-mono text-zinc-500">
                                      <span>
                                        Stock: {prod.stockQuantity} {prod.unit}
                                      </span>
                                      {inCart > 0 && (
                                        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                          In cart: {inCart}
                                        </span>
                                      )}
                                    </div>
                                  </button>
                                );
                              })}
                            </div>
                          </div>

                          {/* Right: POS Cart, Loyalty Redeem/Earn & Checkout */}
                          <div className="lg:col-span-4 p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4 h-fit">
                            <div className="flex items-center justify-between">
                              <h3 className="text-sm font-semibold">Current POS Sale</h3>
                              {posCart.length > 0 && (
                                <button
                                  type="button"
                                  onClick={() => setPosCart([])}
                                  className="text-[11px] text-red-500 hover:underline"
                                >
                                  Clear
                                </button>
                              )}
                            </div>

                            {posCart.length === 0 ? (
                              <p className="text-xs text-zinc-500">
                                Tap any available product on the left to build an invoice.
                              </p>
                            ) : (
                              <div className="space-y-2.5 tabular-nums">
                                {posCart.map((ci) => {
                                  const p = data.products.find((x) => x.id === ci.productId);
                                  if (!p) return null;
                                  return (
                                    <div key={ci.productId} className="flex items-center justify-between gap-2 text-xs">
                                      <div className="min-w-0">
                                        <div className="font-medium truncate">{p.nameEn}</div>
                                        <div className="text-[11px] font-mono text-zinc-500">
                                          {formatBdt(p.sellingPrice)} each
                                        </div>
                                      </div>
                                      <div className="flex items-center gap-1.5 shrink-0">
                                        <button
                                          type="button"
                                          onClick={() => updatePosCartQty(ci.productId, -1)}
                                          className="p-1 rounded border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500"
                                          aria-label="Decrease quantity"
                                        >
                                          <Minus className="w-3 h-3" />
                                        </button>
                                        <span className="font-mono w-5 text-center">{ci.quantity}</span>
                                        <button
                                          type="button"
                                          onClick={() => updatePosCartQty(ci.productId, 1)}
                                          className="p-1 rounded border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500"
                                          aria-label="Increase quantity"
                                        >
                                          <Plus className="w-3 h-3" />
                                        </button>
                                        <span className="font-mono font-semibold w-14 text-right">
                                          {formatBdt(p.sellingPrice * ci.quantity)}
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            setPosCart((prev) => prev.filter((x) => x.productId !== ci.productId))
                                          }
                                          className="text-red-500 p-0.5"
                                          aria-label="Remove item"
                                        >
                                          <X className="w-3.5 h-3.5" />
                                        </button>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}

                            <div className="space-y-2.5 pt-3 border-t border-zinc-200 dark:border-zinc-800 text-xs">
                              <div className="space-y-1">
                                <label className="text-[11px] text-zinc-500 block">
                                  Member Loyalty Account (Optional)
                                </label>
                                <select
                                  value={posCustomerId}
                                  onChange={(e) => {
                                    const val = e.target.value ? Number(e.target.value) : '';
                                    setPosCustomerId(val);
                                    setPosRedeemPoints(0);
                                  }}
                                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                                >
                                  <option value="">Walk-in Guest (No Loyalty)</option>
                                  {data.users
                                    .filter((u) => u.role === 'customer')
                                    .map((u) => (
                                      <option key={u.id} value={u.id}>
                                        {u.fullName} ({u.customerCode} · {u.loyaltyPoints} pts)
                                      </option>
                                    ))}
                                </select>
                              </div>

                              {selectedPosMember ? (
                                <div className="p-3 rounded-lg border border-emerald-500/30 bg-emerald-500/5 space-y-2 tabular-nums">
                                  <div className="flex items-center justify-between text-[11px]">
                                    <span className="text-zinc-600 dark:text-zinc-300">Available Balance</span>
                                    <span className="font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                      {selectedPosMember.loyaltyPoints} pts
                                    </span>
                                  </div>
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="number"
                                      min={0}
                                      max={Math.min(selectedPosMember.loyaltyPoints, Math.max(0, posSubtotal - posDiscount))}
                                      value={posRedeemPoints}
                                      onChange={(e) => setPosRedeemPoints(Number(e.target.value))}
                                      placeholder="Redeem pts (1pt = ৳1)"
                                      className="flex-1 px-2.5 py-1.5 font-mono rounded-md border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                                    />
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setPosRedeemPoints(
                                          Math.min(selectedPosMember.loyaltyPoints, Math.max(0, posSubtotal - posDiscount))
                                        )
                                      }
                                      className="px-2.5 py-1.5 text-[11px] font-mono rounded-md border border-emerald-500/50 text-emerald-600 dark:text-emerald-400"
                                    >
                                      Max
                                    </button>
                                  </div>
                                  <div className="text-[11px] text-zinc-500">
                                    Earns <span className="font-mono font-semibold text-emerald-600 dark:text-emerald-400">+{posEstimatedEarnPts} pts</span> on this purchase
                                  </div>
                                </div>
                              ) : (
                                <input
                                  value={posCustomer}
                                  onChange={(e) => setPosCustomer(e.target.value)}
                                  placeholder="Walk-in Customer Name (Optional)"
                                  className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                                />
                              )}

                              <div className="grid grid-cols-2 gap-2">
                                <input
                                  type="number"
                                  min={0}
                                  value={posDiscount}
                                  onChange={(e) => setPosDiscount(Number(e.target.value))}
                                  placeholder="Extra Discount (৳)"
                                  className="px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                                />
                                <select
                                  value={posMethod}
                                  onChange={(e) => setPosMethod(e.target.value as typeof posMethod)}
                                  className="px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                                >
                                  <option value="cash">Cash</option>
                                  <option value="bkash">bKash</option>
                                  <option value="nagad">Nagad</option>
                                  <option value="rocket">Rocket</option>
                                  <option value="bank_transfer">Bank</option>
                                </select>
                              </div>

                              {posMethod === 'cash' && posCart.length > 0 && (
                                <div className="grid grid-cols-2 gap-2 items-center tabular-nums">
                                  <input
                                    type="number"
                                    min={0}
                                    value={posCashTendered}
                                    onChange={(e) => setPosCashTendered(e.target.value)}
                                    placeholder="Cash Received (৳)"
                                    className="px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                                  />
                                  <div className="text-right font-mono text-[11px] text-zinc-500">
                                    Change:{' '}
                                    <span className="font-bold text-zinc-900 dark:text-zinc-100">
                                      {formatBdt(changeDue)}
                                    </span>
                                  </div>
                                </div>
                              )}

                              <div className="space-y-1 pt-2 border-t border-zinc-100 dark:border-zinc-800 tabular-nums">
                                {effectiveRedeemPts > 0 && (
                                  <div className="flex justify-between text-[11px] text-emerald-600 dark:text-emerald-400 font-mono">
                                    <span>Loyalty Redemption ({effectiveRedeemPts} pts)</span>
                                    <span>−{formatBdt(effectiveRedeemPts)}</span>
                                  </div>
                                )}
                                <div className="flex justify-between font-mono text-base font-bold">
                                  <span>Net Payable</span>
                                  <span className="text-emerald-600 dark:text-emerald-400">
                                    {formatBdt(posFinalTotal)}
                                  </span>
                                </div>
                              </div>

                              <button
                                type="button"
                                disabled={posCart.length === 0}
                                onClick={handleCheckoutPos}
                                className="w-full py-2.5 font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white transition-colors"
                              >
                                Complete Sale &amp; Generate Invoice
                              </button>
                            </div>
                          </div>
                        </div>

                        {/* Recent POS Counter Sales Table */}
                        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                          <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                            <div>
                              <h3 className="text-sm font-semibold">Recent POS Counter Sales</h3>
                              <p className="text-[11px] text-zinc-500">
                                Live counter invoices synced with inventory stock &amp; cash shift drawer
                              </p>
                            </div>
                            <button
                              type="button"
                              onClick={() =>
                                exportCsv(
                                  'nexus7-pos-sales.csv',
                                  data.sales.map((s) => ({
                                    invoiceCode: s.invoiceCode,
                                    businessDate: formatDate(s.businessDate),
                                    customerName: s.customerName,
                                    totalAmount: s.totalAmount,
                                    totalCost: s.totalCost,
                                    profit: s.totalAmount - s.totalCost,
                                    paymentMethod: s.paymentMethod,
                                    staffName: s.staffName,
                                  }))
                                )
                              }
                              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500"
                            >
                              <Download className="w-3.5 h-3.5 text-emerald-500" />
                              Export POS CSV
                            </button>
                          </div>
                          <table className="w-full text-xs">
                            <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                              <tr>
                                <th className="text-left px-4 py-2.5">Invoice</th>
                                <th className="text-left px-4 py-2.5">Customer &amp; Date</th>
                                <th className="text-left px-4 py-2.5">Items</th>
                                <th className="text-left px-4 py-2.5">Method</th>
                                <th className="text-right px-4 py-2.5">Total</th>
                                <th className="text-right px-4 py-2.5">Receipt</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                              {data.sales.slice(0, 10).map((sale) => (
                                <tr key={sale.id}>
                                  <td className="px-4 py-2.5 font-mono font-semibold">{sale.invoiceCode}</td>
                                  <td className="px-4 py-2.5">
                                    <div className="font-medium">{sale.customerName || 'Walk-in Guest'}</div>
                                    <div className="text-[11px] font-mono text-zinc-500">{formatDate(sale.businessDate)}</div>
                                  </td>
                                  <td className="px-4 py-2.5 text-zinc-600 dark:text-zinc-400">
                                    {(sale.itemsJson || []).map((i) => `${i.name} ×${i.quantity}`).join(', ')}
                                  </td>
                                  <td className="px-4 py-2.5 uppercase font-mono text-[11px]">{sale.paymentMethod}</td>
                                  <td className="px-4 py-2.5 text-right font-mono font-bold text-emerald-600 dark:text-emerald-400">
                                    {formatBdt(sale.totalAmount)}
                                  </td>
                                  <td className="px-4 py-2.5 text-right">
                                    <button
                                      type="button"
                                      onClick={() => setPrintInvoice(sale)}
                                      className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] rounded-md border border-zinc-200 dark:border-zinc-800 hover:border-emerald-500"
                                    >
                                      <Printer className="w-3 h-3" />
                                      Receipt
                                    </button>
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    );
                  })()}

                  {posTab === 'products' && (
                    <div className="space-y-6">
                      <form
                        onSubmit={handleCreateProduct}
                        className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] grid grid-cols-1 sm:grid-cols-4 gap-3"
                      >
                        <select
                          value={newProd.categoryId}
                          onChange={(e) => setNewProd((p) => ({ ...p, categoryId: Number(e.target.value) }))}
                          className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                        >
                          {data.categories.map((c) => (
                            <option key={c.id} value={c.id}>
                              {c.nameEn}
                            </option>
                          ))}
                        </select>
                        <input
                          required
                          value={newProd.nameEn}
                          onChange={(e) => setNewProd((p) => ({ ...p, nameEn: e.target.value }))}
                          placeholder="Product Name (EN)"
                          className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <input
                          required
                          value={newProd.nameBn}
                          onChange={(e) => setNewProd((p) => ({ ...p, nameBn: e.target.value }))}
                          placeholder="Product Name (বাংলা)"
                          className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <input
                          required
                          value={newProd.description}
                          onChange={(e) => setNewProd((p) => ({ ...p, description: e.target.value }))}
                          placeholder="Short description"
                          className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <input
                          type="number"
                          value={newProd.purchasePrice}
                          onChange={(e) => setNewProd((p) => ({ ...p, purchasePrice: Number(e.target.value) }))}
                          placeholder="Purchase Cost"
                          className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <input
                          type="number"
                          value={newProd.sellingPrice}
                          onChange={(e) => setNewProd((p) => ({ ...p, sellingPrice: Number(e.target.value) }))}
                          placeholder="Selling Price"
                          className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <input
                          type="number"
                          value={newProd.stockQuantity}
                          onChange={(e) => setNewProd((p) => ({ ...p, stockQuantity: Number(e.target.value) }))}
                          placeholder="Initial Stock"
                          className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white">
                          <Plus className="w-3.5 h-3.5 inline mr-1" />
                          Add Product
                        </button>
                      </form>

                      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                            <tr>
                              <th className="text-left px-4 py-3">Product</th>
                              <th className="text-right px-4 py-3">Cost / Sell</th>
                              <th className="text-right px-4 py-3">Stock</th>
                              <th className="text-left px-4 py-3">Website Visibility</th>
                              <th className="text-right px-4 py-3">Quick Actions</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                            {data.products.map((p) => (
                              <tr key={p.id}>
                                <td className="px-4 py-3 font-medium">{p.nameEn}</td>
                                <td className="px-4 py-3 text-right font-mono">
                                  {formatBdt(p.purchasePrice)} / {formatBdt(p.sellingPrice)}
                                </td>
                                <td className="px-4 py-3 text-right font-mono">
                                  {p.stockQuantity} {p.unit}
                                </td>
                                <td className="px-4 py-3 capitalize">
                                  {p.isHidden ? 'Hidden from Website' : p.availabilityStatus.replace('_', ' ')}
                                </td>
                                <td className="px-4 py-3 text-right space-x-2 whitespace-nowrap">
                                  <button
                                    onClick={async () => {
                                      await apiFetch(`/api/admin/products/${p.id}`, {
                                        method: 'PUT',
                                        body: JSON.stringify({ isHidden: !p.isHidden }),
                                      });
                                      loadAdmin();
                                    }}
                                    className="text-xs text-zinc-500 hover:text-emerald-500"
                                  >
                                    {p.isHidden ? 'Show' : 'Hide'}
                                  </button>
                                  <button
                                    onClick={async () => {
                                      await apiFetch(`/api/admin/products/${p.id}`, {
                                        method: 'PUT',
                                        body: JSON.stringify({ stockDelta: 10, stockReason: 'purchase', stockNote: '+10 Quick Restock' }),
                                      });
                                      toast(`Added +10 stock to ${p.nameEn}`, 'success');
                                      loadAdmin();
                                    }}
                                    className="text-xs text-emerald-500 font-medium"
                                  >
                                    +10 Stock
                                  </button>
                                  <button
                                    onClick={async () => {
                                      await apiFetch(`/api/admin/products/${p.id}`, {
                                        method: 'PUT',
                                        body: JSON.stringify({ stockDelta: -1, stockReason: 'damaged', stockNote: 'Damaged write-off' }),
                                      });
                                      toast(`Logged -1 damaged unit for ${p.nameEn}`, 'info');
                                      loadAdmin();
                                    }}
                                    className="text-xs text-red-500"
                                  >
                                    -1 Damaged
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {posTab === 'inventory' && (
                    <div className="space-y-6">
                      <form
                        onSubmit={handleRecordPurchase}
                        className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] grid grid-cols-1 sm:grid-cols-5 gap-3"
                      >
                        <input
                          required
                          value={newPurchase.supplierName}
                          onChange={(e) => setNewPurchase((p) => ({ ...p, supplierName: e.target.value }))}
                          placeholder="Supplier Name"
                          className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <select
                          value={newPurchase.productId}
                          onChange={(e) => setNewPurchase((p) => ({ ...p, productId: Number(e.target.value) }))}
                          className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                        >
                          {data.products.map((p) => (
                            <option key={p.id} value={p.id}>
                              {p.nameEn}
                            </option>
                          ))}
                        </select>
                        <input
                          type="number"
                          min={1}
                          value={newPurchase.quantity}
                          onChange={(e) => setNewPurchase((p) => ({ ...p, quantity: Number(e.target.value) }))}
                          placeholder="Qty"
                          className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <input
                          type="number"
                          min={1}
                          value={newPurchase.unitCost}
                          onChange={(e) => setNewPurchase((p) => ({ ...p, unitCost: Number(e.target.value) }))}
                          placeholder="Unit Cost (৳)"
                          className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                        />
                        <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white">
                          Record Purchase
                        </button>
                      </form>

                      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                            <tr>
                              <th className="text-left px-4 py-2.5">Date</th>
                              <th className="text-left px-4 py-2.5">Movement</th>
                              <th className="text-right px-4 py-2.5">Delta</th>
                              <th className="text-left px-4 py-2.5">Note</th>
                              <th className="text-left px-4 py-2.5">Staff</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                            {data.stockMovements.map((sm) => (
                              <tr key={sm.id}>
                                <td className="px-4 py-2.5 font-mono text-zinc-500">{formatDate(sm.createdAt)}</td>
                                <td className="px-4 py-2.5 capitalize">{sm.type}</td>
                                <td
                                  className={`px-4 py-2.5 text-right font-mono font-bold ${
                                    sm.quantityDelta >= 0 ? 'text-emerald-500' : 'text-red-500'
                                  }`}
                                >
                                  {sm.quantityDelta >= 0 ? `+${sm.quantityDelta}` : sm.quantityDelta}
                                </td>
                                <td className="px-4 py-2.5">{sm.note}</td>
                                <td className="px-4 py-2.5 text-zinc-500">{sm.staffName}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}

                  {posTab === 'shifts' && (
                    <div className="space-y-4">
                      <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-wrap items-center justify-between gap-4">
                        {openShift ? (
                          <>
                            <div className="space-y-1">
                              <div className="text-sm font-semibold text-emerald-500">
                                Active Cash Shift · {openShift.staffName} ({formatDate(openShift.businessDate)})
                              </div>
                              <div className="text-xs font-mono text-zinc-500">
                                Opening Cash: {formatBdt(openShift.openingCash)} · Expected Drawer Cash:{' '}
                                <strong>{formatBdt(openShift.expectedCash)}</strong>
                              </div>
                            </div>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                value={closingCash}
                                onChange={(e) => setClosingCash(Number(e.target.value))}
                                placeholder="Counted Cash (৳)"
                                className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                              />
                              <button
                                onClick={() => handleOpenCloseShift('close', openShift.id)}
                                className="px-4 py-2 text-xs font-semibold rounded-lg bg-amber-600 text-white"
                              >
                                Close & Reconcile Shift
                              </button>
                            </div>
                          </>
                        ) : (
                          <>
                            <div className="text-sm font-medium">No active POS Cash Drawer shift open.</div>
                            <div className="flex items-center gap-2">
                              <input
                                type="number"
                                value={openingCash}
                                onChange={(e) => setOpeningCash(Number(e.target.value))}
                                placeholder="Opening Float (৳)"
                                className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                              />
                              <button
                                onClick={() => handleOpenCloseShift('open')}
                                className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white"
                              >
                                Open Cash Shift
                              </button>
                            </div>
                          </>
                        )}
                      </div>

                      {data.shifts.length > 0 && (
                        <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                          <table className="w-full text-xs">
                            <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                              <tr>
                                <th className="text-left px-4 py-2.5">Date</th>
                                <th className="text-left px-4 py-2.5">Staff</th>
                                <th className="text-right px-4 py-2.5">Opening</th>
                                <th className="text-right px-4 py-2.5">Expected</th>
                                <th className="text-right px-4 py-2.5">Closing</th>
                                <th className="text-right px-4 py-2.5">Variance</th>
                                <th className="text-left px-4 py-2.5">Status</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                              {data.shifts.map((sh) => (
                                <tr key={sh.id}>
                                  <td className="px-4 py-2.5 font-mono">{formatDate(sh.businessDate)}</td>
                                  <td className="px-4 py-2.5 font-medium">{sh.staffName}</td>
                                  <td className="px-4 py-2.5 text-right font-mono">{formatBdt(sh.openingCash)}</td>
                                  <td className="px-4 py-2.5 text-right font-mono">{formatBdt(sh.expectedCash)}</td>
                                  <td className="px-4 py-2.5 text-right font-mono">
                                    {sh.closingCash !== null ? formatBdt(sh.closingCash) : '—'}
                                  </td>
                                  <td
                                    className={`px-4 py-2.5 text-right font-mono ${
                                      sh.variance && sh.variance < 0
                                        ? 'text-red-500'
                                        : sh.variance && sh.variance > 0
                                          ? 'text-emerald-500'
                                          : 'text-zinc-500'
                                    }`}
                                  >
                                    {sh.variance !== null ? formatBdt(sh.variance) : '—'}
                                  </td>
                                  <td className="px-4 py-2.5 capitalize">{sh.status}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  )}

                  {posTab === 'reports' && (
                    <div className="space-y-4">
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 tabular-nums">
                        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                          <div className="text-xs text-zinc-500">Total POS Sales</div>
                          <div className="text-xl font-bold font-mono text-emerald-500">
                            {formatBdt(data.kpis.financials.productSalesRevenue)}
                          </div>
                        </div>
                        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                          <div className="text-xs text-zinc-500">Cost of Goods Sold</div>
                          <div className="text-xl font-bold font-mono">
                            {formatBdt(data.kpis.financials.productPurchaseCost)}
                          </div>
                        </div>
                        <div className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                          <div className="text-xs text-zinc-500">Product Gross Profit</div>
                          <div className="text-xl font-bold font-mono text-emerald-500">
                            {formatBdt(data.kpis.financials.productGrossProfit)}
                          </div>
                        </div>
                      </div>

                      <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                            <tr>
                              <th className="text-left px-4 py-3">Invoice</th>
                              <th className="text-left px-4 py-3">Customer / Staff</th>
                              <th className="text-left px-4 py-3">Method</th>
                              <th className="text-right px-4 py-3">Total</th>
                              <th className="text-right px-4 py-3">Receipt</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                            {data.sales.map((s) => (
                              <tr key={s.id}>
                                <td className="px-4 py-3 font-mono font-semibold">{s.invoiceCode}</td>
                                <td className="px-4 py-3">
                                  {s.customerName} · <span className="text-zinc-500">{s.staffName}</span>
                                </td>
                                <td className="px-4 py-3 uppercase font-mono">{s.paymentMethod}</td>
                                <td className="px-4 py-3 text-right font-mono font-bold">{formatBdt(s.totalAmount)}</td>
                                <td className="px-4 py-3 text-right">
                                  <button
                                    onClick={() => setPrintInvoice(s)}
                                    className="text-emerald-500 hover:underline inline-flex items-center gap-1"
                                  >
                                    <Printer className="w-3.5 h-3.5" />
                                    Invoice
                                  </button>
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* I. TOURNAMENTS */}
              {mod === 'tournaments' && (
                <div className="space-y-6">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admTournaments')}</h2>
                  <form
                    onSubmit={handleCreateTournament}
                    className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] grid grid-cols-1 sm:grid-cols-4 gap-3"
                  >
                    <input
                      required
                      value={turForm.name}
                      onChange={(e) => setTurForm((x) => ({ ...x, name: e.target.value }))}
                      placeholder="Tournament Name"
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <select
                      value={turForm.sportCategory}
                      onChange={(e) => setTurForm((x) => ({ ...x, sportCategory: e.target.value }))}
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                    >
                      <option>Football</option>
                      <option>Cricket</option>
                      <option>Mini Bar</option>
                      <option>Badminton</option>
                      <option>8-Ball Pool</option>
                    </select>
                    <input
                      type="number"
                      value={turForm.registrationFee}
                      onChange={(e) => setTurForm((x) => ({ ...x, registrationFee: Number(e.target.value) }))}
                      placeholder="Entry Fee (৳)"
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <input
                      type="number"
                      value={turForm.prizeMoney}
                      onChange={(e) => setTurForm((x) => ({ ...x, prizeMoney: Number(e.target.value) }))}
                      placeholder="Prize Pool (৳)"
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <input
                      type="date"
                      value={turForm.startDate}
                      onChange={(e) => setTurForm((x) => ({ ...x, startDate: e.target.value }))}
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <input
                      type="date"
                      value={turForm.endDate}
                      onChange={(e) => setTurForm((x) => ({ ...x, endDate: e.target.value }))}
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <input
                      value={turForm.description}
                      onChange={(e) => setTurForm((x) => ({ ...x, description: e.target.value }))}
                      placeholder="Description"
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white">
                      Create Tournament
                    </button>
                  </form>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    {data.tournaments.map((tur) => {
                      const tTeams = data.teams.filter((tm) => tm.tournamentId === tur.id);
                      return (
                        <div
                          key={tur.id}
                          className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-3"
                        >
                          <div className="flex justify-between text-xs font-mono text-zinc-500">
                            <span>{tur.tournamentCode}</span>
                            <span className="capitalize text-emerald-500">{tur.status.replace('_', ' ')}</span>
                          </div>
                          <h3 className="font-bold font-display">{tur.name}</h3>
                          <div className="text-xs font-mono text-zinc-500">
                            {tur.sportCategory} · {formatDate(tur.startDate)} – {formatDate(tur.endDate)} · {tTeams.length}/{tur.maxTeams} teams · Prize {formatBdt(tur.prizeMoney)}
                          </div>
                          <button
                            onClick={async () => {
                              try {
                                await apiFetch(`/api/admin/tournaments/${tur.id}/generate-fixtures`, { method: 'POST' });
                                toast('Fixtures auto-generated!', 'success');
                                loadAdmin();
                              } catch (err: unknown) {
                                toast(err instanceof Error ? err.message : 'Could not generate fixtures', 'error');
                              }
                            }}
                            className="px-3.5 py-2 text-xs font-medium rounded-lg border border-emerald-500/40 text-emerald-600 dark:text-emerald-400"
                          >
                            Auto-Generate Match Fixtures
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* J. PLAYER COMMUNITY MODERATION */}
              {mod === 'community' && (
                <div className="space-y-4">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admCommunity')}</h2>
                  <div className="space-y-2.5">
                    {data.playerRequests.map((req) => (
                      <div
                        key={req.id}
                        className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-wrap items-center justify-between gap-4"
                      >
                        <div>
                          <div className="text-sm font-semibold">
                            {req.sportName} · Host: {req.creatorName} ({formatDate(req.playDate)} · {req.playTime})
                          </div>
                          <p className="text-xs text-zinc-500 mt-0.5">{req.description}</p>
                        </div>
                        <button
                          onClick={async () => {
                            await apiFetch(`/api/admin/community/${req.id}/moderate`, {
                              method: 'PUT',
                              body: JSON.stringify({ status: req.status === 'open' ? 'removed' : 'open' }),
                            });
                            loadAdmin();
                          }}
                          className="px-3 py-1.5 text-xs font-medium rounded-lg border border-zinc-300 dark:border-zinc-700"
                        >
                          {req.status === 'open' ? 'Remove Post' : 'Restore Post'}
                        </button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* K. DISCOUNTS & LOYALTY */}
              {mod === 'discounts' && (
                <div className="space-y-6">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admDiscounts')}</h2>
                  <form
                    onSubmit={handleCreateDiscount}
                    className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] grid grid-cols-1 sm:grid-cols-5 gap-3"
                  >
                    <input
                      required
                      value={discForm.code}
                      onChange={(e) => setDiscForm((d) => ({ ...d, code: e.target.value.toUpperCase() }))}
                      placeholder="Coupon Code"
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <input
                      required
                      value={discForm.name}
                      onChange={(e) => setDiscForm((d) => ({ ...d, name: e.target.value }))}
                      placeholder="Campaign Name"
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <select
                      value={discForm.type}
                      onChange={(e) => setDiscForm((d) => ({ ...d, type: e.target.value as 'percentage' | 'fixed' }))}
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                    >
                      <option value="percentage">Percentage (%)</option>
                      <option value="fixed">Fixed Amount (৳)</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={discForm.value}
                      onChange={(e) => setDiscForm((d) => ({ ...d, value: Number(e.target.value) }))}
                      placeholder="Value"
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white">
                      Add Coupon
                    </button>
                  </form>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Code</th>
                          <th className="text-left px-4 py-3">Title & Category</th>
                          <th className="text-right px-4 py-3">Value</th>
                          <th className="text-right px-4 py-3">Uses</th>
                          <th className="text-right px-4 py-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {data.discounts.map((d) => (
                          <tr key={d.id}>
                            <td className="px-4 py-3 font-mono font-bold text-emerald-500">{d.code}</td>
                            <td className="px-4 py-3">
                              {d.name} · <span className="text-zinc-500 capitalize">{d.category.replace('_', ' ')}</span>
                            </td>
                            <td className="px-4 py-3 text-right font-mono">
                              {d.type === 'percentage' ? `${d.value}%` : formatBdt(d.value)}
                            </td>
                            <td className="px-4 py-3 text-right font-mono">{d.usageCount}</td>
                            <td className="px-4 py-3 text-right">
                              <button
                                onClick={async () => {
                                  await apiFetch(`/api/admin/discounts/${d.id}/toggle`, { method: 'PUT' });
                                  loadAdmin();
                                }}
                                className="text-xs font-medium text-emerald-500 hover:underline"
                              >
                                {d.isActive ? 'Active (Disable)' : 'Paused (Enable)'}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* L. FINANCIAL MANAGEMENT (Revenue Breakdown & Expenses) */}
              {mod === 'finance' && (
                <div className="space-y-6">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admFinance')}</h2>
                  <div className="grid grid-cols-2 lg:grid-cols-6 gap-4 tabular-nums">
                    {[
                      { label: 'Total Revenue', value: formatBdt(data.kpis.financials.totalRevenue), accent: true },
                      { label: 'Booking Revenue', value: formatBdt(data.kpis.financials.bookingRevenueTotal) },
                      { label: 'POS Sales Revenue', value: formatBdt(data.kpis.financials.productSalesRevenue) },
                      { label: 'Total Expenses', value: formatBdt(data.kpis.financials.totalExpenses) },
                      { label: 'Net Profit', value: formatBdt(data.kpis.financials.netProfit), accent: data.kpis.financials.netProfit >= 0 },
                      { label: 'Outstanding Due', value: formatBdt(data.kpis.financials.outstandingDue) },
                    ].map((card) => (
                      <div
                        key={card.label}
                        className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]"
                      >
                        <div className="text-[11px] text-zinc-500">{card.label}</div>
                        <div className={`text-lg font-bold font-mono mt-1 ${card.accent ? 'text-emerald-500' : ''}`}>
                          {card.value}
                        </div>
                      </div>
                    ))}
                  </div>

                  <form
                    onSubmit={handleAddExpense}
                    className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] grid grid-cols-1 sm:grid-cols-5 gap-3"
                  >
                    <select
                      value={expForm.category}
                      onChange={(e) => setExpForm((x) => ({ ...x, category: e.target.value }))}
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950"
                    >
                      <option value="product_purchase">Product Purchase</option>
                      <option value="staff_salary">Staff Salary</option>
                      <option value="electricity">Electricity</option>
                      <option value="maintenance">Maintenance</option>
                      <option value="facility_expenses">Facility Expenses</option>
                      <option value="marketing">Marketing</option>
                      <option value="other">Other Expenses</option>
                    </select>
                    <input
                      required
                      value={expForm.title}
                      onChange={(e) => setExpForm((x) => ({ ...x, title: e.target.value }))}
                      placeholder="Expense Title"
                      className="px-3 py-2 text-xs rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent sm:col-span-2"
                    />
                    <input
                      type="number"
                      min={1}
                      value={expForm.amount}
                      onChange={(e) => setExpForm((x) => ({ ...x, amount: Number(e.target.value) }))}
                      placeholder="Amount (৳)"
                      className="px-3 py-2 text-xs font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                    />
                    <button type="submit" className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white">
                      Log Expense
                    </button>
                  </form>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">Date</th>
                          <th className="text-left px-4 py-3">Category</th>
                          <th className="text-left px-4 py-3">Title</th>
                          <th className="text-right px-4 py-3">Amount</th>
                          <th className="text-left px-4 py-3">Recorded By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 tabular-nums">
                        {data.expenses.map((ex) => (
                          <tr key={ex.id}>
                            <td className="px-4 py-3 font-mono">{formatDate(ex.businessDate)}</td>
                            <td className="px-4 py-3 capitalize">{ex.category.replace('_', ' ')}</td>
                            <td className="px-4 py-3 font-medium">{ex.title}</td>
                            <td className="px-4 py-3 text-right font-mono font-semibold text-red-500">
                              -{formatBdt(ex.amount)}
                            </td>
                            <td className="px-4 py-3 text-zinc-500">{ex.recordedBy}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* M. STAFF & ROLES */}
              {mod === 'staff' && (
                <div className="space-y-6">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admStaff')}</h2>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    {data.roles.map((r) => (
                      <div
                        key={r.role}
                        className="p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-1.5"
                      >
                        <div className="font-semibold text-sm">{r.label}</div>
                        <p className="text-xs text-zinc-500">{r.description}</p>
                        <div className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400 pt-1">
                          {r.modulesJson.length} modules permitted
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                        <tr>
                          <th className="text-left px-4 py-3">User</th>
                          <th className="text-left px-4 py-3">Email</th>
                          <th className="text-left px-4 py-3">Assigned Role</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                        {data.users.map((u) => (
                          <tr key={u.id}>
                            <td className="px-4 py-3 font-medium">{u.fullName}</td>
                            <td className="px-4 py-3 font-mono text-zinc-500">{u.email}</td>
                            <td className="px-4 py-3">
                              <select
                                value={u.role}
                                disabled={user?.role !== 'super_admin'}
                                onChange={async (e) => {
                                  await apiFetch(`/api/admin/users/${u.id}/role`, {
                                    method: 'PUT',
                                    body: JSON.stringify({ role: e.target.value }),
                                  });
                                  toast(`Role updated for ${u.fullName}`, 'success');
                                  loadAdmin();
                                }}
                                className="px-2.5 py-1.5 rounded border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-zinc-950 text-xs"
                              >
                                <option value="customer">Customer</option>
                                <option value="super_admin">Super Admin</option>
                                <option value="admin">Admin</option>
                                <option value="manager">Manager</option>
                                <option value="accountant">Accountant</option>
                                <option value="booking_staff">Booking Staff</option>
                                <option value="sales_staff">Sales Staff</option>
                                <option value="viewer">Viewer</option>
                              </select>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* N. NOTIFICATIONS */}
              {mod === 'notifications' && (
                <div className="space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <h2 className="text-xl font-bold font-display">{t(lang, 'admNotifications')}</h2>
                      <p className="text-xs text-zinc-500 mt-0.5 font-mono tabular-nums">
                        {data.notifications.filter((n) => !n.isRead).length} unread · {data.notifications.length} total
                      </p>
                    </div>
                    {data.notifications.some((n) => !n.isRead) && (
                      <button
                        onClick={handleMarkAllNotificationsRead}
                        className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] hover:border-emerald-500 transition-colors"
                      >
                        <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        Mark All Read
                      </button>
                    )}
                  </div>
                  <div className="space-y-2.5">
                    {data.notifications.map((n) => {
                      const unread = !n.isRead;
                      return (
                        <div
                          key={n.id}
                          className={`p-4 rounded-xl border flex justify-between gap-4 ${
                            unread
                              ? 'border-emerald-500/40 bg-emerald-500/[0.03] dark:bg-emerald-500/[0.05]'
                              : 'border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]'
                          }`}
                        >
                          <div>
                            <div className="flex items-center gap-2">
                              <span className="text-sm font-semibold">{n.title}</span>
                              {unread && (
                                <span className="text-[10px] font-mono uppercase tracking-wider text-emerald-600 dark:text-emerald-400 font-semibold">
                                  Unread
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-zinc-500 mt-0.5">{n.message}</p>
                          </div>
                          <span className="text-[11px] font-mono tabular-nums text-zinc-500 shrink-0">
                            {formatDateTime(n.createdAt)}
                          </span>
                        </div>
                      );
                    })}
                    {data.notifications.length === 0 && (
                      <div className="p-8 text-center text-xs text-zinc-500 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614]">
                        No operational notifications yet.
                      </div>
                    )}
                  </div>
                </div>
              )}

              {/* O. REPORTS & DOWNLOAD CENTER */}
              {mod === 'reports' && (
                <AdminReportsCenter
                  kpis={data.kpis}
                  bookings={data.bookings}
                  payments={data.payments}
                  sales={data.sales}
                  users={data.users}
                  expenses={data.expenses}
                  loyaltyTransactions={data.loyaltyTransactions || []}
                  facilityChartData={facilityChartData}
                />
              )}

              {/* P. SECURITY, SETTINGS & AUDIT LOGS */}
              {mod === 'settings' && (
                <div className="space-y-6">
                  <h2 className="text-xl font-bold font-display">{t(lang, 'admSettings')}</h2>

                  <div className="grid lg:grid-cols-2 gap-4">
                    {/* Payment Accounts Configuration */}
                    <form
                      onSubmit={handleSavePaymentAccounts}
                      className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-3"
                    >
                      <div>
                        <h3 className="text-sm font-semibold">Public Checkout Payment Accounts</h3>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Displayed to customers during online slot booking checkout.
                        </p>
                      </div>
                      <div className="space-y-2.5 text-xs">
                        <div>
                          <label className="block text-zinc-500 mb-1">bKash Merchant / Personal</label>
                          <input
                            value={paymentForm.bkash}
                            onChange={(e) => setPaymentForm((p) => ({ ...p, bkash: e.target.value }))}
                            placeholder="01711-000007 (Merchant)"
                            className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-zinc-500 mb-1">Nagad Merchant / Personal</label>
                          <input
                            value={paymentForm.nagad}
                            onChange={(e) => setPaymentForm((p) => ({ ...p, nagad: e.target.value }))}
                            placeholder="01811-000007 (Merchant)"
                            className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-zinc-500 mb-1">Rocket Account</label>
                          <input
                            value={paymentForm.rocket}
                            onChange={(e) => setPaymentForm((p) => ({ ...p, rocket: e.target.value }))}
                            placeholder="01911-000007-2"
                            className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-zinc-500 mb-1">Bank Transfer Account</label>
                          <input
                            value={paymentForm.bank_transfer}
                            onChange={(e) => setPaymentForm((p) => ({ ...p, bank_transfer: e.target.value }))}
                            placeholder="City Bank PLC · A/C 1403982100007 · Gulshan Branch"
                            className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
                      >
                        {savingSettings ? 'Saving...' : 'Save Payment Accounts'}
                      </button>
                    </form>

                    {/* Venue Contact, Address & Map Settings */}
                    <form
                      onSubmit={handleSaveContactInfo}
                      className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-3"
                    >
                      <div>
                        <h3 className="text-sm font-semibold">Arena Contact, Address & Location Map</h3>
                        <p className="text-xs text-zinc-500 mt-0.5">
                          Updates the public website contact section, map embed, and voucher footer.
                        </p>
                      </div>
                      <div className="grid sm:grid-cols-2 gap-2.5 text-xs">
                        <div>
                          <label className="block text-zinc-500 mb-1">Hotline Phone</label>
                          <input
                            value={contactForm.phone}
                            onChange={(e) => setContactForm((c) => ({ ...c, phone: e.target.value }))}
                            placeholder="+880 1711-000007"
                            className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div>
                          <label className="block text-zinc-500 mb-1">Support Email</label>
                          <input
                            type="email"
                            value={contactForm.email}
                            onChange={(e) => setContactForm((c) => ({ ...c, email: e.target.value }))}
                            placeholder="bookings@nexus7sports.com"
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-zinc-500 mb-1">Address (English)</label>
                          <input
                            value={contactForm.addressEn}
                            onChange={(e) => setContactForm((c) => ({ ...c, addressEn: e.target.value }))}
                            placeholder="Plot 7, Sports Arena Road, Dhaka 1212"
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-zinc-500 mb-1">Address (বাংলা)</label>
                          <input
                            value={contactForm.addressBn}
                            onChange={(e) => setContactForm((c) => ({ ...c, addressBn: e.target.value }))}
                            placeholder="প্লট ৭, স্পোর্টস অ্যারেনা রোড, ঢাকা ১২১২"
                            className="w-full px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                        <div className="sm:col-span-2">
                          <label className="block text-zinc-500 mb-1">Google Maps Embed URL</label>
                          <input
                            value={contactForm.mapEmbedUrl}
                            onChange={(e) => setContactForm((c) => ({ ...c, mapEmbedUrl: e.target.value }))}
                            placeholder="https://www.google.com/maps/embed?..."
                            className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                          />
                        </div>
                      </div>
                      <button
                        type="submit"
                        disabled={savingSettings}
                        className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors"
                      >
                        {savingSettings ? 'Saving...' : 'Save Contact & Map'}
                      </button>
                    </form>
                  </div>

                  <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] space-y-4">
                    <h3 className="text-sm font-semibold">Feature & Policy Controls</h3>
                    <div className="flex items-center justify-between py-2 border-b border-zinc-200 dark:border-zinc-800">
                      <div>
                        <div className="text-sm font-medium">Player Rating & Review System</div>
                        <div className="text-xs text-zinc-500">
                          Disabled in v1.0 per Blueprint Section 15 & 30.24. Enable when ready.
                        </div>
                      </div>
                      <button
                        onClick={async () => {
                          const next = !Boolean(bookingPolicy.playerRatingEnabled);
                          await apiFetch('/api/admin/settings/booking_policy', {
                            method: 'PUT',
                            body: JSON.stringify({ valueJson: { ...bookingPolicy, playerRatingEnabled: next } }),
                          });
                          toast(`Player Rating ${next ? 'Enabled' : 'Disabled'}`, 'success');
                          loadAdmin();
                        }}
                        className={`px-3.5 py-1.5 text-xs font-semibold rounded-lg ${
                          bookingPolicy.playerRatingEnabled
                            ? 'bg-emerald-600 text-white'
                            : 'border border-zinc-300 dark:border-zinc-700'
                        }`}
                      >
                        {bookingPolicy.playerRatingEnabled ? 'Enabled' : 'Disabled (Default)'}
                      </button>
                    </div>
                  </div>

                  {/* Manual Full Database Backup (JSON) */}
                  {(user?.role === 'super_admin' || user?.role === 'admin') && (
                    <div className="p-5 rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] flex flex-wrap items-center justify-between gap-4">
                      <div className="space-y-1">
                        <h3 className="text-sm font-semibold">Manual Database Backup (JSON)</h3>
                        <p className="text-xs text-zinc-500">
                          Download a complete local JSON snapshot of all 26 persistent database collections (bookings, payments, customers, POS sales, inventory, loyalty ledger, tournaments, settings, and audit logs).
                        </p>
                      </div>
                      <button
                        type="button"
                        onClick={handleDownloadDatabaseBackup}
                        disabled={exportingDb}
                        className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold rounded-lg bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white transition-colors shrink-0"
                      >
                        <Database className="w-4 h-4" />
                        {exportingDb ? 'Exporting JSON...' : 'Export Database JSON'}
                      </button>
                    </div>
                  )}

                  <div className="space-y-3">
                    <h3 className="text-sm font-semibold">Immutable Security & Operations Audit Log</h3>
                    <div className="rounded-xl border border-zinc-200 dark:border-zinc-800 bg-white dark:bg-[#101614] overflow-x-auto">
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50 dark:bg-zinc-900 text-zinc-500">
                          <tr>
                            <th className="text-left px-4 py-2.5">Timestamp</th>
                            <th className="text-left px-4 py-2.5">Actor</th>
                            <th className="text-left px-4 py-2.5">Action</th>
                            <th className="text-left px-4 py-2.5">Details</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
                          {data.auditLogs.map((log) => (
                            <tr key={log.id}>
                              <td className="px-4 py-2.5 font-mono text-zinc-500">
                                {formatDateTime(log.createdAt)}
                              </td>
                              <td className="px-4 py-2.5 font-mono">
                                {log.actorEmail} ({log.actorRole})
                              </td>
                              <td className="px-4 py-2.5 font-mono font-semibold text-emerald-500">{log.action}</td>
                              <td className="px-4 py-2.5 text-zinc-500">
                                {log.entityType}:{log.entityId} · {log.details}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}
            </>
          )}
        </main>
      </div>

      {/* Edit Facility Pricing Modal */}
      {editingFacility && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <form
            onSubmit={handleSaveFacility}
            className="w-full max-w-md bg-white dark:bg-[#101614] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-4"
          >
            <h3 className="text-lg font-bold font-display">Configure {editingFacility.nameEn}</h3>
            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="block text-zinc-500 mb-1">Normal Price (৳)</label>
                <input
                  type="number"
                  value={editingFacility.normalPrice}
                  onChange={(e) => setEditingFacility({ ...editingFacility, normalPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                />
              </div>
              <div>
                <label className="block text-zinc-500 mb-1">Peak Price (৳)</label>
                <input
                  type="number"
                  value={editingFacility.peakPrice}
                  onChange={(e) => setEditingFacility({ ...editingFacility, peakPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                />
              </div>
              <div>
                <label className="block text-zinc-500 mb-1">Peak Start Hr (6–26)</label>
                <input
                  type="number"
                  min={6}
                  max={26}
                  value={editingFacility.peakStartHour}
                  onChange={(e) => setEditingFacility({ ...editingFacility, peakStartHour: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                />
              </div>
              <div>
                <label className="block text-zinc-500 mb-1">Peak End Hr (7–27)</label>
                <input
                  type="number"
                  min={7}
                  max={27}
                  value={editingFacility.peakEndHour}
                  onChange={(e) => setEditingFacility({ ...editingFacility, peakEndHour: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                />
              </div>
              <div>
                <label className="block text-zinc-500 mb-1">Weekend Price (৳)</label>
                <input
                  type="number"
                  value={editingFacility.weekendPrice}
                  onChange={(e) => setEditingFacility({ ...editingFacility, weekendPrice: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                />
              </div>
              <div>
                <label className="block text-zinc-500 mb-1">Capacity</label>
                <input
                  type="number"
                  min={1}
                  value={editingFacility.capacity}
                  onChange={(e) => setEditingFacility({ ...editingFacility, capacity: Number(e.target.value) })}
                  className="w-full px-3 py-2 font-mono rounded-lg border border-zinc-200 dark:border-zinc-800 bg-transparent"
                />
              </div>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <input
                type="checkbox"
                checked={editingFacility.isActive}
                onChange={(e) => setEditingFacility({ ...editingFacility, isActive: e.target.checked })}
              />
              Facility Active & Open for Bookings
            </label>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setEditingFacility(null)}
                className="px-4 py-2 text-xs rounded-lg border border-zinc-300 dark:border-zinc-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-600 text-white"
              >
                <Check className="w-3.5 h-3.5" />
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Printable POS Invoice Modal */}
      {printInvoice && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-white dark:bg-[#101614] border border-zinc-200 dark:border-zinc-800 rounded-xl p-6 space-y-4">
            <div className="flex items-center justify-between border-b border-zinc-200 dark:border-zinc-800 pb-3">
              <div>
                <div className="font-bold font-display text-lg">NEXUS 7 POS Invoice</div>
                <div className="font-mono text-xs text-emerald-500">{printInvoice.invoiceCode}</div>
              </div>
              <div className="flex gap-2 no-print">
                <button
                  onClick={() => window.print()}
                  className="px-3 py-1.5 text-xs rounded-lg bg-emerald-600 text-white"
                >
                  Print
                </button>
                <button onClick={() => setPrintInvoice(null)} className="p-1.5 text-zinc-500">
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="space-y-2 text-xs">
              {printInvoice.itemsJson.map((it, idx) => (
                <div key={idx} className="flex justify-between font-mono">
                  <span>
                    {it.name} × {it.quantity}
                  </span>
                  <span>{formatBdt(it.lineTotal)}</span>
                </div>
              ))}
            </div>
            <div className="border-t border-zinc-200 dark:border-zinc-800 pt-3 space-y-1 text-xs font-mono">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{formatBdt(printInvoice.subtotal)}</span>
              </div>
              <div className="flex justify-between text-zinc-500">
                <span>Discount</span>
                <span>-{formatBdt(printInvoice.discount)}</span>
              </div>
              <div className="flex justify-between font-bold text-sm pt-1">
                <span>Total Paid ({printInvoice.paymentMethod.toUpperCase()})</span>
                <span className="text-emerald-500">{formatBdt(printInvoice.totalAmount)}</span>
              </div>
              <div className="text-[11px] text-zinc-500 pt-2">
                Staff: {printInvoice.staffName} · Date: {formatDate(printInvoice.businessDate)}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeVoucher && (
        <VoucherModal
          booking={activeVoucher.booking}
          voucher={activeVoucher.voucher}
          onClose={() => setActiveVoucher(null)}
        />
      )}

      {showCounterBooking && data && (
        <BookingModal
          facilities={data.facilities}
          paymentAccounts={(data.settings?.payment_accounts || {}) as Record<string, string>}
          initialDate={data.kpis.businessDate}
          onClose={() => setShowCounterBooking(false)}
          onSuccess={() => {
            setShowCounterBooking(false);
            loadAdmin();
          }}
        />
      )}
    </div>
  );
}

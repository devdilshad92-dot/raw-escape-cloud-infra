import { useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, Clock, IndianRupee, MoreHorizontal, Users } from 'lucide-react';
import {
  downloadBookingsExport,
  fetchAdminBookings,
  initiateAdminRefund,
  recordAdminOfflinePayment,
  toggleAdminBookingCheckIn,
  toggleAdminForestPermit,
  updateAdminBookingRoster,
  updateAdminBookingStatus,
} from '../../services/adminCmsApi';
import { ApiError } from '../../services/apiError';
import { newIdempotencyKey } from '../../services/financeOpsApi';
import { runBulkBookingAction } from '../../services/productivityApi';
import type {
  AdminBatch,
  AdminBookingStatusUpdateInput,
  AdminBookingSummary,
  AdminTravelerRosterItemInput,
  AdminTrip,
  BalancePaymentMethod,
} from '../../types/admin';
import type { IdProofType } from '../../types/booking';
import type { WhatsAppTemplatesConfig } from '../../types/landing';
import type { BookingBulkAction } from '../../types/productivity';
import { saveBlob } from '../../utils/download';
import { describeGearLine } from '../../utils/gear';
import { isRosterStale, ROSTER_RELOAD_FAILED } from '../../utils/rosterRevision';
import {
  loadSavedViews,
  makeViewId,
  MAX_SAVED_VIEWS,
  persistSavedViews,
  type SavedBookingView,
  type SavedBookingViewFilters,
} from '../../utils/savedBookingViews';
import { BookingDetailDrawer } from './bookings/BookingDetailDrawer';
import { SavedViewsBar } from './bookings/SavedViewsBar';
import { paginateItems, TablePagination } from './TablePagination';
import { TravelerIdPhotoLinks } from './TravelerIdPhotoLinks';
import { PaymentProofControl } from './PaymentProofControl';
import {
  ADMIN_TABLE_ACTION_BTN,
  ADMIN_TABLE_TD,
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  ADMIN_TABLE_TR,
  ADMIN_TABLE_WRAP,
  statusBadgeClass,
  StudioFormHeader,
} from './AdminFormPrimitives';
import { holdsSeats, isTravelling } from '../../utils/bookingStatus';
import {
  BOOKING_OPTIONAL_COLUMNS,
  type BookingOptionalColumnKey,
} from '../../utils/adminPreferences';

interface AdminBookingsSectionProps {
  bookings: AdminBookingSummary[];
  batches?: AdminBatch[];
  trips?: AdminTrip[];
  whatsappTemplates?: WhatsAppTemplatesConfig | null;
  canUpdateStatus: boolean;
  canInitiateRefund: boolean;
  canUseMessageTemplates?: boolean;
  /** Record an advance booking's balance collected offline. */
  canRecordBalance?: boolean;
  /** Ground actions (check-in, forest permit); defaults to `canUpdateStatus`. */
  canToggleFieldOps?: boolean;
  /** Full customer ID photos inside the roster editor (`can_view_id_photos`). */
  canViewIdPhotos?: boolean;
  getToken: () => Promise<string | null>;
  onBookingsChange: (next: AdminBookingSummary[]) => void;
  /** Jump to the dedicated Offline Booking (WhatsApp Desk) section. */
  onOpenOfflineDesk?: () => void;
  /** External search override (e.g. from the command palette). */
  initialSearch?: { query: string; nonce: number } | null;
  /** Per-admin key for saved views in localStorage. */
  adminId?: string;
  /** URL-synced open booking drawer id (controlled when provided). */
  openBookingId?: string | null;
  onOpenBooking?: (bookingId: string) => void;
  onCloseBooking?: () => void;
  canTransferBookings?: boolean;
  canBulkBookingOps?: boolean;
  canMarkNoShow?: boolean;
  canDownloadReceipts?: boolean;
  canViewBilling?: boolean;
  canManageInvitations?: boolean;
  canManageOrganizations?: boolean;
  canManageBilling?: boolean;
  canDownloadLeaderReceipts?: boolean;
  /** Optional columns hidden by the admin's personal preference (reference & status stay visible). */
  hiddenColumns?: BookingOptionalColumnKey[];
  onToggleColumn?: (column: BookingOptionalColumnKey) => void;
}

const BOOKING_STATUS_FILTERS = [
  'ALL',
  'CONFIRMED',
  'COMPLETED',
  'DROPPED',
  'RESERVED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'EXPIRED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
];

const SOURCE_FILTERS = [
  { value: 'ALL', label: 'All Channels' },
  { value: 'WEBSITE', label: 'Website Only' },
  { value: 'OFFLINE', label: 'Offline / WhatsApp' },
];

const STATUS_PILLS = [
  { value: 'ALL', label: 'All' },
  { value: 'CONFIRMED', label: 'Confirmed' },
  { value: 'RESERVED', label: 'Reserved' },
  { value: 'EXPIRED', label: 'Expired' },
  { value: 'CANCELLED', label: 'Cancelled' },
] as const;

const BOOKINGS_PAGE_SIZE_OPTIONS = [15, 30, 50, 100] as const;

/** These forms open below the list; bring them into view or a tap looks like it did nothing. */
function scrollToForm(form: HTMLFormElement | null) {
  form?.scrollIntoView?.({ block: 'center' });
}

function formatBatchShortDate(isoDate: string): string {
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

function getCollectedAmountInr(booking: AdminBookingSummary): number {
  if (typeof booking.amountPaidInr === 'number') {
    return booking.amountPaidInr;
  }
  const isPaidStatus =
    booking.status === 'CONFIRMED' ||
    booking.status === 'COMPLETED' ||
    booking.status === 'PARTIALLY_REFUNDED' ||
    booking.status === 'REFUND_PENDING' ||
    booking.status === 'REFUNDED' ||
    (booking.bookingSource !== undefined && booking.bookingSource !== 'WEBSITE');
  if (!isPaidStatus) return 0;
  return Math.max(0, booking.totalAmountInr - (booking.balanceDueInr ?? 0));
}

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return false;
    }
    return window.matchMedia('(max-width: 767px)').matches;
  });

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return undefined;
    }
    const mq = window.matchMedia('(max-width: 767px)');
    const onChange = () => setIsMobile(mq.matches);
    onChange();
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

/** Travelling customers, and cancelled ones who had paid: the server checks what is left. */
function canRefundBookingPayment(booking: AdminBookingSummary): boolean {
  return isTravelling(booking.status) || (booking.status === 'CANCELLED' && Boolean(booking.confirmedAt));
}

/** Captured gear payments with money left to refund. */
function refundableGearPayments(booking: AdminBookingSummary) {
  return (booking.gearPayments ?? []).filter((p) => p.amountPaise > p.refundedPaise);
}

/**
 * Operational booking manifest, offline bookings, exports, check-in, and finance refund ledger.
 */
export function AdminBookingsSection({
  bookings,
  batches = [],
  trips = [],
  whatsappTemplates,
  canUpdateStatus,
  canInitiateRefund,
  canUseMessageTemplates = false,
  canRecordBalance = false,
  canToggleFieldOps = canUpdateStatus,
  canViewIdPhotos = canUpdateStatus,
  getToken,
  onBookingsChange,
  onOpenOfflineDesk,
  initialSearch = null,
  adminId = '',
  openBookingId,
  onOpenBooking,
  onCloseBooking,
  canTransferBookings = false,
  canBulkBookingOps = canToggleFieldOps,
  canMarkNoShow = canToggleFieldOps,
  canDownloadReceipts = false,
  canViewBilling = false,
  canManageInvitations = true,
  canManageOrganizations = false,
  canManageBilling = false,
  canDownloadLeaderReceipts = false,
  hiddenColumns = [],
  onToggleColumn,
}: AdminBookingsSectionProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [tripFilter, setTripFilter] = useState('ALL');
  const [batchFilter, setBatchFilter] = useState('ALL');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState<number>(BOOKINGS_PAGE_SIZE_OPTIONS[0]);
  const [permitPendingOnly, setPermitPendingOnly] = useState(false);

  // Saved views (per-admin-id localStorage; NEVER stores searchQuery).
  const [savedViews, setSavedViews] = useState<SavedBookingView[]>(() =>
    adminId ? loadSavedViews(adminId) : [],
  );
  useEffect(() => {
    setSavedViews(adminId ? loadSavedViews(adminId) : []);
  }, [adminId]);

  const currentViewFilters: SavedBookingViewFilters = {
    statusFilter,
    tripFilter,
    batchFilter,
    sourceFilter,
    dateFrom,
    dateTo,
  };

  const handleSaveView = (name: string, filters: SavedBookingViewFilters) => {
    if (!adminId || savedViews.length >= MAX_SAVED_VIEWS) return;
    const next: SavedBookingView[] = [
      ...savedViews,
      { id: makeViewId(), name, ...filters },
    ];
    setSavedViews(next);
    persistSavedViews(adminId, next);
  };

  const handleRenameView = (id: string, name: string) => {
    if (!adminId) return;
    const next = savedViews.map((v) => (v.id === id ? { ...v, name } : v));
    setSavedViews(next);
    persistSavedViews(adminId, next);
  };

  const handleDeleteView = (id: string) => {
    if (!adminId) return;
    const next = savedViews.filter((v) => v.id !== id);
    setSavedViews(next);
    persistSavedViews(adminId, next);
  };

  const handleApplyView = (view: SavedBookingView) => {
    setStatusFilter(view.statusFilter);
    setTripFilter(view.tripFilter);
    setBatchFilter(view.batchFilter);
    setSourceFilter(view.sourceFilter);
    setDateFrom(view.dateFrom);
    setDateTo(view.dateTo);
    setPermitPendingOnly(false);
    setCurrentPage(1);
    setSelectedIds(new Set());
  };

  // Bulk selection state (clears on filter or page change).
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [bulkFailures, setBulkFailures] = useState<Array<{ ref: string; error: string }>>([]);
  const [proofPrompt, setProofPrompt] = useState<{
    bookingId: string;
    publicReference: string;
    paymentId: string;
    hasProof: boolean;
  } | null>(null);

  useEffect(() => {
    setSelectedIds(new Set());
  }, [searchQuery, tripFilter, batchFilter, statusFilter, sourceFilter, dateFrom, dateTo, permitPendingOnly, currentPage, pageSize]);

  // Booking detail drawer (controlled by URL ?booking=<uuid> when provided).
  const [localDrawerId, setLocalDrawerId] = useState<string | null>(null);
  const activeDrawerId = openBookingId !== undefined ? openBookingId : localDrawerId;
  const openDrawer = (id: string) => {
    if (onOpenBooking) onOpenBooking(id);
    else setLocalDrawerId(id);
  };
  const closeDrawer = () => {
    if (onCloseBooking) onCloseBooking();
    else setLocalDrawerId(null);
  };

  useEffect(() => {
    if (!initialSearch) return;
    setSearchQuery(initialSearch.query);
    setTripFilter('ALL');
    setBatchFilter('ALL');
    setStatusFilter('ALL');
    setSourceFilter('ALL');
    setDateFrom('');
    setDateTo('');
    setPermitPendingOnly(false);
    setCurrentPage(1);
  }, [initialSearch]);
  const isMobileViewport = useIsMobileViewport();
  const [openMenuBookingId, setOpenMenuBookingId] = useState<string | null>(null);

  useEffect(() => {
    if (!openMenuBookingId) return;
    const handleDocClick = () => setOpenMenuBookingId(null);
    document.addEventListener('click', handleDocClick);
    return () => document.removeEventListener('click', handleDocClick);
  }, [openMenuBookingId]);

  const [statusTarget, setStatusTarget] = useState<AdminBookingSummary | null>(null);
  const [nextStatus, setNextStatus] = useState<AdminBookingStatusUpdateInput['status']>('CANCELLED');
  const [statusReason, setStatusReason] = useState('');

  const [refundTarget, setRefundTarget] = useState<AdminBookingSummary | null>(null);
  const [refundAmountInr, setRefundAmountInr] = useState('');
  // '' = the booking payment; otherwise a gear payment id.
  const [refundPaymentId, setRefundPaymentId] = useState('');
  const [refundReason, setRefundReason] = useState('');
  // Kept while a refund's outcome is unknown, so trying again cannot refund twice.
  const refundAttemptRef = useRef<{ details: string; key: string } | null>(null);

  const [balanceTarget, setBalanceTarget] = useState<AdminBookingSummary | null>(null);
  const [balanceMethod, setBalanceMethod] = useState<BalancePaymentMethod>('UPI');
  const [balanceAmountInr, setBalanceAmountInr] = useState('');
  const [balanceReference, setBalanceReference] = useState('');

  const [rosterTarget, setRosterTarget] = useState<AdminBookingSummary | null>(null);
  const [rosterReferral, setRosterReferral] = useState('');
  const [rosterRows, setRosterRows] = useState<AdminTravelerRosterItemInput[]>([]);

  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const batchesById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);
  const tripsById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);
  const activeTrips = useMemo(() => trips.filter((t) => t.isPublished), [trips]);
  const availableBatches = useMemo(() => {
    const activeTripIds = new Set(activeTrips.map((t) => t.id));
    return batches
      .filter((b) =>
        tripFilter !== 'ALL'
          ? b.tripId === tripFilter
          : activeTripIds.size > 0
            ? activeTripIds.has(b.tripId)
            : true,
      )
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [batches, activeTrips, tripFilter]);

  const scopedBookings = bookings.filter((b) => {
    if (tripFilter !== 'ALL') {
      const batch = batchesById.get(b.batchId);
      if (!batch || batch.tripId !== tripFilter) return false;
    }
    if (batchFilter !== 'ALL' && b.batchId !== batchFilter) {
      return false;
    }
    if (statusFilter === 'DROPPED') {
      if (b.status !== 'EXPIRED' && b.status !== 'PAYMENT_FAILED') return false;
    } else if (statusFilter !== 'ALL' && b.status !== statusFilter) {
      return false;
    }
    const src = b.bookingSource ?? 'WEBSITE';
    if (sourceFilter === 'WEBSITE' && src !== 'WEBSITE') return false;
    if (sourceFilter === 'OFFLINE' && src === 'WEBSITE') return false;

    if (dateFrom || dateTo) {
      const batch = batchesById.get(b.batchId);
      const refDate = batch?.startDate ?? b.createdAt.slice(0, 10);
      if (dateFrom && refDate < dateFrom) return false;
      if (dateTo && refDate > dateTo) return false;
    }

    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        b.publicReference.toLowerCase().includes(q) ||
        b.leadName.toLowerCase().includes(q) ||
        b.leadEmail.toLowerCase().includes(q) ||
        b.leadPhone.toLowerCase().includes(q)
      );
    }
    return true;
  });

  /** Seat-level forest permit progress for the active trip/batch/status/search scope. */
  const permitProgress = useMemo(() => {
    let taken = 0;
    let total = 0;
    for (const b of scopedBookings) {
      if (!holdsSeats(b.status)) continue;
      total += b.seatCount;
      if (b.forestPermitTaken) taken += b.seatCount;
    }
    return { taken, total, pending: total - taken };
  }, [scopedBookings]);

  const filteredBookings = permitPendingOnly
    ? scopedBookings.filter(
        (b) => holdsSeats(b.status) && !b.forestPermitTaken,
      )
    : scopedBookings;

  const kpis = useMemo(() => {
    let confirmedSeats = 0;
    let collectedAmountInr = 0;
    let pendingBalanceInr = 0;
    let checkedInCount = 0;
    let eligibleCheckInCount = 0;

    for (const b of filteredBookings) {
      collectedAmountInr += getCollectedAmountInr(b);
      if (holdsSeats(b.status)) {
        confirmedSeats += b.seatCount;
        pendingBalanceInr += b.balanceDueInr ?? 0;
        eligibleCheckInCount += 1;
        if (b.checkedInAt) {
          checkedInCount += 1;
        }
      }
    }

    return {
      confirmedSeats,
      collectedAmountInr,
      pendingBalanceInr,
      checkedInCount,
      eligibleCheckInCount,
    };
  }, [filteredBookings]);

  const paginatedBookings = paginateItems(filteredBookings, currentPage, pageSize);
  const bookingsById = useMemo(() => new Map(bookings.map((b) => [b.id, b])), [bookings]);
  const pageIds = paginatedBookings.map((b) => b.id);
  const allPageSelected = pageIds.length > 0 && pageIds.every((id) => selectedIds.has(id));
  const toggleSelectId = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const toggleSelectPage = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (allPageSelected) {
        for (const id of pageIds) next.delete(id);
      } else {
        for (const id of pageIds) next.add(id);
      }
      return next;
    });
  };

  const handleBulkAction = async (action: BookingBulkAction) => {
    const ids = Array.from(selectedIds);
    if (ids.length === 0 || bulkBusy) return;
    setBulkBusy(true);
    setBulkFailures([]);
    setError(null);
    setFeedback(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const res = await runBulkBookingAction(token, { action, bookingIds: ids });
      const failures = res.results
        .filter((r) => !r.ok)
        .map((r) => ({
          ref: bookingsById.get(r.id)?.publicReference ?? r.id,
          error: r.error ?? 'Failed',
        }));
      const okCount = res.results.filter((r) => r.ok).length;
      setBulkFailures(failures);
      if (okCount > 0) {
        const label =
          action === 'check_in'
            ? 'checked in'
            : action === 'permit_taken'
              ? 'marked permit taken'
              : 'marked permit pending';
        setFeedback(`${okCount} booking(s) ${label}.`);
      }
      setSelectedIds(new Set());
      await handleRefreshFromServer();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Bulk action failed.');
    } finally {
      setBulkBusy(false);
    }
  };

  const activeDrawerBooking = activeDrawerId ? bookingsById.get(activeDrawerId) ?? null : null;

  /** Reload bookings; only a manual sync announces itself, so action messages stay visible. */
  const handleRefreshFromServer = async (announce = false) => {
    setError(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const fresh = await fetchAdminBookings(token, {
        tripId: tripFilter !== 'ALL' ? tripFilter : undefined,
        batchId: batchFilter !== 'ALL' ? batchFilter : undefined,
        status: statusFilter,
        source: sourceFilter,
        search: searchQuery,
      });
      onBookingsChange(fresh);
      if (announce) setFeedback(`Synced ${fresh.length} booking(s) from server.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load bookings.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleExport = async (format: 'xlsx' | 'pdf') => {
    setError(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const blob = await downloadBookingsExport(token, format, {
        tripId: tripFilter !== 'ALL' ? tripFilter : undefined,
        batchId: batchFilter !== 'ALL' ? batchFilter : undefined,
        status: statusFilter,
        source: sourceFilter,
        search: searchQuery,
      });
      saveBlob(
        blob,
        format === 'xlsx' ? 'raw-escape-bookings.xlsx' : 'raw-escape-manifest.pdf',
      );
      setFeedback(`Downloaded ${format.toUpperCase()} export.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : `Unable to export ${format.toUpperCase()}.`);
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleCheckIn = async (booking: AdminBookingSummary) => {
    setError(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await toggleAdminBookingCheckIn(token, booking.id, !booking.checkedInAt);
      onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)));
      setFeedback(
        updated.checkedInAt
          ? `${updated.publicReference} checked in.`
          : `Cleared check-in for ${updated.publicReference}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update check-in status.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleForestPermit = async (
    booking: AdminBookingSummary,
    travelerId?: string,
    currentVal?: boolean,
  ) => {
    setError(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const nextVal = travelerId ? !currentVal : !booking.forestPermitTaken;
      const updated = await toggleAdminForestPermit(token, booking.id, {
        forestPermitTaken: nextVal,
        travelerId: travelerId ?? null,
      });
      onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)));
      if (rosterTarget?.id === updated.id) {
        setRosterTarget(updated);
      }
      setFeedback(
        nextVal
          ? `Forest permit marked Taken for ${updated.publicReference}.`
          : `Forest permit marked Pending for ${updated.publicReference}.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update forest permit status.');
    } finally {
      setIsBusy(false);
    }
  };

  const [rosterBaseRevision, setRosterBaseRevision] = useState(0);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const [rosterStale, setRosterStale] = useState(false);

  const openRosterEditor = (booking: AdminBookingSummary) => {
    const existing = booking.travelers ?? [];
    const totalRows = Math.max(booking.seatCount, existing.length);
    const rows: AdminTravelerRosterItemInput[] = Array.from({ length: totalRows }, (_, idx) => {
      const t = existing[idx];
      if (t) {
        return {
          id: t.id,
          fullName: t.fullName,
          phone: t.phone ?? '',
          age: t.age ?? null,
          dob: t.dob ?? '',
          idProofType: (t.idProofType as IdProofType | null | undefined) ?? null,
          idProofNumber: t.idProofNumber ?? '',
          forestPermitTaken: Boolean(t.forestPermitTaken),
        };
      }
      return {
        id: null,
        fullName: idx === 0 ? booking.leadName : `${booking.leadName} (Guest ${idx + 1})`,
        phone: idx === 0 ? booking.leadPhone : '',
        age: null,
        dob: '',
        idProofType: null,
        idProofNumber: '',
        forestPermitTaken: Boolean(booking.forestPermitTaken),
      };
    });
    setRosterTarget(booking);
    setRosterReferral(booking.leadReferralSource ?? '');
    setRosterRows(rows);
    // The revision these rows were built from: sent back so a stale form is refused.
    setRosterBaseRevision(booking.rosterRevision ?? 0);
    setRosterError(null);
    setRosterStale(false);
    setStatusTarget(null);
    setRefundTarget(null);
    setBalanceTarget(null);
  };

  const handleSaveRoster = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!rosterTarget) return;
    setError(null);
    setRosterError(null);
    setRosterStale(false);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const allPermitsTaken =
        rosterRows.length > 0 && rosterRows.every((r) => Boolean(r.forestPermitTaken));
      const updated = await updateAdminBookingRoster(token, rosterTarget.id, {
        expectedRosterRevision: rosterBaseRevision,
        leadReferralSource: rosterReferral.trim() || null,
        forestPermitTaken: allPermitsTaken,
        travelers: rosterRows.map((r) => ({
          id: r.id ?? null,
          fullName: r.fullName.trim(),
          phone: r.phone?.trim() || null,
          age: r.age ?? null,
          dob: r.dob?.trim() || null,
          idProofType: r.idProofType ?? null,
          idProofNumber: r.idProofNumber?.trim() || null,
          forestPermitTaken: Boolean(r.forestPermitTaken),
        })),
      });
      onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)));
      setRosterTarget(null);
      setFeedback(`Updated group roster & permit details for ${updated.publicReference}.`);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Unable to save group roster.';
      setRosterStale(isRosterStale(err));
      setRosterError(message);
    } finally {
      setIsBusy(false);
    }
  };

  const handleReloadRoster = async () => {
    if (!rosterTarget) return;
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const rows = await fetchAdminBookings(token, { search: rosterTarget.publicReference });
      const fresh = rows.find((row) => row.id === rosterTarget.id);
      if (!fresh) throw new Error('missing');
      onBookingsChange(bookings.map((b) => (b.id === fresh.id ? fresh : b)));
      setError(null);
      openRosterEditor(fresh);
    } catch {
      setRosterError(ROSTER_RELOAD_FAILED);
    } finally {
      setIsBusy(false);
    }
  };

  // Templates come from the CMS (the API always returns them once settings load).
  const buildQuickWhatsAppHref = (
    booking: AdminBookingSummary,
    templates: WhatsAppTemplatesConfig,
  ): string => {
    const rawTemplate =
      booking.status === 'COMPLETED'
        ? templates.certificateReady
        : (booking.balanceDueInr ?? 0) > 0
          ? templates.balanceReminder
          : templates.bookingConfirmed;
    const batch = batchesById.get(booking.batchId);
    const trip = batch ? tripsById.get(batch.tripId) : undefined;
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const passUrl = booking.passAccessToken
      ? `${origin}/booking/${booking.publicReference}?token=${encodeURIComponent(booking.passAccessToken)}`
      : `${origin}/booking/${booking.publicReference}`;
    const text = rawTemplate
      .replaceAll('{name}', booking.leadName)
      .replaceAll('{trip}', trip?.title ?? 'your trek')
      .replaceAll('{date}', batch ? `${batch.startDate} – ${batch.endDate}` : 'upcoming dates')
      .replaceAll('{balance}', (booking.balanceDueInr ?? 0).toLocaleString('en-IN'))
      .replaceAll('{passUrl}', passUrl);
    const digits = booking.leadPhone.replace(/[^\d]/g, '');
    return `https://wa.me/${digits}?text=${encodeURIComponent(text)}`;
  };

  const handleStatusSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!statusTarget || statusReason.trim().length < 3) {
      setError('Provide a reason (at least 3 characters) for audit logging.');
      return;
    }

    setError(null);
    setFeedback(null);
    setIsBusy(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await updateAdminBookingStatus(token, statusTarget.id, {
        status: nextStatus,
        reason: statusReason.trim(),
      });
      onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)));
      setStatusTarget(null);
      setStatusReason('');
      setFeedback(`Updated booking ${updated.publicReference} to ${updated.status}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update booking status.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleBalanceSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!balanceTarget || !balanceTarget.balanceDueInr) return;

    const parsedAmount = balanceAmountInr.trim()
      ? Number.parseInt(balanceAmountInr.trim(), 10)
      : balanceTarget.balanceDueInr;
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0 || parsedAmount > balanceTarget.balanceDueInr) {
      setError(`Payment amount must be between ₹1 and ₹${balanceTarget.balanceDueInr.toLocaleString('en-IN')}.`);
      return;
    }
    setError(null);
    setFeedback(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await recordAdminOfflinePayment(token, balanceTarget.id, {
        method: balanceMethod,
        amountInr: parsedAmount,
        reference: balanceReference.trim() || null,
      });
      onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)));
      setBalanceTarget(null);
      setBalanceAmountInr('');
      setBalanceReference('');
      setFeedback(`Recorded ₹${parsedAmount.toLocaleString('en-IN')} payment for ${updated.publicReference}.`);
      if (updated.latestOfflinePaymentId) {
        setProofPrompt({
          bookingId: updated.id,
          publicReference: updated.publicReference,
          paymentId: updated.latestOfflinePaymentId,
          hasProof: Boolean(updated.latestOfflinePaymentHasProof),
        });
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to record the balance payment.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleRefundSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!refundTarget || refundReason.trim().length < 3) {
      setError('Enter a refund reason (at least 3 characters).');
      return;
    }

    const parsedInr = refundAmountInr.trim() ? Number(refundAmountInr.trim()) : null;
    if (parsedInr !== null && (Number.isNaN(parsedInr) || parsedInr <= 0)) {
      setError('Refund amount must be a positive INR figure.');
      return;
    }

    setError(null);
    setFeedback(null);
    setIsBusy(true);

    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const amountPaise = parsedInr !== null ? Math.round(parsedInr * 100) : null;
      const paymentId = refundPaymentId || null;
      const details = JSON.stringify([refundTarget.id, paymentId, amountPaise]);
      if (refundAttemptRef.current?.details !== details) {
        refundAttemptRef.current = { details, key: newIdempotencyKey() };
      }
      const refund = await initiateAdminRefund(
        token,
        refundTarget.id,
        { amountPaise, reason: refundReason.trim(), paymentId },
        refundAttemptRef.current.key,
      );
      refundAttemptRef.current = null;
      setRefundTarget(null);
      setRefundAmountInr('');
      setRefundReason('');
      setFeedback(
        `Refund ${refund.status} initiated for ${refundTarget.publicReference} (₹${(
          refund.amountPaise / 100
        ).toLocaleString('en-IN')}).`,
      );
      await handleRefreshFromServer();
    } catch (err) {
      // A clear refusal ends this attempt; a lost or unconfirmed reply keeps its key.
      if (
        err instanceof ApiError &&
        (err.code === 'refund_rejected' || (err.status >= 400 && err.status < 500))
      ) {
        refundAttemptRef.current = null;
      }
      setError(err instanceof Error ? err.message : 'Unable to initiate refund.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="bookings-mgr-heading"
      className="flex flex-col gap-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2 id="bookings-mgr-heading" className="font-headline text-[22px] leading-7 text-admin-gray-900">
            Booking, Payment &amp; Refund Ledger
          </h2>
          <p className="font-body text-body-md text-admin-gray-500">
            Search passenger manifests, audit reservation states, and initiate authorized refunds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-xs">
          {onOpenOfflineDesk && (
            <button
              type="button"
              onClick={onOpenOfflineDesk}
              className="min-h-[44px] px-gutter-md rounded-md bg-admin-green-700 text-white font-label text-label-lg"
            >
              + New Offline Booking
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleExport('xlsx')}
            className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-300 bg-white font-label text-label-md"
          >
            Export Excel
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleExport('pdf')}
            className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-300 bg-white font-label text-label-md"
          >
            Manifest PDF
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleRefreshFromServer(true)}
            className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-300 bg-white font-label text-label-md"
          >
            Sync Bookings
          </button>
        </div>
      </div>

      {proofPrompt && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-admin-green-200 bg-admin-green-50 p-4"
        >
          <div className="space-y-1">
            <p className="text-sm font-semibold text-admin-green-900">
              Payment recorded for {proofPrompt.publicReference}. Attach payment proof (optional):
            </p>
            <PaymentProofControl
              key={proofPrompt.paymentId}
              bookingId={proofPrompt.bookingId}
              paymentId={proofPrompt.paymentId}
              hasProof={proofPrompt.hasProof}
              getToken={getToken}
              onProofChanged={(_pid, hasProof) =>
                setProofPrompt((prev) => (prev ? { ...prev, hasProof } : prev))
              }
            />
          </div>
          <button
            type="button"
            onClick={() => setProofPrompt(null)}
            className="min-h-[44px] rounded-xl border border-admin-green-300 bg-white px-3 text-sm font-semibold text-admin-green-800"
          >
            Dismiss
          </button>
        </div>
      )}

      <div data-testid="bookings-kpi-strip" className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3.5">
        {[
          { label: 'Confirmed Seats', value: String(kpis.confirmedSeats), hint: 'Active trekkers booked', Icon: Users, tone: 'text-admin-gray-900' },
          { label: 'Collected Amount', value: `₹${kpis.collectedAmountInr.toLocaleString('en-IN')}`, hint: 'Online & offline receipts', Icon: IndianRupee, tone: 'text-admin-green-600' },
          { label: 'Pending Balance Due', value: `₹${kpis.pendingBalanceInr.toLocaleString('en-IN')}`, hint: 'Remaining advance dues', Icon: Clock, tone: 'text-amber-800' },
          { label: 'Checked-In', value: `${kpis.checkedInCount} / ${kpis.eligibleCheckInCount}`, hint: 'Verified at basecamp', Icon: CheckCircle2, tone: 'text-admin-gray-900' },
        ].map(({ label, value, hint, Icon, tone }) => (
          <div
            key={label}
            className="min-w-0 rounded-2xl border border-admin-gray-200 bg-white p-3.5 sm:p-5 shadow-sm flex items-start justify-between gap-2"
          >
            <div className="min-w-0">
              <p className="font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gray-500">
                {label}
              </p>
              <p className={`mt-1 font-admin-display text-xl sm:text-[22px] sm:leading-7 font-bold tabular-nums ${tone}`}>
                {value}
              </p>
              <p className="mt-0.5 hidden sm:block font-body text-xs text-admin-gray-500">{hint}</p>
            </div>
            <span className="hidden sm:inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-admin-green-50 text-admin-green-600">
              <Icon className="h-4 w-4" aria-hidden="true" />
            </span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-3 sm:p-4 shadow-sm">
        <div className="flex flex-col gap-2.5">
          <div className="flex items-center gap-2">
            <input
              type="search"
              aria-label="Search bookings"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Search reference, traveler name, email, or phone..."
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3.5 font-body text-base md:text-sm text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none"
            />
            <button
              type="button"
              aria-expanded={filtersOpen}
              onClick={() => setFiltersOpen((v) => !v)}
              className="lg:hidden min-h-[44px] shrink-0 rounded-xl border border-admin-gray-300 bg-white px-3.5 text-sm font-semibold text-admin-gray-800"
            >
              {filtersOpen ? 'Hide Filters' : 'Filters'}
            </button>
          </div>

          <div
            className={`${filtersOpen ? 'grid' : 'hidden'} lg:flex lg:flex-wrap grid-cols-1 sm:grid-cols-2 lg:items-center gap-2.5`}
          >
            <select
              aria-label="Filter bookings by trip"
              value={tripFilter}
              onChange={(e) => {
                const nextTrip = e.target.value;
                setTripFilter(nextTrip);
                if (
                  nextTrip !== 'ALL' &&
                  batchFilter !== 'ALL' &&
                  batchesById.get(batchFilter)?.tripId !== nextTrip
                ) {
                  setBatchFilter('ALL');
                }
                setCurrentPage(1);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 font-mono text-base md:text-xs text-admin-gray-900 focus:border-admin-green-700 focus:outline-none"
            >
              <option value="ALL">All Trips</option>
              {activeTrips.map((trip) => (
                <option key={trip.id} value={trip.id}>
                  {trip.title}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter bookings by batch"
              value={batchFilter}
              onChange={(e) => {
                setBatchFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 font-mono text-base md:text-xs text-admin-gray-900 focus:border-admin-green-700 focus:outline-none"
            >
              <option value="ALL">All Batches</option>
              {availableBatches.map((batch) => {
                const trip = tripsById.get(batch.tripId);
                const dateLabel = formatBatchShortDate(batch.startDate);
                return (
                  <option key={batch.id} value={batch.id}>
                    {tripFilter === 'ALL' && trip
                      ? `${trip.title} • ${dateLabel} (${batch.batchCode})`
                      : `${dateLabel} (${batch.batchCode})`}
                  </option>
                );
              })}
            </select>

            <select
              aria-label="Filter bookings by source"
              value={sourceFilter}
              onChange={(e) => {
                setSourceFilter(e.target.value);
                setCurrentPage(1);
              }}
              className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 font-mono text-base md:text-xs text-admin-gray-900 focus:border-admin-green-700 focus:outline-none"
            >
              {SOURCE_FILTERS.map((sf) => (
                <option key={sf.value} value={sf.value}>
                  {sf.label}
                </option>
              ))}
            </select>

            <label className="flex items-center gap-2 text-xs font-semibold text-admin-gray-700">
              <span className="w-10 lg:w-auto">From</span>
              <input
                type="date"
                aria-label="Filter from date"
                value={dateFrom}
                onChange={(e) => {
                  setDateFrom(e.target.value);
                  setCurrentPage(1);
                }}
                className="min-w-0 flex-1 min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 font-mono text-base md:text-xs text-admin-gray-900 focus:border-admin-green-700 focus:outline-none"
              />
            </label>
            <label className="flex items-center gap-2 text-xs font-semibold text-admin-gray-700">
              <span className="w-10 lg:w-auto">To</span>
              <input
                type="date"
                aria-label="Filter to date"
                value={dateTo}
                onChange={(e) => {
                  setDateTo(e.target.value);
                  setCurrentPage(1);
                }}
                className="min-w-0 flex-1 min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 font-mono text-base md:text-xs text-admin-gray-900 focus:border-admin-green-700 focus:outline-none"
              />
            </label>
          </div>
        </div>

        <div className={`${filtersOpen ? 'flex' : 'hidden'} lg:flex flex-wrap items-center justify-between gap-2 pt-0.5`}>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Quick status filters">
            {STATUS_PILLS.map((pill) => {
              const isActive = statusFilter === pill.value;
              return (
                <button
                  key={pill.value}
                  type="button"
                  onClick={() => {
                    setStatusFilter(pill.value);
                    setCurrentPage(1);
                  }}
                  className={
                    isActive
                      ? 'min-h-[44px] md:min-h-0 rounded-full bg-admin-green-700 px-3.5 py-1.5 font-label text-xs font-semibold text-white shadow-xs transition-colors'
                      : 'min-h-[44px] md:min-h-0 rounded-full border border-admin-gray-200 bg-white px-3.5 py-1.5 font-label text-xs font-medium text-admin-gray-600 hover:border-admin-green-700/40 hover:text-admin-gray-900 transition-colors'
                  }
                >
                  {pill.label}
                </button>
              );
            })}
          </div>

          <select
            aria-label="Filter bookings by status"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setCurrentPage(1);
            }}
            className="min-h-[44px] md:min-h-[34px] rounded-full border border-admin-gray-200 bg-white px-3 font-mono text-base md:text-xs text-admin-gray-700 focus:border-admin-green-700 focus:outline-none"
          >
            {BOOKING_STATUS_FILTERS.map((st) => (
              <option key={st} value={st}>
                {st === 'ALL'
                  ? 'All Statuses'
                  : st === 'DROPPED'
                    ? 'DROPPED / EXPIRED HOLDS'
                    : st}
              </option>
            ))}
          </select>
        </div>

        {adminId && (
          <div className="border-t border-admin-gray-100 pt-2.5">
            <SavedViewsBar
              views={savedViews}
              currentFilters={currentViewFilters}
              onApply={handleApplyView}
              onCreate={handleSaveView}
              onRename={handleRenameView}
              onDelete={handleDeleteView}
            />
          </div>
        )}
      </div>

      {permitProgress.total > 0 && (
        <div
          data-testid="permit-progress"
          className="flex flex-wrap items-center gap-2 rounded-2xl border border-admin-gray-200/40 bg-admin-gray-50 p-3"
        >
          <p className="mr-auto text-sm font-semibold text-admin-gray-900">
            Permits:{' '}
            <span className="tabular-nums">
              {permitProgress.taken} / {permitProgress.total}
            </span>{' '}
            Taken • <span className="tabular-nums text-admin-green-800">{permitProgress.pending}</span> Pending
          </p>
          <button
            type="button"
            aria-pressed={permitPendingOnly}
            onClick={() => {
              setPermitPendingOnly((v) => !v);
              setCurrentPage(1);
            }}
            className={`min-h-[44px] rounded-full px-4 text-sm font-semibold ${
              permitPendingOnly
                ? 'bg-admin-green-700 text-white'
                : 'border border-admin-gray-200 bg-white text-admin-gray-900'
            }`}
          >
            {permitPendingOnly ? 'Showing Pending Permits ✕' : 'Show Pending Permits Only'}
          </button>
        </div>
      )}

      {feedback && (
        <p role="status" className="font-body text-body-md text-success">
          {feedback}
        </p>
      )}
      {error && (
        <p role="alert" className="font-body text-body-md text-error">
          {error}
        </p>
      )}
      {bulkFailures.length > 0 && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 p-3.5 text-sm text-rose-900 space-y-1.5"
        >
          <p className="font-semibold">
            {bulkFailures.length} booking(s) could not be updated:
          </p>
          <ul className="list-disc pl-5 space-y-0.5 text-xs font-mono">
            {bulkFailures.map((f) => (
              <li key={f.ref}>
                {f.ref}: {f.error}
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setBulkFailures([])}
            className="mt-1 min-h-[36px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-800"
          >
            Dismiss
          </button>
        </div>
      )}

      {isMobileViewport ? (
        <div data-testid="mobile-field-roster" className="flex flex-col gap-3">
          {canBulkBookingOps && filteredBookings.length > 0 && (
            <label className="inline-flex min-h-[44px] items-center gap-2.5 self-start px-1 text-sm font-semibold text-admin-gray-700">
              <input
                type="checkbox"
                checked={allPageSelected}
                onChange={toggleSelectPage}
                className="h-5 w-5 accent-admin-green-700"
              />
              Select this page ({pageIds.length})
            </label>
          )}
          {filteredBookings.length === 0 ? (
            <div className="rounded-2xl border border-admin-gray-200 bg-white px-5 py-8 text-center text-admin-gray-500">
              No matching bookings found.
            </div>
          ) : (
            paginatedBookings.map((booking) => {
              const batch = batchesById.get(booking.batchId);
              const trip = batch ? tripsById.get(batch.tripId) : undefined;
              const showCheckIn =
                canToggleFieldOps &&
                holdsSeats(booking.status);
              const showRecordBalance =
                canRecordBalance &&
                isTravelling(booking.status) &&
                (booking.balanceDueInr ?? 0) > 0;
              const showComplete = canUpdateStatus && isTravelling(booking.status);
              const showRefund =
                canInitiateRefund &&
                (canRefundBookingPayment(booking) || refundableGearPayments(booking).length > 0);
              const showCancel =
                canUpdateStatus &&
                booking.status !== 'CANCELLED' &&
                booking.status !== 'COMPLETED';
              return (
                <article
                  key={booking.id}
                  data-testid={`mobile-roster-card-${booking.publicReference}`}
                  className="rounded-2xl border border-admin-gray-200/85 bg-white p-4 shadow-sm flex flex-col gap-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0">
                      {canBulkBookingOps && (
                        <label className="studio-raw -ml-3 -mt-3 inline-flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center">
                          <input
                            type="checkbox"
                            checked={selectedIds.has(booking.id)}
                            onChange={() => toggleSelectId(booking.id)}
                            aria-label={`Select booking ${booking.publicReference}`}
                            className="h-5 w-5 accent-admin-green-700"
                          />
                        </label>
                      )}
                      <div className="min-w-0">
                        <button
                          type="button"
                          onClick={() => openDrawer(booking.id)}
                          className="relative after:absolute after:-inset-3.5 after:content-[''] font-mono text-xs font-semibold text-admin-green-800 underline decoration-admin-green-300 underline-offset-2 text-left"
                        >
                          {booking.publicReference}
                          {booking.bookingSource && booking.bookingSource !== 'WEBSITE'
                            ? ` · ${booking.bookingSource}`
                            : ''}
                        </button>
                        {booking.leadReferralSource && (
                          <p className="font-label text-[11px] text-admin-green-700">
                            Lead: {booking.leadReferralSource}
                          </p>
                        )}
                        <h3 className="font-body text-base font-semibold text-admin-gray-900 truncate">
                          {booking.leadName}
                        </h3>
                        <p className="font-mono text-xs text-admin-gray-500 truncate">
                          {booking.leadPhone}
                        </p>
                      </div>
                    </div>
                    <span className={statusBadgeClass(booking.status)}>{booking.status}</span>
                  </div>

                  {(trip || batch) && (
                    <div>
                      <span
                        data-testid={`admin-booking-trip-batch-${booking.publicReference}`}
                        className="inline-flex items-center rounded-full border border-admin-green-700/20 bg-admin-green-50/70 px-2.5 py-0.5 font-label text-[11px] font-medium text-admin-gray-900"
                      >
                        {trip ? trip.title : batch?.batchCode}
                        {batch ? ` • ${formatBatchShortDate(batch.startDate)}` : ''}
                      </span>
                    </div>
                  )}

                  <div className="flex items-center justify-between border-y border-admin-gray-100 py-2 text-xs font-mono tabular-nums">
                    <span className="text-admin-gray-600">{booking.seatCount} Seat(s)</span>
                    <span className="font-semibold text-admin-gray-900">
                      ₹{booking.totalAmountInr.toLocaleString('en-IN')}
                    </span>
                    {(booking.balanceDueInr ?? 0) > 0 ? (
                      <span className="font-semibold text-admin-green-800">
                        Due ₹{(booking.balanceDueInr ?? 0).toLocaleString('en-IN')}
                      </span>
                    ) : (
                      <span className="text-admin-green-800">Settled</span>
                    )}
                  </div>

                  <div className="grid grid-cols-1 gap-2">
                    {showCheckIn && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleCheckIn(booking)}
                        className={
                          booking.checkedInAt
                            ? 'min-h-[44px] w-full rounded-xl border border-admin-green-300 bg-admin-green-50 px-3 text-sm font-semibold text-admin-green-800'
                            : 'min-h-[44px] w-full rounded-xl bg-admin-green-700 px-3 text-sm font-semibold text-white'
                        }
                      >
                        {booking.checkedInAt ? 'Checked In ✓' : 'Check In'}
                      </button>
                    )}
                    {(canToggleFieldOps || canUpdateStatus) && (
                      <div className="grid grid-cols-2 gap-2">
                        {canToggleFieldOps && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleForestPermit(booking)}
                          className={
                            booking.forestPermitTaken
                              ? 'min-h-[44px] rounded-xl border border-admin-green-300 bg-admin-green-50 px-3 text-xs font-semibold text-admin-green-800'
                              : 'min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-amber-800'
                          }
                        >
                          {booking.forestPermitTaken ? 'Permit Taken ✓' : 'Permit Pending'}
                        </button>
                        )}
                        {canUpdateStatus && (
                        <button
                          type="button"
                          onClick={() => openRosterEditor(booking)}
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-admin-gray-50 px-3 text-xs font-semibold text-admin-gray-900"
                        >
                          Roster ({booking.travelers?.length ?? booking.seatCount})
                        </button>
                        )}
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-2">
                      {showRecordBalance && (
                        <button
                          type="button"
                          onClick={() => {
                            setBalanceTarget(booking);
                            setBalanceAmountInr(String(booking.balanceDueInr ?? 0));
                            setStatusTarget(null);
                            setRefundTarget(null);
                          }}
                          className="min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3 text-xs font-semibold text-admin-green-800"
                        >
                          Record Balance
                        </button>
                      )}
                      {whatsappTemplates && (
                        <a
                          href={buildQuickWhatsAppHref(booking, whatsappTemplates)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`min-h-[44px] inline-flex items-center justify-center rounded-xl border border-admin-green-200 bg-admin-green-50/70 px-3 text-xs font-semibold text-admin-green-800 ${showRecordBalance ? '' : 'col-span-2'}`}
                        >
                          WhatsApp
                        </a>
                      )}
                    </div>
                    {(showComplete || showRefund || showCancel) && (
                      <div className="flex flex-wrap gap-2">
                        {showComplete && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusTarget(booking);
                              setNextStatus('COMPLETED');
                              setRefundTarget(null);
                            }}
                            className="min-h-[44px] flex-1 rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-900"
                          >
                            Mark Completed
                          </button>
                        )}
                        {showRefund && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundTarget(booking);
                              setRefundPaymentId(
                                booking.status === 'CONFIRMED'
                                  ? ''
                                  : (refundableGearPayments(booking)[0]?.id ?? ''),
                              );
                              setRefundAmountInr('');
                              setStatusTarget(null);
                            }}
                            className="min-h-[44px] flex-1 rounded-xl border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-900"
                          >
                            Refund
                          </button>
                        )}
                        {showCancel && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusTarget(booking);
                              setNextStatus('CANCELLED');
                              setRefundTarget(null);
                            }}
                            className="min-h-[44px] flex-1 rounded-xl border border-rose-200 bg-rose-50/70 px-3 text-xs font-semibold text-rose-700"
                          >
                            Cancel
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      ) : (
      <div className={ADMIN_TABLE_WRAP}>
        {onToggleColumn && (
          <div
            role="group"
            aria-label="Booking table columns"
            className="flex flex-wrap items-center gap-1.5 border-b border-admin-gray-100 px-4 py-2.5"
          >
            <span className="mr-1 font-mono text-[11px] uppercase tracking-[0.04em] text-admin-gray-500">
              Columns:
            </span>
            {BOOKING_OPTIONAL_COLUMNS.map((col) => {
              const visible = !hiddenColumns.includes(col.key);
              return (
                <button
                  key={col.key}
                  type="button"
                  aria-pressed={visible}
                  onClick={() => onToggleColumn(col.key)}
                  className={`min-h-[44px] md:min-h-[32px] rounded-full border px-3 md:px-2.5 text-xs font-medium transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                    visible
                      ? 'border-admin-green-700 bg-admin-green-50 text-admin-green-800'
                      : 'border-admin-gray-200 bg-white text-admin-gray-500 hover:text-admin-gray-900'
                  }`}
                >
                  {col.label}
                </button>
              );
            })}
          </div>
        )}
        <div className="overflow-x-auto">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className={ADMIN_TABLE_THEAD_ROW}>
              {canBulkBookingOps && (
                <th className={`${ADMIN_TABLE_TH} w-10`}>
                  <input
                    type="checkbox"
                    checked={allPageSelected}
                    onChange={toggleSelectPage}
                    aria-label="Select all bookings on this page"
                    className="h-4 w-4 accent-admin-green-700"
                  />
                </th>
              )}
              <th className={ADMIN_TABLE_TH}>Reference</th>
              {!hiddenColumns.includes('lead') && <th className={ADMIN_TABLE_TH}>Lead Traveler</th>}
              {!hiddenColumns.includes('seats') && <th className={ADMIN_TABLE_TH}>Seats</th>}
              {!hiddenColumns.includes('amount') && <th className={ADMIN_TABLE_TH}>Amount</th>}
              <th className={ADMIN_TABLE_TH}>Status</th>
              {!hiddenColumns.includes('actions') &&
                (canUpdateStatus || canInitiateRefund || canRecordBalance || canToggleFieldOps) && (
                <th className={`${ADMIN_TABLE_TH} text-right`}>Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-admin-gray-100 font-body text-body-sm">
            {filteredBookings.length === 0 ? (
              <tr>
                <td
                  colSpan={
                    (canBulkBookingOps ? 1 : 0) +
                    2 +
                    (hiddenColumns.includes('lead') ? 0 : 1) +
                    (hiddenColumns.includes('seats') ? 0 : 1) +
                    (hiddenColumns.includes('amount') ? 0 : 1) +
                    (!hiddenColumns.includes('actions') &&
                    (canUpdateStatus || canInitiateRefund || canRecordBalance || canToggleFieldOps)
                      ? 1
                      : 0)
                  }
                  className="px-5 py-8 text-center text-admin-gray-500"
                >
                  No matching bookings found.
                </td>
              </tr>
            ) : (
              paginatedBookings.map((booking) => {
                const batch = batchesById.get(booking.batchId);
                const trip = batch ? tripsById.get(batch.tripId) : undefined;
                return (
                <tr key={booking.id} className={ADMIN_TABLE_TR}>
                  {canBulkBookingOps && (
                    <td className={ADMIN_TABLE_TD}>
                      <input
                        type="checkbox"
                        checked={selectedIds.has(booking.id)}
                        onChange={() => toggleSelectId(booking.id)}
                        aria-label={`Select booking ${booking.publicReference}`}
                        className="h-4 w-4 accent-admin-green-700"
                      />
                    </td>
                  )}
                  <td className={`${ADMIN_TABLE_TD} font-mono text-admin-gray-900`}>
                    <button
                      type="button"
                      onClick={() => openDrawer(booking.id)}
                      className="font-mono font-semibold text-admin-green-800 underline decoration-admin-green-300 underline-offset-2 hover:text-admin-green-950 text-left"
                    >
                      {booking.publicReference}
                    </button>
                    {booking.bookingSource && booking.bookingSource !== 'WEBSITE' && (
                      <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-admin-green-50 text-admin-green-900 text-[10px]">
                        {booking.bookingSource}
                      </span>
                    )}
                    {booking.leadReferralSource && (
                      <div className="mt-0.5 text-[11px] font-label text-admin-green-700">
                        Lead: {booking.leadReferralSource}
                      </div>
                    )}
                  </td>
                  {!hiddenColumns.includes('lead') && (
                  <td className={ADMIN_TABLE_TD}>
                    <div className="font-medium text-admin-gray-900">{booking.leadName}</div>
                    <div className="font-mono text-mono-sm text-admin-gray-500">
                      {booking.leadEmail} • {booking.leadPhone}
                    </div>
                    {(trip || batch) && (
                      <div className="mt-1">
                        <span
                          data-testid={`admin-booking-trip-batch-${booking.publicReference}`}
                          className="inline-flex items-center rounded-full border border-admin-green-700/20 bg-admin-green-50/70 px-2.5 py-0.5 font-label text-[11px] font-medium text-admin-gray-900"
                        >
                          {trip ? trip.title : batch?.batchCode}
                          {batch ? ` • ${formatBatchShortDate(batch.startDate)}` : ''}
                        </span>
                      </div>
                    )}
                    {booking.packageName && (
                      <div
                        data-testid={`admin-booking-package-${booking.publicReference}`}
                        className="font-label text-label-sm text-admin-green-700"
                      >
                        {booking.packageName}
                        {booking.packagePickupLocation
                          ? ` · ${booking.packagePickupLocation}`
                          : ''}
                      </div>
                    )}
                    {booking.gearAddons && booking.gearAddons.length > 0 && (
                      <div
                        data-testid={`admin-booking-gear-${booking.publicReference}`}
                        className="font-mono text-mono-sm text-admin-gray-500"
                      >
                        Gear: {booking.gearAddons.map(describeGearLine).join(', ')} (₹
                        {(booking.addonsTotalInr ?? 0).toLocaleString('en-IN')})
                      </div>
                    )}
                  </td>
                  )}
                  {!hiddenColumns.includes('seats') && (
                  <td className={`${ADMIN_TABLE_TD} font-mono tabular-nums`}>
                    {booking.seatCount}
                  </td>
                  )}
                  {!hiddenColumns.includes('amount') && (
                  <td className={`${ADMIN_TABLE_TD} font-mono tabular-nums`}>
                    ₹{booking.totalAmountInr.toLocaleString('en-IN')}
                    {(booking.groupDiscountInr ?? 0) + (booking.promoDiscountInr ?? 0) > 0 && (
                      <div className="text-mono-sm text-admin-gray-500">
                        −₹
                        {(
                          (booking.groupDiscountInr ?? 0) + (booking.promoDiscountInr ?? 0)
                        ).toLocaleString('en-IN')}
                        {booking.promoCode ? ` (${booking.promoCode})` : ' (group)'}
                      </div>
                    )}
                    {(booking.balanceDueInr ?? 0) > 0 && (
                      <div
                        data-testid={`booking-balance-${booking.publicReference}`}
                        className="text-mono-sm text-error font-semibold"
                      >
                        Balance due ₹{(booking.balanceDueInr ?? 0).toLocaleString('en-IN')}
                      </div>
                    )}
                    {booking.paymentOption === 'ADVANCE' && (booking.balanceDueInr ?? 0) === 0 && (
                      <div
                        data-testid={`booking-balance-${booking.publicReference}`}
                        className="text-mono-sm text-success"
                      >
                        Balance paid
                      </div>
                    )}
                  </td>
                  )}
                  <td className={ADMIN_TABLE_TD}>
                    <div className="flex flex-col items-start gap-1">
                      <span className={statusBadgeClass(booking.status)}>{booking.status}</span>
                      {canToggleFieldOps ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleToggleForestPermit(booking)}
                          className={
                            booking.forestPermitTaken
                              ? 'inline-flex items-center rounded-full border border-admin-green-300 bg-admin-green-50 px-2 py-0.5 text-[10px] font-semibold text-admin-green-800 hover:bg-admin-green-100'
                              : 'inline-flex items-center rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 hover:bg-amber-100'
                          }
                          title="Toggle Forest Permit Status"
                        >
                          {booking.forestPermitTaken ? 'Permit Taken ✓' : 'Permit Pending'}
                        </button>
                      ) : (
                        <span className="text-[10px] font-mono text-admin-gray-500">
                          {booking.forestPermitTaken ? 'Permit Taken' : 'Permit Pending'}
                        </span>
                      )}
                    </div>
                  </td>
                  {!hiddenColumns.includes('actions') &&
                    (canUpdateStatus || canInitiateRefund || canRecordBalance || canToggleFieldOps) && (() => {
                    const showComplete = canUpdateStatus && isTravelling(booking.status);
                    const showRecordBalance =
                      canRecordBalance &&
                      isTravelling(booking.status) &&
                      (booking.balanceDueInr ?? 0) > 0;
                    const showRefund =
                      canInitiateRefund &&
                      (canRefundBookingPayment(booking) || refundableGearPayments(booking).length > 0);
                    const showCancel =
                      canUpdateStatus &&
                      booking.status !== 'CANCELLED' &&
                      booking.status !== 'COMPLETED';
                    const hasMoreActions =
                      showComplete || showRecordBalance || showRefund || showCancel;
                    const isMenuOpen = openMenuBookingId === booking.id;

                    return (
                    <td className={`${ADMIN_TABLE_TD} text-right`}>
                      <div className="inline-flex items-center justify-end gap-1.5">
                        {whatsappTemplates && (
                          <a
                            href={buildQuickWhatsAppHref(booking, whatsappTemplates)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center justify-center rounded-lg border border-admin-green-200 bg-admin-green-50/70 px-2.5 py-1.5 text-xs font-medium text-admin-green-800 hover:border-admin-green-700 transition-colors"
                          >
                            WhatsApp
                          </a>
                        )}
                        {canUpdateStatus && (
                          <button
                            type="button"
                            onClick={() => openRosterEditor(booking)}
                            className={ADMIN_TABLE_ACTION_BTN}
                          >
                            Roster ({booking.travelers?.length ?? booking.seatCount})
                          </button>
                        )}
                        {canToggleFieldOps &&
                          holdsSeats(booking.status) && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleCheckIn(booking)}
                              className={
                                booking.checkedInAt
                                  ? 'inline-flex items-center justify-center rounded-lg border border-admin-green-300 bg-admin-green-50 px-2.5 py-1.5 text-xs font-semibold text-admin-green-800 hover:bg-admin-green-100 transition-colors'
                                  : ADMIN_TABLE_ACTION_BTN
                              }
                            >
                              {booking.checkedInAt ? 'Checked In ✓' : 'Check In'}
                            </button>
                          )}
                        {canUpdateStatus &&
                          booking.status !== 'CONFIRMED' &&
                          booking.status !== 'COMPLETED' && (
                            <button
                              type="button"
                              onClick={() => {
                                setStatusTarget(booking);
                                setNextStatus('CONFIRMED');
                                setRefundTarget(null);
                              }}
                              className={ADMIN_TABLE_ACTION_BTN}
                            >
                              Confirm
                            </button>
                          )}

                        {hasMoreActions && (
                          <div className="relative">
                            <button
                              type="button"
                              aria-label={`More actions for ${booking.publicReference}`}
                              aria-expanded={isMenuOpen}
                              aria-haspopup="menu"
                              onClick={(e) => {
                                e.stopPropagation();
                                setOpenMenuBookingId(isMenuOpen ? null : booking.id);
                              }}
                              className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-600 hover:border-admin-green-700 hover:text-admin-green-800 transition-colors"
                            >
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </button>

                            {isMenuOpen && (
                              <div
                                role="menu"
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-0 top-full z-30 mt-1.5 w-44 rounded-xl border border-admin-gray-200 bg-white p-1.5 shadow-lg text-left"
                              >
                                {showComplete && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setStatusTarget(booking);
                                      setNextStatus('COMPLETED');
                                      setRefundTarget(null);
                                      setOpenMenuBookingId(null);
                                    }}
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-admin-gray-900 hover:bg-admin-gray-100"
                                  >
                                    Mark Completed
                                  </button>
                                )}
                                {showRecordBalance && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setBalanceTarget(booking);
                                      setBalanceAmountInr(String(booking.balanceDueInr ?? 0));
                                      setStatusTarget(null);
                                      setRefundTarget(null);
                                      setOpenMenuBookingId(null);
                                    }}
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-admin-gray-900 hover:bg-admin-gray-100"
                                  >
                                    Record Balance
                                  </button>
                                )}
                                {showRefund && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setRefundTarget(booking);
                                      setRefundPaymentId(
                                        booking.status === 'CONFIRMED'
                                          ? ''
                                          : (refundableGearPayments(booking)[0]?.id ?? ''),
                                      );
                                      setRefundAmountInr('');
                                      setStatusTarget(null);
                                      setOpenMenuBookingId(null);
                                    }}
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-admin-gray-900 hover:bg-admin-gray-100"
                                  >
                                    Refund
                                  </button>
                                )}
                                {showCancel && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      setStatusTarget(booking);
                                      setNextStatus('CANCELLED');
                                      setRefundTarget(null);
                                      setOpenMenuBookingId(null);
                                    }}
                                    className="flex w-full items-center rounded-lg px-2.5 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50"
                                  >
                                    Cancel
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                    );
                  })()}
                </tr>
                );
              })
            )}
          </tbody>
        </table>
        </div>
      </div>
      )}

      <TablePagination
        totalItems={filteredBookings.length}
        currentPage={currentPage}
        pageSize={pageSize}
        pageSizeOptions={BOOKINGS_PAGE_SIZE_OPTIONS}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />

      {statusTarget && (
        <form
          key={statusTarget.id}
          ref={scrollToForm}
          onSubmit={handleStatusSubmit}
          className="border-t border-admin-gray-200/60 pt-6 flex flex-col space-y-6"
        >
          <StudioFormHeader eyebrow="Booking status" titleClassName="text-title-md" title={<>
            Update {statusTarget.publicReference} → {nextStatus}
          </>} />
          <input
            type="text"
            required
            value={statusReason}
            onChange={(e) => setStatusReason(e.target.value)}
            placeholder="Audit reason (required, min 3 characters)"
            className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
          />
          <div className="studio-actions">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-admin-green-700 text-white font-label text-label-md"
            >
              Confirm {nextStatus}
            </button>
            <button
              type="button"
              onClick={() => setStatusTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-200 font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}

      {balanceTarget && (
        <form
          key={balanceTarget.id}
          ref={scrollToForm}
          aria-label={`Record balance for ${balanceTarget.publicReference}`}
          onSubmit={handleBalanceSubmit}
          className="border-t border-admin-gray-200/60 pt-6 flex flex-col space-y-6"
        >
          <StudioFormHeader eyebrow="Balance payment" titleClassName="text-title-md" title={<>
            Record ₹{(balanceTarget.balanceDueInr ?? 0).toLocaleString('en-IN')} balance for{' '}
            {balanceTarget.publicReference}
          </>} />
          <p className="font-body text-body-sm text-admin-gray-500">
            Use this once the traveller has paid the remaining balance by cash, UPI, or bank
            transfer. It is saved as a separate payment record for finance.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">
                Amount Received (₹)
              </span>
              <input
                type="number"
                min={1}
                max={balanceTarget.balanceDueInr ?? 0}
                value={balanceAmountInr}
                onChange={(e) => setBalanceAmountInr(e.target.value)}
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">Method</span>
              <select
                value={balanceMethod}
                onChange={(e) => setBalanceMethod(e.target.value as BalancePaymentMethod)}
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
              >
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">
                Transaction reference (optional)
              </span>
              <input
                type="text"
                maxLength={120}
                value={balanceReference}
                onChange={(e) => setBalanceReference(e.target.value)}
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm"
              />
            </label>
          </div>
          <div className="studio-actions">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-admin-green-700 text-white font-label text-label-md"
            >
              Record Payment
            </button>
            <button
              type="button"
              onClick={() => setBalanceTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-200 font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}

      {refundTarget && (
        <form
          key={refundTarget.id}
          ref={scrollToForm}
          onSubmit={handleRefundSubmit}
          className="border-t border-admin-gray-200/60 pt-6 flex flex-col space-y-6"
        >
          <StudioFormHeader eyebrow="Refund" titleClassName="text-title-md" title={<>
            Initiate Refund for {refundTarget.publicReference} (Paid online ₹
            {(refundTarget.upfrontAmountInr ?? refundTarget.totalAmountInr).toLocaleString('en-IN')})
          </>} />
          {refundableGearPayments(refundTarget).length > 0 && (
            <label className="flex flex-col gap-1 max-w-md">
              <span className="font-label text-label-sm text-admin-gray-500">Payment to refund</span>
              <select value={refundPaymentId} onChange={(e) => setRefundPaymentId(e.target.value)}>
                {canRefundBookingPayment(refundTarget) && <option value="">Booking payment</option>}
                {refundableGearPayments(refundTarget).map((p) => (
                  <option key={p.id} value={p.id}>
                    Gear add-ons ₹{(p.amountPaise / 100).toLocaleString('en-IN')} (₹
                    {((p.amountPaise - p.refundedPaise) / 100).toLocaleString('en-IN')} refundable)
                  </option>
                ))}
              </select>
            </label>
          )}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">
                Partial Refund Amount in INR (blank for full refund)
              </span>
              <input
                type="number"
                min={1}
                value={refundAmountInr}
                onChange={(e) => setRefundAmountInr(e.target.value)}
                placeholder={String(refundTarget.upfrontAmountInr ?? refundTarget.totalAmountInr)}
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-admin-gray-500">
                Refund Reason
              </span>
              <input
                type="text"
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Reason for refund"
                className="min-h-[40px] rounded-md border border-admin-gray-200 bg-white px-gutter-md font-body text-body-md"
              />
            </label>
          </div>
          <div className="studio-actions">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-admin-green-700 text-white font-label text-label-md"
            >
              Submit Refund
            </button>
            <button
              type="button"
              onClick={() => setRefundTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-200 font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}
      {rosterTarget && (
        <form
          onSubmit={handleSaveRoster}
          className="p-gutter-lg rounded-lg bg-admin-gray-50 border border-admin-gray-200 flex flex-col gap-gutter-md"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-headline text-title-md text-admin-gray-900">
                Group Roster &amp; Forest Permits — {rosterTarget.publicReference}
              </h3>
              <p className="font-body text-xs text-admin-gray-500">
                Edit lead referral source, traveler DOB, ID proofs, and per-traveler forest permits.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs">
              <span className="font-label text-admin-gray-500">Lead / Referral:</span>
              <input
                type="text"
                value={rosterReferral}
                onChange={(e) => setRosterReferral(e.target.value)}
                placeholder="Shibil / Thasni / Instagram"
                className="min-h-[36px] rounded border border-admin-gray-200 bg-white px-2 text-xs"
              />
            </label>
          </div>
          {canViewIdPhotos && <TravelerIdPhotoLinks booking={rosterTarget} getToken={getToken} />}

          <div className="flex flex-col gap-2">
            {rosterRows.map((row, idx) => (
              <div
                key={row.id ?? `new-${idx}`}
                className="grid grid-cols-1 sm:grid-cols-6 gap-2 rounded-md border border-admin-gray-200 bg-white p-2.5 items-center"
              >
                <input
                  type="text"
                  required
                  value={row.fullName}
                  onChange={(e) =>
                    setRosterRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, fullName: e.target.value } : item)),
                    )
                  }
                  placeholder={`Traveler ${idx + 1} Name`}
                  className="min-h-[38px] rounded border border-admin-gray-200 px-2 text-xs"
                />
                <input
                  type="tel"
                  value={row.phone ?? ''}
                  onChange={(e) =>
                    setRosterRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, phone: e.target.value } : item)),
                    )
                  }
                  placeholder="Phone"
                  className="min-h-[38px] rounded border border-admin-gray-200 px-2 text-xs font-mono"
                />
                <input
                  type="date"
                  value={row.dob ?? ''}
                  onChange={(e) =>
                    setRosterRows((prev) =>
                      prev.map((item, i) => (i === idx ? { ...item, dob: e.target.value } : item)),
                    )
                  }
                  aria-label={`Roster Traveler ${idx + 1} DOB`}
                  className="min-h-[38px] rounded border border-admin-gray-200 px-2 text-xs font-mono"
                />
                <select
                  value={row.idProofType ?? ''}
                  onChange={(e) =>
                    setRosterRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, idProofType: (e.target.value || null) as IdProofType | null }
                          : item,
                      ),
                    )
                  }
                  className="min-h-[38px] rounded border border-admin-gray-200 bg-white px-2 text-xs"
                >
                  <option value="">ID Proof Type</option>
                  <option value="Aadhaar">Aadhaar</option>
                  <option value="PAN">PAN</option>
                  <option value="Driving License">Driving License</option>
                </select>
                <input
                  type="text"
                  value={row.idProofNumber ?? ''}
                  onChange={(e) =>
                    setRosterRows((prev) =>
                      prev.map((item, i) =>
                        i === idx ? { ...item, idProofNumber: e.target.value } : item,
                      ),
                    )
                  }
                  placeholder="ID Number"
                  className="min-h-[38px] rounded border border-admin-gray-200 px-2 text-xs font-mono"
                />
                <button
                  type="button"
                  onClick={() =>
                    setRosterRows((prev) =>
                      prev.map((item, i) =>
                        i === idx
                          ? { ...item, forestPermitTaken: !item.forestPermitTaken }
                          : item,
                      ),
                    )
                  }
                  className={
                    row.forestPermitTaken
                      ? 'min-h-[38px] rounded border border-admin-green-300 bg-admin-green-50 px-2 text-xs font-semibold text-admin-green-800'
                      : 'min-h-[38px] rounded border border-amber-300 bg-amber-50 px-2 text-xs font-semibold text-amber-800'
                  }
                >
                  {row.forestPermitTaken ? 'Permit Taken ✓' : 'Permit Pending'}
                </button>
              </div>
            ))}
          </div>

          {rosterError && (
            <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800">
              {rosterError}
            </p>
          )}
          {rosterStale && (
            <button
              type="button"
              onClick={() => void handleReloadRoster()}
              disabled={isBusy}
              className="min-h-[44px] self-start rounded-md border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 disabled:opacity-50"
            >
              Reload latest
            </button>
          )}
          <div className="studio-actions">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-admin-green-700 text-white font-label text-label-md"
            >
              {isBusy ? 'Saving...' : 'Save Roster & Permits'}
            </button>
            <button
              type="button"
              onClick={() => setRosterTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-admin-gray-200 font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}

      {/* Sticky bulk action bar */}
      {canBulkBookingOps && selectedIds.size > 0 && (
        <div
          role="region"
          aria-label="Bulk booking actions"
          className="sticky bottom-[calc(3.5rem+env(safe-area-inset-bottom))] lg:bottom-4 z-30 flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-admin-green-700/30 bg-admin-green-950 px-4 py-3 text-white shadow-xl"
        >
          <span className="font-mono text-sm font-semibold tabular-nums">
            {selectedIds.size} selected
          </span>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkAction('check_in')}
              className="min-h-[44px] rounded-xl bg-admin-green-600 px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              Check in
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkAction('permit_taken')}
              className="min-h-[44px] rounded-xl border border-white/30 bg-white/10 px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              Permit taken
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => void handleBulkAction('permit_pending')}
              className="min-h-[44px] rounded-xl border border-white/30 bg-white/10 px-3 text-xs font-semibold text-white disabled:opacity-50"
            >
              Permit pending
            </button>
            <button
              type="button"
              disabled={bulkBusy}
              onClick={() => setSelectedIds(new Set())}
              className="min-h-[44px] rounded-xl border border-white/30 px-3 text-xs font-semibold text-white/90 disabled:opacity-50"
            >
              Clear
            </button>
          </div>
        </div>
      )}

      {activeDrawerId && !activeDrawerBooking && (
        <p role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-900">
          That booking isn&apos;t in your list. It may have moved to a departure you don&apos;t run.
        </p>
      )}

      {activeDrawerBooking && (
        <BookingDetailDrawer
          booking={activeDrawerBooking}
          batches={batches}
          trips={trips}
          getToken={getToken}
          onClose={closeDrawer}
          onBookingUpdated={(updated) =>
            onBookingsChange(bookings.map((b) => (b.id === updated.id ? updated : b)))
          }
          onRefreshBookings={() => handleRefreshFromServer(false)}
          canUpdateStatus={canUpdateStatus}
          canToggleFieldOps={canToggleFieldOps}
          canViewIdPhotos={canViewIdPhotos}
          canInitiateRefund={canInitiateRefund}
          canUseMessageTemplates={canUseMessageTemplates}
          canRecordBalance={canRecordBalance}
          canTransferBookings={canTransferBookings}
          canMarkNoShow={canMarkNoShow}
          canDownloadReceipts={canDownloadReceipts}
          canViewBilling={canViewBilling}
          canManageInvitations={canManageInvitations}
          canManageOrganizations={canManageOrganizations}
          canManageBilling={canManageBilling}
          canDownloadLeaderReceipts={canDownloadLeaderReceipts}
          onRequestStatus={(b, next) => {
            setStatusTarget(b);
            setNextStatus(next);
            setRefundTarget(null);
          }}
          onRequestBalance={(b) => {
            setBalanceTarget(b);
            setBalanceAmountInr(String(b.balanceDueInr ?? 0));
            setStatusTarget(null);
            setRefundTarget(null);
          }}
          onRequestRefund={(b) => {
            setRefundTarget(b);
            setRefundPaymentId(
              canRefundBookingPayment(b) ? '' : (refundableGearPayments(b)[0]?.id ?? ''),
            );
            setRefundAmountInr('');
            setStatusTarget(null);
          }}
        />
      )}
    </section>
  );
}


import {
  ArrowRightLeft,
  Clock,
  Download,
  FileText,
  IndianRupee,
  MessageSquarePlus,
  RefreshCw,
  UserX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  fetchAdminBookings,
  fetchOnlineBookingStatus,
  toggleAdminBookingCheckIn,
  toggleAdminForestPermit,
  updateAdminBookingRoster,
} from '../../../services/adminCmsApi';
import {
  createBookingNote,
  downloadBookingReceiptPdf,
  fetchBookingNotes,
  fetchBookingPayments,
  fetchBookingTimeline,
  recordAdminOfflineRefund,
  setAdminTravelerNoShow,
  transferAdminBooking,
} from '../../../services/productivityApi';
import type {
  AdminBatch,
  AdminBookingSummary,
  AdminTravelerRosterItemInput,
  AdminTrip,
} from '../../../types/admin';
import type { IdProofType } from '../../../types/booking';
import type {
  BookingNote,
  BookingPaymentsResponse,
  BookingTimelineEntry,
  OfflineRefundMethod,
} from '../../../types/productivity';
import { formatDateTimeIst, formatIsoDate, todayIst } from '../../../utils/batchLifecycle';
import { isRosterStale, ROSTER_RELOAD_FAILED } from '../../../utils/rosterRevision';
import { HandbookButton } from '../../booking/HandbookDownload';
import { fetchAdminHandbook } from '../../../services/handbookApi';
import { saveBlob } from '../../../utils/download';
import { describeGearLine } from '../../../utils/gear';
import { statusBadgeClass } from '../AdminFormPrimitives';
import { TravelerIdPhotoLinks } from '../TravelerIdPhotoLinks';
import { TravelerSubstitutionPanel } from './TravelerSubstitutionPanel';
import { BookingCoordinatorPanel } from '../organizations/BookingCoordinatorPanel';
import { PaymentSchedulePanel } from './PaymentSchedulePanel';
import { MessageTemplatePicker } from '../messaging/MessageTemplatePicker';
import { PaymentLinkControl } from '../PaymentLinkControl';
import { PaymentProofControl } from '../PaymentProofControl';
import { BookingChangesPanel } from './BookingChangesPanel';
import { GroupInvitationsPanel } from './GroupInvitationsPanel';
import { SplitPaymentsPanel } from './SplitPaymentsPanel';
import { StaffWaiverPanel } from './StaffWaiverPanel';
import { BookingDocumentsPanel } from '../billing/BookingDocumentsPanel';
import { holdsSeats, isTravelling } from '../../../utils/bookingStatus';

export type BookingDrawerTab = 'details' | 'timeline' | 'notes' | 'payments' | 'changes' | 'group';

interface BookingDetailDrawerProps {
  booking: AdminBookingSummary;
  batches: AdminBatch[];
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  onClose: () => void;
  onBookingUpdated: (updated: AdminBookingSummary) => void;
  /** Refresh full list (e.g. after transfer/refund changes seat counts or balances). */
  onRefreshBookings?: () => Promise<void>;
  /** Capabilities */
  canUpdateStatus: boolean;
  canToggleFieldOps: boolean;
  canViewIdPhotos: boolean;
  canInitiateRefund: boolean;
  canUseMessageTemplates?: boolean;
  canRecordBalance: boolean;
  canTransferBookings: boolean;
  canMarkNoShow: boolean;
  canDownloadReceipts: boolean;
  canViewBilling?: boolean;
  /** Group invitation routes use the desk guard (ops, super admin, trek leaders). */
  canManageInvitations?: boolean;
  /** Organization and coordinator edits use the ops guard (operations, super admin). */
  canManageOrganizations?: boolean;
  canManageBilling?: boolean;
  canDownloadLeaderReceipts?: boolean;
  /** Reuse existing parent inline actions when clicked from Details tab. */
  onRequestStatus?: (booking: AdminBookingSummary, next: 'CONFIRMED' | 'CANCELLED' | 'COMPLETED') => void;
  onRequestBalance?: (booking: AdminBookingSummary) => void;
  onRequestRefund?: (booking: AdminBookingSummary) => void;
  initialTab?: BookingDrawerTab;
}

const NOTE_MAX = 1000;
const AMOUNT_RE = /^\d{1,8}(\.\d{1,2})?$/;

const PAYMENT_PURPOSE_LABELS: Record<string, string> = {
  BOOKING: 'Booking payment',
  BALANCE: 'Balance payment',
  ADDONS: 'Gear payment',
};

const TIMELINE_KIND_LABELS: Record<string, string> = {
  status: 'Status',
  payment: 'Payment',
  refund: 'Refund',
  note: 'Note',
  audit: 'Action',
};

function formatInrDecimal(inr: number): string {
  const hasDecimals = Math.abs(inr % 1) > 0.001;
  return `₹${inr.toLocaleString('en-IN', {
    minimumFractionDigits: hasDecimals ? 2 : 0,
    maximumFractionDigits: 2,
  })}`;
}

function generateIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `offref-${crypto.randomUUID()}`;
  }
  return `offref-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function buildRosterRows(booking: AdminBookingSummary): AdminTravelerRosterItemInput[] {
  const existing = booking.travelers ?? [];
  const totalRows = Math.max(booking.seatCount, existing.length);
  return Array.from({ length: totalRows }, (_, idx) => {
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
}

export function BookingDetailDrawer({
  booking,
  batches,
  trips,
  getToken,
  onClose,
  onBookingUpdated,
  onRefreshBookings,
  canUpdateStatus,
  canToggleFieldOps,
  canViewIdPhotos,
  canInitiateRefund,
  canUseMessageTemplates = false,
  canRecordBalance,
  canTransferBookings,
  canMarkNoShow,
  canDownloadReceipts,
  canViewBilling = false,
  canManageInvitations = true,
  canManageOrganizations = false,
  canManageBilling = false,
  canDownloadLeaderReceipts = false,
  onRequestStatus,
  onRequestBalance,
  onRequestRefund,
  initialTab = 'details',
}: BookingDetailDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useFocusTrap(true, drawerRef, onClose);

  const [activeTab, setActiveTab] = useState<BookingDrawerTab>(initialTab);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [isBusy, setIsBusy] = useState(false);

  // Roster editor state (Details tab)
  const [rosterReferral, setRosterReferral] = useState(booking.leadReferralSource ?? '');
  const [rosterRows, setRosterRows] = useState<AdminTravelerRosterItemInput[]>(() =>
    buildRosterRows(booking),
  );
  // The revision the editable rows were built from: sent back so a stale form is refused.
  const [rosterBaseRevision, setRosterBaseRevision] = useState<number>(
    booking.rosterRevision ?? 0,
  );
  const [rosterStale, setRosterStale] = useState(false);
  useEffect(() => {
    setRosterReferral(booking.leadReferralSource ?? '');
    setRosterRows(buildRosterRows(booking));
    setRosterBaseRevision(booking.rosterRevision ?? 0);
    setRosterStale(false);
  }, [booking]);

  // Transfer state
  const [transferBatchId, setTransferBatchId] = useState('');
  const [transferReason, setTransferReason] = useState('');
  const [transferOpen, setTransferOpen] = useState(false);

  // Payments tab state
  const [payments, setPayments] = useState<BookingPaymentsResponse | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);

  // Timeline state
  const [timeline, setTimeline] = useState<BookingTimelineEntry[] | null>(null);
  const [timelineLoading, setTimelineLoading] = useState(false);
  const [timelineError, setTimelineError] = useState<string | null>(null);

  // Notes state
  const [notes, setNotes] = useState<BookingNote[] | null>(null);
  const [notesLoading, setNotesLoading] = useState(false);
  const [notesError, setNotesError] = useState<string | null>(null);
  const [noteBody, setNoteBody] = useState('');
  const [noteSaving, setNoteSaving] = useState(false);

  // Offline refund state (Payments tab)
  const [refundAmount, setRefundAmount] = useState('');
  const [refundMethod, setRefundMethod] = useState<OfflineRefundMethod>('UPI');
  const [refundRef, setRefundRef] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundConfirming, setRefundConfirming] = useState(false);
  const [refundBusy, setRefundBusy] = useState(false);
  const [refundError, setRefundError] = useState<string | null>(null);
  const refundKeyRef = useRef<string | null>(null);
  const refundSubmittingRef = useRef(false);

  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const [razorpayConfigured, setRazorpayConfigured] = useState<boolean | null>(null);
  const [paymentsPaused, setPaymentsPaused] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token || controller.signal.aborted) return;
        const status = await fetchOnlineBookingStatus(token, controller.signal);
        if (!controller.signal.aborted) {
          setRazorpayConfigured(Boolean(status.razorpayConfigured));
          setPaymentsPaused(status.onlinePaymentsPaused === true);
        }
      } catch {
        // Unknown stays unknown: no link and no wrong claim about the setup.
      }
    })();
    return () => controller.abort();
  }, [getToken]);

  const currentBatch = useMemo(
    () => batches.find((b) => b.id === booking.batchId),
    [batches, booking.batchId],
  );
  const currentTrip = useMemo(
    () => (currentBatch ? trips.find((t) => t.id === currentBatch.tripId) : undefined),
    [trips, currentBatch],
  );
  const today = todayIst();
  const canNoShowToday =
    canMarkNoShow &&
    Boolean(currentBatch && currentBatch.startDate <= today) &&
    holdsSeats(booking.status);

  // Open future batches of the same trip with enough seats left.
  const transferTargets = useMemo(() => {
    if (!currentBatch) return [];
    return batches
      .filter((b) => {
        if (b.id === booking.batchId) return false;
        if (b.tripId !== currentBatch.tripId) return false;
        if (b.status !== 'OPEN') return false;
        if (b.startDate < today) return false;
        const left =
          typeof b.seatsLeft === 'number'
            ? b.seatsLeft
            : Math.max(0, b.totalSeats - b.bookedSeats - b.reservedSeats);
        return left >= booking.seatCount;
      })
      .sort((a, b) => a.startDate.localeCompare(b.startDate));
  }, [batches, currentBatch, booking.batchId, booking.seatCount, today]);

  const loadTimeline = useCallback(
    async (signal?: AbortSignal) => {
      setTimelineLoading(true);
      setTimelineError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        const rows = await fetchBookingTimeline(token, booking.id, signal);
        setTimeline(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setTimelineError(err instanceof Error ? err.message : 'Unable to load timeline.');
      } finally {
        if (!signal?.aborted) setTimelineLoading(false);
      }
    },
    [booking.id, getToken],
  );

  const loadPayments = useCallback(
    async (signal?: AbortSignal) => {
      setPaymentsLoading(true);
      setPaymentsError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        setPayments(await fetchBookingPayments(token, booking.id, signal));
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setPaymentsError(err instanceof Error ? err.message : 'Unable to load payments.');
      } finally {
        if (!signal?.aborted) setPaymentsLoading(false);
      }
    },
    [booking.id, getToken],
  );

  const loadNotes = useCallback(
    async (signal?: AbortSignal) => {
      setNotesLoading(true);
      setNotesError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        const rows = await fetchBookingNotes(token, booking.id, signal);
        setNotes(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setNotesError(err instanceof Error ? err.message : 'Unable to load notes.');
      } finally {
        if (!signal?.aborted) setNotesLoading(false);
      }
    },
    [booking.id, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    if (activeTab === 'timeline' && timeline === null) {
      void loadTimeline(controller.signal);
    }
    if (activeTab === 'payments' && payments === null) {
      void loadPayments(controller.signal);
    }
    if (activeTab === 'notes' && notes === null) {
      void loadNotes(controller.signal);
    }
    return () => controller.abort();
  }, [activeTab, timeline, payments, notes, loadTimeline, loadPayments, loadNotes]);

  const maxOfflineRefundPaise = payments?.offlineRefundablePaise ?? 0;
  const maxOfflineRefundInr = maxOfflineRefundPaise / 100;

  const handleToggleCheckIn = async () => {
    setIsBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await toggleAdminBookingCheckIn(token, booking.id, !booking.checkedInAt);
      onBookingUpdated(updated);
      setActionMessage(
        updated.checkedInAt ? 'Booking checked in.' : 'Check-in cleared.',
      );
      setTimeline(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update check-in.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleTogglePermit = async () => {
    setIsBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await toggleAdminForestPermit(token, booking.id, {
        forestPermitTaken: !booking.forestPermitTaken,
      });
      onBookingUpdated(updated);
      setActionMessage(
        updated.forestPermitTaken ? 'Forest permit marked Taken.' : 'Forest permit marked Pending.',
      );
      setTimeline(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update forest permit.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleToggleNoShow = async (travelerId: string, currentlyNoShow: boolean) => {
    setIsBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await setAdminTravelerNoShow(token, booking.id, {
        travelerId,
        noShow: !currentlyNoShow,
      });
      onBookingUpdated(updated);
      setActionMessage(!currentlyNoShow ? 'Traveller marked as no-show.' : 'No-show cleared.');
      setTimeline(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update no-show status.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleSaveRoster = async (e: FormEvent) => {
    e.preventDefault();
    setIsBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const allPermitsTaken =
        rosterRows.length > 0 && rosterRows.every((r) => Boolean(r.forestPermitTaken));
      const updated = await updateAdminBookingRoster(token, booking.id, {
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
      onBookingUpdated(updated);
      setActionMessage(`Saved roster for ${updated.publicReference}.`);
      setTimeline(null);
    } catch (err) {
      setRosterStale(isRosterStale(err));
      setActionError(err instanceof Error ? err.message : 'Unable to save roster.');
    } finally {
      setIsBusy(false);
    }
  };

  /** Fetch the latest copy of this booking; the [booking] effect rebuilds the editors. */
  const reloadBooking = async () => {
    const token = await getToken();
    if (!token) throw new Error('Administrator session expired.');
    const rows = await fetchAdminBookings(token, { search: booking.publicReference });
    const fresh = rows.find((row) => row.id === booking.id);
    if (!fresh) throw new Error('missing');
    onBookingUpdated(fresh);
  };

  const handleReloadRoster = async () => {
    setIsBusy(true);
    try {
      await reloadBooking();
      setActionError(null);
    } catch {
      setActionError(ROSTER_RELOAD_FAILED);
    } finally {
      setIsBusy(false);
    }
  };

  const handleTransferSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!transferBatchId) {
      setActionError('Select a target batch.');
      return;
    }
    if (transferReason.trim().length < 3) {
      setActionError('Enter a transfer reason (at least 3 characters).');
      return;
    }
    setIsBusy(true);
    setActionError(null);
    setActionMessage(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const updated = await transferAdminBooking(token, booking.id, {
        targetBatchId: transferBatchId,
        reason: transferReason.trim(),
      });
      onBookingUpdated(updated);
      await onRefreshBookings?.();
      setTransferOpen(false);
      setTransferBatchId('');
      setTransferReason('');
      setActionMessage(
        'Booking transferred. Check-in and forest permits have been cleared; price and payments stay unchanged.',
      );
      setTimeline(null);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to transfer booking.');
    } finally {
      setIsBusy(false);
    }
  };

  const handleAddNote = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = noteBody.trim();
    if (!trimmed) return;
    setNoteSaving(true);
    setNotesError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const created = await createBookingNote(token, booking.id, trimmed);
      setNotes((prev) => [created, ...(prev ?? [])]);
      setNoteBody('');
      setTimeline(null);
    } catch (err) {
      setNotesError(err instanceof Error ? err.message : 'Unable to save note.');
    } finally {
      setNoteSaving(false);
    }
  };

  const handleDownloadReceipt = async () => {
    if (receiptBusy) return;
    setReceiptBusy(true);
    setReceiptError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const blob = await downloadBookingReceiptPdf(token, booking.id);
      saveBlob(blob, `receipt-${booking.publicReference}.pdf`);
    } catch (err) {
      setReceiptError(err instanceof Error ? err.message : 'Unable to download receipt.');
    } finally {
      setReceiptBusy(false);
    }
  };

  const handlePrepareOfflineRefund = (e: FormEvent) => {
    e.preventDefault();
    setRefundError(null);
    const cleaned = refundAmount.replace(/[,\s₹]/g, '');
    if (!AMOUNT_RE.test(cleaned) || Number(cleaned) <= 0) {
      setRefundError('Enter a valid refund amount in ₹.');
      return;
    }
    const amt = Number(cleaned);
    if (Math.round(amt * 100) > maxOfflineRefundPaise) {
      setRefundError(`Amount cannot exceed ${formatInrDecimal(maxOfflineRefundInr)}.`);
      return;
    }
    if (refundReason.trim().length < 3) {
      setRefundError('Enter a refund reason (at least 3 characters).');
      return;
    }
    if (!refundKeyRef.current) {
      refundKeyRef.current = generateIdempotencyKey();
    }
    setRefundConfirming(true);
  };

  const handleConfirmOfflineRefund = async () => {
    if (refundSubmittingRef.current) return;
    const cleaned = refundAmount.replace(/[,\s₹]/g, '');
    const key = refundKeyRef.current ?? generateIdempotencyKey();
    refundKeyRef.current = key;
    refundSubmittingRef.current = true;
    setRefundBusy(true);
    setRefundError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const result = await recordAdminOfflineRefund(
        token,
        booking.id,
        {
          amountInr: cleaned,
          method: refundMethod,
          reference: refundRef.trim() || null,
          reason: refundReason.trim(),
        },
        key,
      );
      // Success: clear the key so a subsequent separate refund gets a new key.
      refundKeyRef.current = null;
      setRefundConfirming(false);
      setRefundAmount('');
      setRefundRef('');
      setRefundReason('');
      setActionMessage(
        `Offline refund recorded (${formatInrDecimal(result.refundedPaise / 100)}). Status: ${result.bookingStatus}.`,
      );
      setTimeline(null);
      await Promise.all([loadPayments(), onRefreshBookings?.()]);
    } catch (err) {
      // Keep refundKeyRef.current intact so retrying reuses the same Idempotency-Key.
      setRefundError(err instanceof Error ? err.message : 'Unable to record offline refund.');
    } finally {
      refundSubmittingRef.current = false;
      setRefundBusy(false);
    }
  };

  const clearRefundKey = () => {
    refundKeyRef.current = null;
    setRefundConfirming(false);
  };

  const tabs: Array<{ id: BookingDrawerTab; label: string }> = [
    { id: 'details', label: 'Details' },
    { id: 'timeline', label: 'Timeline' },
    { id: 'notes', label: 'Notes' },
    { id: 'payments', label: 'Payments' },
    ...(booking.seatCount >= 2 ? [{ id: 'group' as const, label: 'Group' }] : []),
    ...(canTransferBookings || canViewBilling || canToggleFieldOps
      ? [{ id: 'changes' as const, label: 'Changes' }]
      : []),
  ];

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex justify-end bg-admin-gray-900/40 backdrop-blur-sm"
      role="presentation"
      onClick={onClose}
    >
      <div
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex h-[100dvh] w-full flex-col bg-admin-gray-50 shadow-2xl sm:max-w-xl"
      >
        {/* Header */}
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 bg-white px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="font-mono text-xs font-semibold text-admin-green-800 break-all">
                {booking.publicReference}
              </p>
              <span className={statusBadgeClass(booking.status)}>{booking.status}</span>
            </div>
            <h2
              id={headingId}
              className="mt-0.5 font-admin-display text-lg font-semibold text-admin-gray-900 break-words"
            >
              {booking.leadName}
            </h2>
            <p className="font-mono text-xs text-admin-gray-500 tabular-nums">
              {booking.seatCount} {booking.seatCount === 1 ? 'seat' : 'seats'} ·{' '}
              {formatInrDecimal(booking.totalAmountInr)}
              {currentBatch ? ` · ${currentBatch.batchCode}` : ''}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {canUseMessageTemplates && booking.leadPhone && (
              <MessageTemplatePicker
                phone={booking.leadPhone}
                recipientLabel={booking.leadName}
                bookingId={booking.id}
                getToken={getToken}
                vars={{
                  name: booking.leadName,
                  trip: trips.find((t) => t.id === currentBatch?.tripId)?.title ?? '',
                  date: currentBatch ? formatIsoDate(currentBatch.startDate) : '',
                  reference: booking.publicReference,
                  balance: `₹${(booking.balanceDueInr ?? 0).toLocaleString('en-IN')}`,
                }}
              />
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close booking details"
              className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
            >
              <X className="h-5 w-5" aria-hidden="true" />
            </button>
          </div>
        </header>

        {/* Tab strip */}
        <div
          role="tablist"
          aria-label="Booking drawer tabs"
          className="flex gap-1 overflow-x-auto border-b border-admin-gray-200 bg-white px-3 py-1.5 sm:px-4"
        >
          {tabs.map((t) => {
            const active = activeTab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setActiveTab(t.id)}
                className={`min-h-[44px] shrink-0 rounded-full px-2 text-sm sm:px-4 font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600 ${
                  active
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-600 hover:bg-admin-gray-100 hover:text-admin-gray-900'
                }`}
              >
                {t.label}
              </button>
            );
          })}
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] space-y-4 sm:p-5">
          {actionMessage && (
            <p
              role="status"
              className="rounded-xl border border-admin-green-200 bg-admin-green-50 px-3.5 py-2.5 text-sm text-admin-green-800"
            >
              {actionMessage}
            </p>
          )}
          {actionError && (
            <p
              role="alert"
              className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-sm text-rose-800"
            >
              {actionError}
            </p>
          )}
          {rosterStale && (
            <button
              type="button"
              onClick={() => void handleReloadRoster()}
              disabled={isBusy}
              className="min-h-[44px] self-start rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 disabled:opacity-50"
            >
              Reload latest
            </button>
          )}

          {activeTab === 'group' && booking.seatCount >= 2 && (
            <div className="space-y-4">
              {canManageInvitations && (
                <GroupInvitationsPanel
                  mode="admin"
                  bookingId={booking.id}
                  seatCount={booking.seatCount}
                  getToken={getToken}
                />
              )}
              {canViewBilling && (
                <SplitPaymentsPanel
                  bookingId={booking.id}
                  seatCount={booking.seatCount}
                  balanceDueInr={booking.balanceDueInr ?? 0}
                  tripTitle={currentTrip?.title ?? undefined}
                  getToken={getToken}
                  onChanged={async () => {
                    setPayments(null);
                    await onRefreshBookings?.();
                  }}
                />
              )}
            </div>
          )}

          {activeTab === 'changes' && (
            <BookingChangesPanel
              booking={booking}
              batches={batches}
              trips={trips}
              getToken={getToken}
              canChange={canTransferBookings}
              canSeeMoney={canViewBilling}
              canReturnMoney={canInitiateRefund}
              canRecordGear={canToggleFieldOps}
              onChanged={async () => {
                setTimeline(null);
                setPayments(null);
                await onRefreshBookings?.();
              }}
            />
          )}

          {/* DETAILS TAB */}
          {activeTab === 'details' && (
            <div className="space-y-4">
              <section className="studio-card space-y-2">
                <h3 className="text-sm font-semibold text-admin-gray-900">Booking summary</h3>
                <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-2">
                  <div>
                    <dt className="text-xs text-admin-gray-500">Trip &amp; batch</dt>
                    <dd className="font-medium text-admin-gray-900 break-words">
                      {currentTrip?.title ?? '—'}
                      {currentBatch ? ` (${currentBatch.batchCode})` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Departure dates</dt>
                    <dd className="font-mono text-xs text-admin-gray-900 tabular-nums">
                      {currentBatch ? `${formatIsoDate(currentBatch.startDate)} – ${formatIsoDate(currentBatch.endDate)}` : '—'}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Contact</dt>
                    <dd className="font-mono text-xs text-admin-gray-900 break-all">
                      {booking.leadPhone}
                      {booking.leadEmail ? ` · ${booking.leadEmail}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Pickup point</dt>
                    <dd className="text-admin-gray-900">{booking.pickupPoint || '—'}</dd>
                  </div>
                  {booking.packageName && (
                    <div>
                      <dt className="text-xs text-admin-gray-500">Package</dt>
                      <dd className="text-admin-gray-900">{booking.packageName}</dd>
                    </div>
                  )}
                  <div>
                    <dt className="text-xs text-admin-gray-500">Channel</dt>
                    <dd className="font-mono text-xs text-admin-gray-900">
                      {booking.bookingSource ?? 'WEBSITE'}
                      {booking.leadReferralSource ? ` · ${booking.leadReferralSource}` : ''}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-xs text-admin-gray-500">Balance due</dt>
                    <dd className="font-mono text-sm font-semibold tabular-nums text-admin-gray-900">
                      {formatInrDecimal(booking.balanceDueInr ?? 0)}
                    </dd>
                  </div>
                </dl>
                {booking.gearAddons && booking.gearAddons.length > 0 && (
                  <p className="pt-1 text-xs text-admin-gray-600">
                    Gear: {booking.gearAddons.map(describeGearLine).join(', ')}
                  </p>
                )}
                {canUpdateStatus && isTravelling(booking.status) && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <HandbookButton
                      load={async () => {
                        const token = await getToken();
                        if (!token) throw new Error('Administrator session expired.');
                        return fetchAdminHandbook(token, booking.id, booking.publicReference);
                      }}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-admin-green-700 bg-white px-4 text-sm font-semibold text-admin-green-800"
                    />
                  </div>
                )}
              </section>

              {canToggleFieldOps && holdsSeats(booking.status) && currentBatch && (
                <StaffWaiverPanel
                  bookingId={booking.id}
                  trekStart={currentBatch.startDate}
                  getToken={getToken}
                />
              )}

              {/* Quick actions */}
              <section className="studio-card space-y-3">
                <h3 className="text-sm font-semibold text-admin-gray-900">Actions</h3>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {canToggleFieldOps &&
                    holdsSeats(booking.status) && (
                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleToggleCheckIn()}
                        className="min-h-[44px] rounded-xl border border-admin-green-300 bg-admin-green-50 px-3 text-sm font-semibold text-admin-green-800 disabled:opacity-50"
                      >
                        {booking.checkedInAt ? 'Clear Check-In' : 'Check In'}
                      </button>
                    )}
                  {canToggleFieldOps &&
                    holdsSeats(booking.status) && (
                    <button
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handleTogglePermit()}
                      className="min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-800 disabled:opacity-50"
                    >
                      {booking.forestPermitTaken ? 'Mark Permit Pending' : 'Mark Permit Taken'}
                    </button>
                  )}
                  {canRecordBalance &&
                    isTravelling(booking.status) &&
                    (booking.balanceDueInr ?? 0) > 0 &&
                    onRequestBalance && (
                      <button
                        type="button"
                        onClick={() => {
                          onRequestBalance(booking);
                          onClose();
                        }}
                        className="min-h-[44px] rounded-xl border border-amber-300 bg-amber-50 px-3 text-sm font-semibold text-amber-900"
                      >
                        Record Balance
                      </button>
                    )}
                  {canUpdateStatus && isTravelling(booking.status) && onRequestStatus && (
                    <button
                      type="button"
                      onClick={() => {
                        onRequestStatus(booking, 'COMPLETED');
                        onClose();
                      }}
                      className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900"
                    >
                      Mark Completed
                    </button>
                  )}
                  {canInitiateRefund &&
                    (isTravelling(booking.status) ||
                      (booking.status === 'CANCELLED' && booking.confirmedAt)) &&
                    onRequestRefund && (
                    <button
                      type="button"
                      onClick={() => {
                        onRequestRefund(booking);
                        onClose();
                      }}
                      className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900"
                    >
                      Online Refund
                    </button>
                  )}
                  {canUpdateStatus &&
                    booking.status !== 'CANCELLED' &&
                    booking.status !== 'COMPLETED' &&
                    onRequestStatus && (
                      <button
                        type="button"
                        onClick={() => {
                          onRequestStatus(booking, 'CANCELLED');
                          onClose();
                        }}
                        className="min-h-[44px] rounded-xl border border-rose-200 bg-rose-50 px-3 text-sm font-semibold text-rose-700"
                      >
                        Cancel Booking
                      </button>
                    )}
                </div>

                {/* Transfer section (ops only, confirmed bookings) */}
                {canTransferBookings && isTravelling(booking.status) && (
                  <div className="border-t border-admin-gray-200 pt-3">
                    <button
                      type="button"
                      aria-expanded={transferOpen}
                      onClick={() => setTransferOpen((v) => !v)}
                      className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 hover:border-admin-green-700"
                    >
                      <ArrowRightLeft className="h-4 w-4" aria-hidden="true" />
                      <span>{transferOpen ? 'Hide Transfer' : 'Transfer to another batch'}</span>
                    </button>

                    {transferOpen && (
                      <form onSubmit={(e) => void handleTransferSubmit(e)} className="mt-3 space-y-3">
                        <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                          Price and payments stay unchanged on this booking. Check-in, no-show,
                          and forest permits will be cleared after transfer.
                        </p>
                        {transferTargets.length === 0 ? (
                          <p className="text-sm text-admin-gray-600">
                            No open future batch of the same trip has {booking.seatCount} free
                            seat(s).
                          </p>
                        ) : (
                          <>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-semibold text-admin-gray-700">
                                Target batch
                              </span>
                              <select
                                required
                                value={transferBatchId}
                                onChange={(e) => setTransferBatchId(e.target.value)}
                                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                              >
                                <option value="">Select a batch…</option>
                                {transferTargets.map((b) => {
                                  const left =
                                    typeof b.seatsLeft === 'number'
                                      ? b.seatsLeft
                                      : Math.max(0, b.totalSeats - b.bookedSeats - b.reservedSeats);
                                  return (
                                    <option key={b.id} value={b.id}>
                                      {b.batchCode} · {formatIsoDate(b.startDate)} ({left} seats left)
                                    </option>
                                  );
                                })}
                              </select>
                            </label>
                            <label className="flex flex-col gap-1">
                              <span className="text-xs font-semibold text-admin-gray-700">
                                Reason (min 3 chars)
                              </span>
                              <input
                                type="text"
                                required
                                minLength={3}
                                maxLength={200}
                                value={transferReason}
                                onChange={(e) => setTransferReason(e.target.value)}
                                placeholder="e.g. Traveller requested next weekend"
                                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                              />
                            </label>
                            <button
                              type="submit"
                              disabled={isBusy}
                              className="min-h-[44px] w-full rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                            >
                              {isBusy ? 'Transferring…' : 'Confirm Transfer'}
                            </button>
                          </>
                        )}
                      </form>
                    )}
                  </div>
                )}
              </section>

              {/* Per-traveller No-show (from start date onward) */}
              {canNoShowToday && (booking.travelers ?? []).length > 0 && (
                <section className="studio-card space-y-2.5">
                  <div className="flex items-center gap-2">
                    <UserX className="h-4 w-4 text-admin-gray-600" aria-hidden="true" />
                    <h3 className="text-sm font-semibold text-admin-gray-900">
                      Attendance &amp; No-show
                    </h3>
                  </div>
                  <ul className="divide-y divide-admin-gray-100">
                    {(booking.travelers ?? []).map((t) => {
                      const isNoShow = Boolean(t.noShowAt);
                      const isCheckedIn = Boolean(t.checkedInAt);
                      return (
                        <li
                          key={t.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2"
                        >
                          <div className="min-w-0">
                            <p className="text-sm font-medium text-admin-gray-900">{t.fullName}</p>
                            <p className="text-xs text-admin-gray-500">
                              {isCheckedIn
                                ? 'Checked in'
                                : isNoShow
                                  ? 'Marked as No-show'
                                  : 'Not checked in'}
                            </p>
                          </div>
                          <button
                            type="button"
                            disabled={isBusy || isCheckedIn}
                            onClick={() => void handleToggleNoShow(t.id, isNoShow)}
                            className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold disabled:opacity-50 ${
                              isNoShow
                                ? 'border-rose-300 bg-rose-50 text-rose-800'
                                : 'border-admin-gray-300 bg-white text-admin-gray-900'
                            }`}
                          >
                            {isNoShow ? 'Clear No-show' : 'Mark No-show'}
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                </section>
              )}

              {/* Roster editor */}
              {canUpdateStatus && (
                <form onSubmit={(e) => void handleSaveRoster(e)} className="studio-card space-y-3">
                  <h3 className="text-sm font-semibold text-admin-gray-900">
                    Group Roster &amp; Forest Permits
                  </h3>
                  <label className="flex flex-col gap-1">
                    <span className="text-xs font-semibold text-admin-gray-600">
                      Lead / Referral Source
                    </span>
                    <input
                      type="text"
                      value={rosterReferral}
                      onChange={(e) => setRosterReferral(e.target.value)}
                      placeholder="Shibil / Thasni / Instagram"
                      className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                    />
                  </label>
                  {canViewIdPhotos && (
                    <TravelerIdPhotoLinks booking={booking} getToken={getToken} />
                  )}
                  <div className="space-y-3">
                    {rosterRows.map((row, idx) => (
                      <div
                        key={row.id ?? `new-${idx}`}
                        className="grid grid-cols-1 gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:grid-cols-2"
                      >
                        <input
                          type="text"
                          required
                          aria-label={`Traveler ${idx + 1} Name`}
                          value={row.fullName}
                          onChange={(e) =>
                            setRosterRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, fullName: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder={`Traveler ${idx + 1} Name`}
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                        />
                        <input
                          type="tel"
                          inputMode="tel"
                          aria-label={`Traveler ${idx + 1} Phone`}
                          value={row.phone ?? ''}
                          onChange={(e) =>
                            setRosterRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, phone: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="Phone"
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
                        />
                        <input
                          type="date"
                          aria-label={`Traveler ${idx + 1} DOB`}
                          value={row.dob ?? ''}
                          onChange={(e) =>
                            setRosterRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, dob: e.target.value } : item,
                              ),
                            )
                          }
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
                        />
                        <select
                          aria-label={`Traveler ${idx + 1} ID Type`}
                          value={row.idProofType ?? ''}
                          onChange={(e) =>
                            setRosterRows((prev) =>
                              prev.map((item, i) =>
                                i === idx
                                  ? {
                                      ...item,
                                      idProofType: (e.target.value || null) as IdProofType | null,
                                    }
                                  : item,
                              ),
                            )
                          }
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                        >
                          <option value="">ID Proof Type</option>
                          <option value="Aadhaar">Aadhaar</option>
                          <option value="PAN">PAN</option>
                          <option value="Driving License">Driving License</option>
                        </select>
                        <input
                          type="text"
                          aria-label={`Traveler ${idx + 1} ID Number`}
                          value={row.idProofNumber ?? ''}
                          onChange={(e) =>
                            setRosterRows((prev) =>
                              prev.map((item, i) =>
                                i === idx ? { ...item, idProofNumber: e.target.value } : item,
                              ),
                            )
                          }
                          placeholder="ID Number"
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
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
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-semibold ${
                            row.forestPermitTaken
                              ? 'border-admin-green-300 bg-admin-green-50 text-admin-green-800'
                              : 'border-amber-300 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {row.forestPermitTaken ? 'Permit Taken ✓' : 'Permit Pending'}
                        </button>
                      </div>
                    ))}
                  </div>
                  <button
                    type="submit"
                    disabled={isBusy}
                    className="min-h-[44px] w-full rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {isBusy ? 'Saving…' : 'Save Roster & Permits'}
                  </button>
                </form>
              )}

              {canUpdateStatus && (
                <TravelerSubstitutionPanel
                  booking={booking}
                  getToken={getToken}
                  onBookingUpdated={onBookingUpdated}
                  onReloadBooking={reloadBooking}
                />
              )}

              {canViewBilling && (
                <PaymentSchedulePanel
                  bookingId={booking.id}
                  getToken={getToken}
                  canEdit={canViewBilling}
                  refreshKey={`${booking.totalAmountInr}:${booking.balanceDueInr}:${booking.batchId}:${booking.status}`}
                />
              )}

              {canManageOrganizations && (
                <BookingCoordinatorPanel
                  booking={booking}
                  getToken={getToken}
                  onBookingUpdated={onBookingUpdated}
                />
              )}
            </div>
          )}

          {/* TIMELINE TAB */}
          {activeTab === 'timeline' && (
            <section className="studio-card space-y-3" aria-label="Booking timeline">
              <div className="flex items-center justify-between gap-2">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-admin-gray-900">
                  <Clock className="h-4 w-4 text-admin-gray-500" aria-hidden="true" />
                  <span>Activity Timeline</span>
                </h3>
                <button
                  type="button"
                  disabled={timelineLoading}
                  onClick={() => void loadTimeline()}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-200 px-3 text-xs font-semibold text-admin-gray-700"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${timelineLoading ? 'animate-spin' : ''}`} aria-hidden="true" />
                  <span>Refresh</span>
                </button>
              </div>

              {timelineLoading && (
                <p aria-busy="true" className="text-sm text-admin-gray-500">
                  Loading timeline…
                </p>
              )}
              {timelineError && (
                <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
                  <span>{timelineError}</span>
                  <button
                    type="button"
                    onClick={() => void loadTimeline()}
                    className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
                  >
                    Retry
                  </button>
                </div>
              )}
              {!timelineLoading && !timelineError && (timeline ?? []).length === 0 && (
                <p className="text-sm text-admin-gray-500">No activity recorded yet.</p>
              )}
              {!timelineLoading && !timelineError && (timeline ?? []).length > 0 && (
                <ol className="divide-y divide-admin-gray-100">
                  {(timeline ?? []).map((entry, idx) => (
                    <li key={`${entry.at}-${entry.kind}-${idx}`} className="py-3 space-y-0.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="inline-flex items-center rounded-full border border-admin-gray-200 bg-admin-gray-50 px-2 py-0.5 font-mono text-[11px] font-semibold uppercase text-admin-gray-700">
                          {TIMELINE_KIND_LABELS[entry.kind] ?? entry.kind}
                        </span>
                        <time className="font-mono text-[11px] text-admin-gray-500 tabular-nums">
                          {formatDateTimeIst(entry.at)}
                        </time>
                      </div>
                      <p className="text-sm font-medium text-admin-gray-900">{entry.title}</p>
                      {entry.actor && (
                        <p className="text-xs text-admin-gray-500">By {entry.actor}</p>
                      )}
                    </li>
                  ))}
                </ol>
              )}
            </section>
          )}

          {/* NOTES TAB */}
          {activeTab === 'notes' && (
            <div className="space-y-4">
              <form onSubmit={(e) => void handleAddNote(e)} className="studio-card space-y-3">
                <label htmlFor="booking-note-input" className="flex items-center gap-2 text-sm font-semibold text-admin-gray-900">
                  <MessageSquarePlus className="h-4 w-4 text-admin-gray-500" aria-hidden="true" />
                  <span>Add internal note</span>
                </label>
                <textarea
                  id="booking-note-input"
                  rows={3}
                  maxLength={NOTE_MAX}
                  value={noteBody}
                  onChange={(e) => setNoteBody(e.target.value)}
                  placeholder="Write an internal note for the team…"
                  className="w-full rounded-xl border border-admin-gray-300 bg-white px-3 py-2.5 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
                />
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs text-admin-gray-500 tabular-nums">
                    {noteBody.length} / {NOTE_MAX}
                  </span>
                  <button
                    type="submit"
                    disabled={noteSaving || noteBody.trim().length === 0}
                    className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                  >
                    {noteSaving ? 'Saving…' : 'Add Note'}
                  </button>
                </div>
              </form>

              <section className="studio-card space-y-3" aria-label="Internal notes">
                <h3 className="text-sm font-semibold text-admin-gray-900">Notes history</h3>
                {notesLoading && (
                  <p aria-busy="true" className="text-sm text-admin-gray-500">
                    Loading notes…
                  </p>
                )}
                {notesError && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
                    <span>{notesError}</span>
                    <button
                      type="button"
                      onClick={() => void loadNotes()}
                      className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!notesLoading && !notesError && (notes ?? []).length === 0 && (
                  <p className="text-sm text-admin-gray-500">No internal notes yet.</p>
                )}
                {!notesLoading && !notesError && (notes ?? []).length > 0 && (
                  <ul className="divide-y divide-admin-gray-100">
                    {(notes ?? []).map((n) => (
                      <li key={n.id} className="py-3 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-admin-gray-500">
                          <span className="font-semibold text-admin-gray-800">
                            {n.authorName ?? 'Staff'}
                          </span>
                          <time className="font-mono tabular-nums">
                            {formatDateTimeIst(n.createdAt)}
                          </time>
                        </div>
                        <p className="whitespace-pre-wrap text-sm text-admin-gray-900 break-words">
                          {n.body}
                        </p>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          )}

          {/* PAYMENTS TAB */}
          {activeTab === 'payments' && (
            <div className="space-y-4">
              {canDownloadReceipts && (
                <div className="studio-card flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <FileText className="h-4 w-4 text-admin-gray-600" aria-hidden="true" />
                    <span className="text-sm font-semibold text-admin-gray-900">
                      Payment statement (PDF)
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={receiptBusy}
                    onClick={() => void handleDownloadReceipt()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-admin-green-700 bg-white px-4 text-sm font-semibold text-admin-green-800 disabled:opacity-50"
                  >
                    <Download className="h-4 w-4" aria-hidden="true" />
                    <span>{receiptBusy ? 'Downloading…' : 'Payment statement'}</span>
                  </button>
                  {receiptError && (
                    <p role="alert" className="w-full text-xs text-rose-700">
                      {receiptError}
                    </p>
                  )}
                </div>
              )}

              <BookingDocumentsPanel
                bookingId={booking.id}
                bookingReference={booking.publicReference}
                getToken={getToken}
                canViewBilling={canViewBilling}
                canManageBilling={canManageBilling}
                canDownloadLeaderReceipts={canDownloadLeaderReceipts}
              />

              {(booking.balanceDueInr ?? 0) > 0 && isTravelling(booking.status) && (
                <section className="studio-card space-y-2" aria-label="Share payment link">
                  <h3 className="text-sm font-semibold text-admin-gray-900">
                    Balance payment link
                  </h3>
                  <PaymentLinkControl
                    booking={booking}
                    tripTitle={currentTrip?.title ?? null}
                    dateRange={
                      currentBatch
                        ? `${formatIsoDate(currentBatch.startDate)} – ${formatIsoDate(currentBatch.endDate)}`
                        : null
                    }
                    razorpayConfigured={razorpayConfigured}
                    paymentsPaused={paymentsPaused}
                    getToken={getToken}
                    onShared={() => setTimeline(null)}
                  />
                </section>
              )}

              <section className="studio-card space-y-3" aria-label="Captured payments and refunds">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-admin-gray-900">
                  <IndianRupee className="h-4 w-4 text-admin-gray-500" aria-hidden="true" />
                  <span>Captured payments &amp; refunds</span>
                </h3>
                {paymentsLoading && (
                  <p aria-busy="true" className="text-sm text-admin-gray-500">
                    Loading payment history…
                  </p>
                )}
                {paymentsError && (
                  <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 p-3 text-sm text-rose-800">
                    <span>{paymentsError}</span>
                    <button
                      type="button"
                      onClick={() => void loadPayments()}
                      className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
                    >
                      Retry
                    </button>
                  </div>
                )}
                {!paymentsLoading && !paymentsError && (
                  <>
                    <div className="space-y-2">
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
                        Captured payments
                      </p>
                      {(payments?.payments ?? []).length === 0 ? (
                        <p className="text-sm text-admin-gray-500">No captured payments yet.</p>
                      ) : (
                        <ul className="divide-y divide-admin-gray-100 rounded-xl border border-admin-gray-200 px-3">
                          {(payments?.payments ?? []).map((p) => (
                            <li key={p.id} className="space-y-2 py-2.5">
                              <div>
                                <p className="text-sm font-medium text-admin-gray-900">
                                  {PAYMENT_PURPOSE_LABELS[p.purpose] ?? 'Payment'}:{' '}
                                  {formatInrDecimal(p.amountPaise / 100)}
                                </p>
                                <p className="font-mono text-xs text-admin-gray-500 tabular-nums">
                                  {p.provider} · {formatDateTimeIst(p.capturedAt)}
                                </p>
                              </div>
                              {p.isOffline && (
                                <PaymentProofControl
                                  bookingId={booking.id}
                                  paymentId={p.id}
                                  hasProof={Boolean(p.hasProof)}
                                  getToken={getToken}
                                  onProofChanged={(pid, hasProof) => {
                                    setPayments((prev) =>
                                      prev
                                        ? {
                                            ...prev,
                                            payments: prev.payments.map((row) =>
                                              row.id === pid ? { ...row, hasProof } : row,
                                            ),
                                          }
                                        : prev,
                                    );
                                  }}
                                />
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>

                    <div className="space-y-2 pt-2">
                      <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-admin-gray-500">
                        Refunds
                      </p>
                      {(payments?.refunds ?? []).length === 0 ? (
                        <p className="text-sm text-admin-gray-500">No refunds recorded.</p>
                      ) : (
                        <ul className="divide-y divide-admin-gray-100 rounded-xl border border-admin-gray-200 px-3">
                          {(payments?.refunds ?? []).map((r) => (
                            <li key={r.id} className="py-2.5">
                              <p className="text-sm font-medium text-admin-gray-900">
                                Refund {r.status.toLowerCase()}
                                {r.amountPaise !== null && `: ${formatInrDecimal(r.amountPaise / 100)}`}
                              </p>
                              <p className="font-mono text-xs text-admin-gray-500 tabular-nums">
                                {r.offline ? 'Offline' : 'Online'} · 
                                {formatDateTimeIst(r.at)}
                              </p>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </>
                )}
              </section>

              {/* Record offline refund (same guard as existing refund button; only when offline payments exist) */}
              {canInitiateRefund && maxOfflineRefundPaise > 0 && (
                <section className="studio-card space-y-3" aria-label="Record offline refund">
                  <div>
                    <h3 className="text-sm font-semibold text-admin-gray-900">
                      Record offline refund
                    </h3>
                    <p className="text-xs text-admin-gray-600 tabular-nums">
                      Maximum refundable offline amount:{' '}
                      <span className="font-semibold text-admin-gray-900">
                        {formatInrDecimal(maxOfflineRefundInr)}
                      </span>
                    </p>
                  </div>

                  {refundError && (
                    <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
                      {refundError}
                    </p>
                  )}

                  {!refundConfirming ? (
                    <form onSubmit={handlePrepareOfflineRefund} className="space-y-3">
                      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-admin-gray-700">
                            Amount (₹)
                          </span>
                          <input
                            type="text"
                            inputMode="decimal"
                            required
                            value={refundAmount}
                            onChange={(e) => {
                              setRefundAmount(e.target.value);
                              clearRefundKey();
                            }}
                            placeholder={String(maxOfflineRefundInr)}
                            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono tabular-nums"
                          />
                        </label>
                        <label className="flex flex-col gap-1">
                          <span className="text-xs font-semibold text-admin-gray-700">
                            Method
                          </span>
                          <select
                            value={refundMethod}
                            onChange={(e) => {
                              setRefundMethod(e.target.value as OfflineRefundMethod);
                              clearRefundKey();
                            }}
                            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                          >
                            <option value="UPI">UPI</option>
                            <option value="CASH">Cash</option>
                            <option value="BANK_TRANSFER">Bank transfer</option>
                          </select>
                        </label>
                      </div>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-admin-gray-700">
                          Reference (optional)
                        </span>
                        <input
                          type="text"
                          maxLength={120}
                          value={refundRef}
                          onChange={(e) => {
                            setRefundRef(e.target.value);
                            clearRefundKey();
                          }}
                          placeholder="UTR / receipt number"
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
                        />
                      </label>
                      <label className="flex flex-col gap-1">
                        <span className="text-xs font-semibold text-admin-gray-700">
                          Reason (min 3 chars)
                        </span>
                        <input
                          type="text"
                          required
                          minLength={3}
                          maxLength={255}
                          value={refundReason}
                          onChange={(e) => {
                            setRefundReason(e.target.value);
                            clearRefundKey();
                          }}
                          placeholder="Reason for offline refund"
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                        />
                      </label>
                      <button
                        type="submit"
                        disabled={refundBusy}
                        className="min-h-[44px] w-full rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                      >
                        Review offline refund
                      </button>
                    </form>
                  ) : (
                    <div className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5">
                      <p className="text-sm font-semibold text-amber-950">
                        Confirm recording offline refund of{' '}
                        <span className="font-mono tabular-nums">
                          {formatInrDecimal(Number(refundAmount.replace(/[,\s₹]/g, '')))}
                        </span>{' '}
                        via {refundMethod.replace('_', ' ')}?
                      </p>
                      <p className="text-xs text-amber-900">
                        This marks the refund as processed immediately against offline payment(s).
                      </p>
                      <div className="flex flex-wrap gap-2">
                        <button
                          type="button"
                          disabled={refundBusy}
                          onClick={() => void handleConfirmOfflineRefund()}
                          className="min-h-[44px] flex-1 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
                        >
                          {refundBusy ? 'Recording…' : 'Confirm refund'}
                        </button>
                        <button
                          type="button"
                          disabled={refundBusy}
                          onClick={() => setRefundConfirming(false)}
                          className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800"
                        >
                          Edit
                        </button>
                      </div>
                    </div>
                  )}
                </section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

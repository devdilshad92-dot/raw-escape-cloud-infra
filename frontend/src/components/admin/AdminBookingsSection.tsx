import { useMemo, useState } from 'react';
import {
  downloadBookingsExport,
  fetchAdminBookings,
  initiateAdminRefund,
  recordAdminOfflinePayment,
  toggleAdminBookingCheckIn,
  updateAdminBookingStatus,
} from '../../services/adminCmsApi';
import type {
  AdminBatch,
  AdminBookingStatusUpdateInput,
  AdminBookingSummary,
  AdminTrip,
  BalancePaymentMethod,
} from '../../types/admin';
import type { WhatsAppTemplatesConfig } from '../../types/landing';
import { saveBlob } from '../../utils/download';
import { describeGearLine } from '../../utils/gear';
import { AdminOfflineBookingModal } from './AdminOfflineBookingModal';
import { DEFAULT_PAGE_SIZE, paginateItems, TablePagination } from './TablePagination';

interface AdminBookingsSectionProps {
  bookings: AdminBookingSummary[];
  batches?: AdminBatch[];
  trips?: AdminTrip[];
  whatsappTemplates?: WhatsAppTemplatesConfig | null;
  canUpdateStatus: boolean;
  canInitiateRefund: boolean;
  /** Record an advance booking's balance collected offline. */
  canRecordBalance?: boolean;
  getToken: () => Promise<string | null>;
  onBookingsChange: (next: AdminBookingSummary[]) => void;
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
  canRecordBalance = false,
  getToken,
  onBookingsChange,
}: AdminBookingsSectionProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [sourceFilter, setSourceFilter] = useState('ALL');
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(DEFAULT_PAGE_SIZE);
  const [isOfflineModalOpen, setIsOfflineModalOpen] = useState(false);

  const [statusTarget, setStatusTarget] = useState<AdminBookingSummary | null>(null);
  const [nextStatus, setNextStatus] = useState<AdminBookingStatusUpdateInput['status']>('CANCELLED');
  const [statusReason, setStatusReason] = useState('');

  const [refundTarget, setRefundTarget] = useState<AdminBookingSummary | null>(null);
  const [refundAmountInr, setRefundAmountInr] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const [balanceTarget, setBalanceTarget] = useState<AdminBookingSummary | null>(null);
  const [balanceMethod, setBalanceMethod] = useState<BalancePaymentMethod>('UPI');
  const [balanceAmountInr, setBalanceAmountInr] = useState('');
  const [balanceReference, setBalanceReference] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const batchesById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);
  const tripsById = useMemo(() => new Map(trips.map((t) => [t.id, t])), [trips]);

  const filteredBookings = bookings.filter((b) => {
    if (statusFilter === 'DROPPED') {
      if (b.status !== 'EXPIRED' && b.status !== 'PAYMENT_FAILED') return false;
    } else if (statusFilter !== 'ALL' && b.status !== statusFilter) {
      return false;
    }
    const src = b.bookingSource ?? 'WEBSITE';
    if (sourceFilter === 'WEBSITE' && src !== 'WEBSITE') return false;
    if (sourceFilter === 'OFFLINE' && src === 'WEBSITE') return false;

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

  const paginatedBookings = paginateItems(filteredBookings, currentPage, pageSize);

  /** Reload bookings; only a manual sync announces itself, so action messages stay visible. */
  const handleRefreshFromServer = async (announce = false) => {
    setError(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const fresh = await fetchAdminBookings(token, {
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
      const refund = await initiateAdminRefund(token, refundTarget.id, {
        amountPaise: parsedInr !== null ? Math.round(parsedInr * 100) : null,
        reason: refundReason.trim(),
      });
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
      setError(err instanceof Error ? err.message : 'Unable to initiate refund.');
    } finally {
      setIsBusy(false);
    }
  };

  return (
    <section
      aria-labelledby="bookings-mgr-heading"
      className="p-3.5 sm:p-gutter-lg md:p-gutter-xl rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-wrap items-center justify-between gap-gutter-md">
        <div>
          <h2 id="bookings-mgr-heading" className="font-headline text-headline-md text-on-surface">
            Booking, Payment &amp; Refund Ledger
          </h2>
          <p className="font-body text-body-md text-on-surface-variant">
            Search passenger manifests, audit reservation states, and initiate authorized refunds.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-gutter-xs">
          {canUpdateStatus && batches.length > 0 && (
            <button
              type="button"
              disabled={isBusy}
              onClick={() => setIsOfflineModalOpen(true)}
              className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              + Offline Booking
            </button>
          )}
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleExport('xlsx')}
            className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface font-label text-label-md"
          >
            Export Excel
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleExport('pdf')}
            className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface font-label text-label-md"
          >
            Manifest PDF
          </button>
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleRefreshFromServer(true)}
            className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface font-label text-label-md"
          >
            Sync Bookings
          </button>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row gap-gutter-sm">
        <input
          type="search"
          aria-label="Search bookings"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            setCurrentPage(1);
          }}
          placeholder="Search reference, traveler name, email, or phone..."
          className="flex-1 min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
        />

        <select
          aria-label="Filter bookings by source"
          value={sourceFilter}
          onChange={(e) => {
            setSourceFilter(e.target.value);
            setCurrentPage(1);
          }}
          className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
        >
          {SOURCE_FILTERS.map((sf) => (
            <option key={sf.value} value={sf.value}>
              {sf.label}
            </option>
          ))}
        </select>

        <select
          aria-label="Filter bookings by status"
          value={statusFilter}
          onChange={(e) => {
            setStatusFilter(e.target.value);
            setCurrentPage(1);
          }}
          className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
        >
          {BOOKING_STATUS_FILTERS.map((st) => (
            <option key={st} value={st}>
              {st === 'DROPPED' ? 'DROPPED / EXPIRED HOLDS' : st}
            </option>
          ))}
        </select>
      </div>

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

      <div className="overflow-x-auto rounded-md border border-outline-variant bg-surface">
        <table className="w-full text-left border-collapse">
          <thead>
            <tr className="border-b border-outline-variant bg-surface-container-low font-label text-label-sm text-on-surface-variant">
              <th className="px-gutter-md py-gutter-sm">Reference</th>
              <th className="px-gutter-md py-gutter-sm">Lead Traveler</th>
              <th className="px-gutter-md py-gutter-sm">Seats</th>
              <th className="px-gutter-md py-gutter-sm">Amount</th>
              <th className="px-gutter-md py-gutter-sm">Status</th>
              {(canUpdateStatus || canInitiateRefund || canRecordBalance) && (
                <th className="px-gutter-md py-gutter-sm text-right">Actions</th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant font-body text-body-sm">
            {filteredBookings.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-gutter-md py-gutter-lg text-center text-on-surface-variant">
                  No matching bookings found.
                </td>
              </tr>
            ) : (
              paginatedBookings.map((booking) => (
                <tr key={booking.id}>
                  <td className="px-gutter-md py-gutter-sm font-mono text-primary">
                    <div>{booking.publicReference}</div>
                    {booking.bookingSource && booking.bookingSource !== 'WEBSITE' && (
                      <span className="inline-block mt-0.5 px-1.5 py-0.5 rounded bg-secondary-container text-on-secondary-container text-[10px]">
                        {booking.bookingSource}
                      </span>
                    )}
                  </td>
                  <td className="px-gutter-md py-gutter-sm">
                    <div className="font-medium text-on-surface">{booking.leadName}</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant">
                      {booking.leadEmail} • {booking.leadPhone}
                    </div>
                    {booking.packageName && (
                      <div
                        data-testid={`admin-booking-package-${booking.publicReference}`}
                        className="font-label text-label-sm text-secondary"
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
                        className="font-mono text-mono-sm text-on-surface-variant"
                      >
                        Gear: {booking.gearAddons.map(describeGearLine).join(', ')} (₹
                        {(booking.addonsTotalInr ?? 0).toLocaleString('en-IN')})
                      </div>
                    )}
                  </td>
                  <td className="px-gutter-md py-gutter-sm font-mono tabular-nums">
                    {booking.seatCount}
                  </td>
                  <td className="px-gutter-md py-gutter-sm font-mono tabular-nums">
                    ₹{booking.totalAmountInr.toLocaleString('en-IN')}
                    {(booking.groupDiscountInr ?? 0) + (booking.promoDiscountInr ?? 0) > 0 && (
                      <div className="text-mono-sm text-on-surface-variant">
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
                  <td className="px-gutter-md py-gutter-sm font-mono">{booking.status}</td>
                  {(canUpdateStatus || canInitiateRefund || canRecordBalance) && (
                    <td className="px-gutter-md py-gutter-sm text-right">
                      <div className="inline-flex flex-wrap justify-end items-center gap-gutter-xs">
                        {whatsappTemplates && (
                          <a
                            href={buildQuickWhatsAppHref(booking, whatsappTemplates)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="px-2 py-1 rounded border border-success text-success font-label text-label-sm"
                          >
                            WhatsApp
                          </a>
                        )}
                        {canUpdateStatus &&
                          (booking.status === 'CONFIRMED' || booking.status === 'COMPLETED') && (
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleToggleCheckIn(booking)}
                              className={`px-2 py-1 rounded border font-label text-label-sm ${
                                booking.checkedInAt
                                  ? 'border-primary bg-primary-container text-on-primary-container'
                                  : 'border-outline-variant bg-surface text-on-surface'
                              }`}
                            >
                              {booking.checkedInAt ? '✓ Checked In' : 'Check In'}
                            </button>
                          )}
                        {canUpdateStatus && booking.status === 'CONFIRMED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusTarget(booking);
                              setNextStatus('COMPLETED');
                              setRefundTarget(null);
                            }}
                            className="px-2 py-1 rounded border border-success text-success font-label text-label-sm"
                          >
                            Mark Completed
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
                            className="px-2 py-1 rounded border border-outline-variant bg-surface-container-low font-label text-label-sm"
                          >
                            Confirm
                          </button>
                        )}
                        {canUpdateStatus &&
                          booking.status !== 'CANCELLED' &&
                          booking.status !== 'COMPLETED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setStatusTarget(booking);
                              setNextStatus('CANCELLED');
                              setRefundTarget(null);
                            }}
                            className="px-2 py-1 rounded bg-error-container text-on-error-container font-label text-label-sm"
                          >
                            Cancel
                          </button>
                        )}
                        {canRecordBalance &&
                          booking.status === 'CONFIRMED' &&
                          (booking.balanceDueInr ?? 0) > 0 && (
                            <button
                              type="button"
                              onClick={() => {
                                setBalanceTarget(booking);
                                setBalanceAmountInr(String(booking.balanceDueInr ?? 0));
                                setStatusTarget(null);
                                setRefundTarget(null);
                              }}
                              className="px-2 py-1 rounded border border-primary text-primary font-label text-label-sm"
                            >
                              Record Balance
                            </button>
                          )}
                        {canInitiateRefund && booking.status === 'CONFIRMED' && (
                          <button
                            type="button"
                            onClick={() => {
                              setRefundTarget(booking);
                              setRefundAmountInr('');
                              setStatusTarget(null);
                            }}
                            className="px-2 py-1 rounded bg-secondary-container text-on-secondary-container font-label text-label-sm"
                          >
                            Refund
                          </button>
                        )}
                      </div>
                    </td>
                  )}
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>

      <TablePagination
        totalItems={filteredBookings.length}
        currentPage={currentPage}
        pageSize={pageSize}
        onPageChange={setCurrentPage}
        onPageSizeChange={setPageSize}
      />

      {statusTarget && (
        <form
          onSubmit={handleStatusSubmit}
          className="p-gutter-md rounded-lg border border-primary/40 bg-surface flex flex-col gap-gutter-sm"
        >
          <h3 className="font-headline text-title-md text-on-surface">
            Update {statusTarget.publicReference} → {nextStatus}
          </h3>
          <input
            type="text"
            required
            value={statusReason}
            onChange={(e) => setStatusReason(e.target.value)}
            placeholder="Audit reason (required, min 3 characters)"
            className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
          />
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              Confirm {nextStatus}
            </button>
            <button
              type="button"
              onClick={() => setStatusTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-outline-variant font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}

      {balanceTarget && (
        <form
          aria-label={`Record balance for ${balanceTarget.publicReference}`}
          onSubmit={handleBalanceSubmit}
          className="p-gutter-md rounded-lg border border-primary/40 bg-surface flex flex-col gap-gutter-sm"
        >
          <h3 className="font-headline text-title-md text-on-surface">
            Record ₹{(balanceTarget.balanceDueInr ?? 0).toLocaleString('en-IN')} balance for{' '}
            {balanceTarget.publicReference}
          </h3>
          <p className="font-body text-body-sm text-on-surface-variant">
            Use this once the traveller has paid the remaining balance by cash, UPI, or bank
            transfer. It is saved as a separate payment record for finance.
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Amount Received (₹)
              </span>
              <input
                type="number"
                min={1}
                max={balanceTarget.balanceDueInr ?? 0}
                value={balanceAmountInr}
                onChange={(e) => setBalanceAmountInr(e.target.value)}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Method</span>
              <select
                value={balanceMethod}
                onChange={(e) => setBalanceMethod(e.target.value as BalancePaymentMethod)}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
              >
                <option value="UPI">UPI</option>
                <option value="CASH">Cash</option>
                <option value="BANK_TRANSFER">Bank transfer</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Transaction reference (optional)
              </span>
              <input
                type="text"
                maxLength={120}
                value={balanceReference}
                onChange={(e) => setBalanceReference(e.target.value)}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              Record Payment
            </button>
            <button
              type="button"
              onClick={() => setBalanceTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-outline-variant font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}

      {refundTarget && (
        <form
          onSubmit={handleRefundSubmit}
          className="p-gutter-md rounded-lg border border-primary/40 bg-surface flex flex-col gap-gutter-sm"
        >
          <h3 className="font-headline text-title-md text-on-surface">
            Initiate Refund for {refundTarget.publicReference} (Paid online ₹
            {(refundTarget.upfrontAmountInr ?? refundTarget.totalAmountInr).toLocaleString('en-IN')})
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Partial Refund Amount in INR (blank for full refund)
              </span>
              <input
                type="number"
                min={1}
                value={refundAmountInr}
                onChange={(e) => setRefundAmountInr(e.target.value)}
                placeholder={String(refundTarget.upfrontAmountInr ?? refundTarget.totalAmountInr)}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">
                Refund Reason
              </span>
              <input
                type="text"
                required
                value={refundReason}
                onChange={(e) => setRefundReason(e.target.value)}
                placeholder="Reason for refund"
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
              />
            </label>
          </div>
          <div className="flex gap-2">
            <button
              type="submit"
              disabled={isBusy}
              className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md"
            >
              Submit Refund
            </button>
            <button
              type="button"
              onClick={() => setRefundTarget(null)}
              className="min-h-[40px] px-gutter-md rounded-md border border-outline-variant font-label text-label-md"
            >
              Close
            </button>
          </div>
        </form>
      )}
      <AdminOfflineBookingModal
        isOpen={isOfflineModalOpen}
        batches={batches}
        trips={trips}
        getToken={getToken}
        onClose={() => setIsOfflineModalOpen(false)}
        onCreated={(created) => {
          onBookingsChange([created, ...bookings]);
          setFeedback(`Created offline booking ${created.publicReference}.`);
        }}
      />
    </section>
  );
}


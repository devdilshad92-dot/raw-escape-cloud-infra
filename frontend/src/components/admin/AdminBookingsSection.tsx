import { useState } from 'react';
import {
  fetchAdminBookings,
  initiateAdminRefund,
  updateAdminBookingStatus,
} from '../../services/adminCmsApi';
import type { AdminBookingSummary } from '../../types/admin';

interface AdminBookingsSectionProps {
  bookings: AdminBookingSummary[];
  canUpdateStatus: boolean;
  canInitiateRefund: boolean;
  getToken: () => Promise<string | null>;
  onBookingsChange: (next: AdminBookingSummary[]) => void;
}

const BOOKING_STATUS_FILTERS = [
  'ALL',
  'CONFIRMED',
  'RESERVED',
  'PAYMENT_PENDING',
  'PAYMENT_FAILED',
  'EXPIRED',
  'CANCELLED',
  'REFUND_PENDING',
  'REFUNDED',
  'PARTIALLY_REFUNDED',
];

/**
 * Operational booking manifest, status override, and finance refund initiation view.
 */
export function AdminBookingsSection({
  bookings,
  canUpdateStatus,
  canInitiateRefund,
  getToken,
  onBookingsChange,
}: AdminBookingsSectionProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');

  const [statusTarget, setStatusTarget] = useState<AdminBookingSummary | null>(null);
  const [nextStatus, setNextStatus] = useState<'CONFIRMED' | 'CANCELLED'>('CANCELLED');
  const [statusReason, setStatusReason] = useState('');

  const [refundTarget, setRefundTarget] = useState<AdminBookingSummary | null>(null);
  const [refundAmountInr, setRefundAmountInr] = useState('');
  const [refundReason, setRefundReason] = useState('');

  const [isBusy, setIsBusy] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const filteredBookings = bookings.filter((b) => {
    if (statusFilter !== 'ALL' && b.status !== statusFilter) {
      return false;
    }
    if (searchQuery.trim()) {
      const q = searchQuery.trim().toLowerCase();
      return (
        b.publicReference.toLowerCase().includes(q) ||
        b.leadName.toLowerCase().includes(q) ||
        b.leadEmail.toLowerCase().includes(q)
      );
    }
    return true;
  });

  const handleRefreshFromServer = async () => {
    setError(null);
    setIsBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const fresh = await fetchAdminBookings(token, {
        status: statusFilter,
        search: searchQuery,
      });
      onBookingsChange(fresh);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to refresh bookings.');
    } finally {
      setIsBusy(false);
    }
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
      className="p-gutter-lg md:p-gutter-xl rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg"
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

        <button
          type="button"
          disabled={isBusy}
          onClick={handleRefreshFromServer}
          className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface font-label text-label-md"
        >
          Sync Bookings
        </button>
      </div>

      <div className="flex flex-col sm:flex-row gap-gutter-sm">
        <input
          type="search"
          aria-label="Search bookings"
          value={searchQuery}
          onChange={(e) => setSearchQuery(e.target.value)}
          placeholder="Search reference, traveler name, or email..."
          className="flex-1 min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
        />

        <select
          aria-label="Filter bookings by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-mono text-mono-sm"
        >
          {BOOKING_STATUS_FILTERS.map((st) => (
            <option key={st} value={st}>
              {st}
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
              {(canUpdateStatus || canInitiateRefund) && (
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
              filteredBookings.map((booking) => (
                <tr key={booking.id}>
                  <td className="px-gutter-md py-gutter-sm font-mono text-primary">
                    {booking.publicReference}
                  </td>
                  <td className="px-gutter-md py-gutter-sm">
                    <div className="font-medium text-on-surface">{booking.leadName}</div>
                    <div className="font-mono text-mono-sm text-on-surface-variant">
                      {booking.leadEmail} • {booking.leadPhone}
                    </div>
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
                  </td>
                  <td className="px-gutter-md py-gutter-sm font-mono">{booking.status}</td>
                  {(canUpdateStatus || canInitiateRefund) && (
                    <td className="px-gutter-md py-gutter-sm text-right">
                      <div className="inline-flex items-center gap-gutter-xs">
                        {canUpdateStatus && booking.status !== 'CONFIRMED' && (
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
                        {canUpdateStatus && booking.status !== 'CANCELLED' && (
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

      {refundTarget && (
        <form
          onSubmit={handleRefundSubmit}
          className="p-gutter-md rounded-lg border border-primary/40 bg-surface flex flex-col gap-gutter-sm"
        >
          <h3 className="font-headline text-title-md text-on-surface">
            Initiate Refund for {refundTarget.publicReference} (Paid ₹
            {refundTarget.totalAmountInr.toLocaleString('en-IN')})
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
                placeholder={String(refundTarget.totalAmountInr)}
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
    </section>
  );
}


import type { BookingReservation } from '../../types/booking';
import type { BatchAvailability, TripDetail } from '../../types/landing';

interface CheckoutSummaryCardProps {
  trip: TripDetail;
  batch: BatchAvailability;
  seatCount: number;
  reservation: BookingReservation | null;
}

function formatInr(amountInr: number): string {
  return `₹${amountInr.toLocaleString('en-IN')}`;
}

function formatDateRange(startDate: string, endDate: string): string {
  const start = new Date(`${startDate}T00:00:00`);
  const end = new Date(`${endDate}T00:00:00`);
  if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) {
    return `${startDate} – ${endDate}`;
  }
  const formatter = new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  return `${formatter.format(start)} – ${formatter.format(end)}`;
}

/**
 * Sticky booking price breakdown and active reservation summary sidebar.
 */
export function CheckoutSummaryCard({
  trip,
  batch,
  seatCount,
  reservation,
}: CheckoutSummaryCardProps) {
  const activeSeatCount = reservation ? reservation.seatCount : seatCount;
  const totalAmountInr = reservation
    ? reservation.totalAmountInr
    : batch.priceInr * activeSeatCount;
  const totalFormatted = reservation ? reservation.totalFormatted : formatInr(totalAmountInr);
  // Display-only comparison; the payable total always comes from the active price.
  const savingsInr =
    batch.originalPriceInr && batch.originalPriceInr > batch.priceInr
      ? (batch.originalPriceInr - batch.priceInr) * activeSeatCount
      : 0;

  return (
    <aside
      aria-label="Booking summary"
      className="p-gutter-lg rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-lg md:sticky md:top-24"
    >
      <div className="flex items-center gap-gutter-md border-b border-outline-variant pb-gutter-md">
        <img
          src={trip.coverImageUrl}
          alt={trip.coverImageAlt}
          className="w-16 h-16 rounded-md object-cover shrink-0 bg-surface-container"
        />
        <div className="flex flex-col gap-0.5">
          <h2 className="font-headline text-title-md text-on-surface">{trip.title}</h2>
          <p className="font-mono text-mono-sm text-secondary tabular-nums">
            {batch.batchCode} • {trip.durationLabel}
          </p>
          <p className="font-body text-body-sm text-on-surface-variant">
            {formatDateRange(batch.startDate, batch.endDate)}
          </p>
        </div>
      </div>

      {reservation && (
        <div className="p-gutter-md rounded-md bg-surface border border-outline-variant flex flex-col gap-gutter-xs">
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-sm text-on-surface-variant">
              Booking Reference
            </span>
            <span className="font-mono text-label-lg text-primary font-semibold">
              {reservation.publicReference}
            </span>
          </div>
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-sm text-on-surface-variant">Status</span>
            <span className="font-mono text-mono-sm text-on-surface">{reservation.status}</span>
          </div>
        </div>
      )}

      <div className="flex flex-col gap-gutter-sm font-body text-body-md">
        <div className="flex items-center justify-between gap-gutter-sm">
          <span className="text-on-surface-variant">
            Expedition Fare ({activeSeatCount} ×{' '}
            {savingsInr > 0 && batch.originalPriceFormatted && (
              <>
                <s className="tabular-nums">
                  <span className="sr-only">Original price </span>
                  {batch.originalPriceFormatted}
                </s>{' '}
              </>
            )}
            {batch.priceFormatted})
          </span>
          <span className="font-mono text-on-surface tabular-nums">{totalFormatted}</span>
        </div>

        {savingsInr > 0 && (
          <p
            data-testid="checkout-savings"
            className="font-mono text-mono-sm text-success tabular-nums"
          >
            You save {formatInr(savingsInr)} on this booking
          </p>
        )}

        <div className="border-t border-outline-variant pt-gutter-sm flex items-center justify-between gap-gutter-sm">
          <span className="font-headline text-title-md text-on-surface">Total Payable</span>
          <span
            data-testid="checkout-total-payable"
            className="font-mono text-title-lg text-primary tabular-nums"
          >
            {totalFormatted}
          </span>
        </div>
      </div>

      <p className="font-body text-body-sm text-on-surface-variant">
        {reservation
          ? 'Your seats are temporarily held. Complete payment before the timer expires to confirm your booking.'
          : 'Seats are locked atomically for a limited hold window while you complete Razorpay payment.'}
      </p>
    </aside>
  );
}


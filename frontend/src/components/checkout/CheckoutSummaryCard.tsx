import type { BookingReservation, GearAddon, PriceQuote } from '../../types/booking';
import { addonsTotal, describeGearLine } from '../../utils/gear';
import type { BatchAvailability, TripDetail, TripPackage } from '../../types/landing';

interface CheckoutSummaryCardProps {
  trip: TripDetail;
  batch: BatchAvailability;
  seatCount: number;
  reservation: BookingReservation | null;
  /** Live server quote for the current selection, when available. */
  quote?: PriceQuote | null;
  /** Deposit chosen at checkout (before reserving); null for full payment. */
  advanceTotalInr?: number | null;
  /** Chosen trip package; its price replaces the batch price. */
  selectedPackage?: TripPackage | null;
  /** Gear add-on lines chosen before reserving (server-priced once quoted). */
  gearLines?: GearAddon[];
}

interface Breakdown {
  subtotalInr: number;
  groupDiscountPercent: number | null;
  groupDiscountInr: number;
  promoCode: string | null;
  promoDiscountInr: number;
  referralCode: string | null;
  referralDiscountInr: number;
  totalInr: number;
}

function reservationBreakdown(reservation: BookingReservation): Breakdown {
  return {
    subtotalInr: reservation.subtotalInr ?? reservation.totalAmountInr,
    groupDiscountPercent: reservation.groupDiscountPercent ?? null,
    groupDiscountInr: reservation.groupDiscountInr ?? 0,
    promoCode: reservation.promoCode ?? null,
    promoDiscountInr: reservation.promoDiscountInr ?? 0,
    referralCode: reservation.referralCodeUsed ?? null,
    referralDiscountInr: reservation.referralDiscountInr ?? 0,
    totalInr: reservation.totalAmountInr,
  };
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
  quote = null,
  advanceTotalInr = null,
  selectedPackage = null,
  gearLines = [],
}: CheckoutSummaryCardProps) {
  const addonLines = reservation ? (reservation.gearAddons ?? []) : gearLines;
  const addonsInr = reservation ? (reservation.addonsTotalInr ?? 0) : addonsTotal(addonLines);
  // Per-seat price shown in the fare line: the package's when one is chosen.
  const unitPriceInr = reservation?.unitPriceInr ?? selectedPackage?.priceInr ?? batch.priceInr;
  const unitOriginalInr = selectedPackage
    ? (selectedPackage.originalPriceInr ?? null)
    : (batch.originalPriceInr ?? null);
  const unitPriceLabel = formatInr(unitPriceInr);
  const unitOriginalLabel = selectedPackage
    ? unitOriginalInr
      ? formatInr(unitOriginalInr)
      : null
    : batch.originalPriceFormatted;
  const packageName = reservation ? reservation.packageName : selectedPackage?.name;
  const packagePickup = reservation
    ? reservation.packagePickupLocation
    : selectedPackage?.pickupLocation;
  const activeSeatCount = reservation ? reservation.seatCount : seatCount;
  // Reservation figures are authoritative; before that, the live quote; else a plain estimate.
  const breakdown: Breakdown = reservation
    ? reservationBreakdown(reservation)
    : quote
      ? {
          subtotalInr: quote.subtotalInr,
          groupDiscountPercent: quote.groupDiscountPercent,
          groupDiscountInr: quote.groupDiscountInr,
          promoCode: quote.promoCode,
          promoDiscountInr: quote.promoDiscountInr,
          referralCode: quote.referralCode ?? null,
          referralDiscountInr: quote.referralDiscountInr ?? 0,
          totalInr: quote.totalInr,
        }
      : {
          subtotalInr: unitPriceInr * activeSeatCount,
          groupDiscountPercent: null,
          groupDiscountInr: 0,
          promoCode: null,
          promoDiscountInr: 0,
          referralCode: null,
          referralDiscountInr: 0,
          totalInr: unitPriceInr * activeSeatCount + addonsInr,
        };
  const totalFormatted = reservation ? reservation.totalFormatted : formatInr(breakdown.totalInr);
  // Deposit split: the reservation's own figures once reserved, else the chosen option.
  const dueNowInr = reservation
    ? reservation.paymentOption === 'ADVANCE'
      ? (reservation.upfrontAmountInr ?? null)
      : null
    : advanceTotalInr;
  const balanceLaterInr = dueNowInr !== null ? Math.max(0, breakdown.totalInr - dueNowInr) : 0;
  const groupMinSeats = trip.groupDiscountMinSeats ?? null;
  const groupPercent = trip.groupDiscountPercent ?? null;
  const showGroupHint =
    !reservation && groupMinSeats !== null && groupPercent !== null && seatCount < groupMinSeats;
  // Display-only comparison; the payable total always comes from the active price.
  const savingsInr =
    (!reservation || reservation.packageId === selectedPackage?.id) &&
    unitOriginalInr && unitOriginalInr > unitPriceInr
      ? (unitOriginalInr - unitPriceInr) * activeSeatCount
      : 0;

  return (
    <aside
      aria-label="Booking summary"
      className="p-3.5 sm:p-gutter-lg rounded-2xl bg-surface-container-lowest border border-stone-200/70 shadow-card flex flex-col gap-gutter-lg md:sticky md:top-24"
    >
      <div className="flex items-center gap-gutter-md border-b border-outline-variant pb-gutter-md">
        <img
          src={trip.coverImageUrl}
          alt={trip.coverImageAlt}
          className="w-16 h-16 rounded-xl object-cover shrink-0 bg-surface-container"
        />
        <div className="flex flex-col gap-0.5">
          <h2 className="font-headline text-title-md text-on-surface">{trip.title}</h2>
          <p className="font-mono text-mono-sm text-secondary tabular-nums">
            {batch.batchCode} • {trip.durationLabel}
          </p>
          <p className="font-body text-body-sm text-on-surface-variant">
            {formatDateRange(batch.startDate, batch.endDate)}
          </p>
          {packageName && (
            <p data-testid="checkout-package" className="font-label text-label-md text-on-surface">
              {packageName}
              {packagePickup ? ` · Pickup: ${packagePickup}` : ''}
            </p>
          )}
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
            {savingsInr > 0 && unitOriginalLabel && (
              <>
                <s className="tabular-nums">
                  <span className="sr-only">Original price </span>
                  {unitOriginalLabel}
                </s>{' '}
              </>
            )}
            {unitPriceLabel})
          </span>
          <span className="font-mono text-on-surface tabular-nums">
            {formatInr(breakdown.subtotalInr)}
          </span>
        </div>

        {breakdown.groupDiscountInr > 0 && (
          <div
            data-testid="checkout-group-discount"
            className="flex items-center justify-between gap-gutter-sm"
          >
            <span className="text-on-surface-variant">
              Group discount{breakdown.groupDiscountPercent ? ` (${breakdown.groupDiscountPercent}%)` : ''}
            </span>
            <span className="font-mono text-success tabular-nums">
              −{formatInr(breakdown.groupDiscountInr)}
            </span>
          </div>
        )}

        {breakdown.promoDiscountInr > 0 && (
          <div
            data-testid="checkout-promo-discount"
            className="flex items-center justify-between gap-gutter-sm"
          >
            <span className="text-on-surface-variant">
              Promo <span className="font-mono">{breakdown.promoCode}</span>
            </span>
            <span className="font-mono text-success tabular-nums">
              −{formatInr(breakdown.promoDiscountInr)}
            </span>
          </div>
        )}

        {breakdown.referralDiscountInr > 0 && (
          <div
            data-testid="checkout-referral-discount"
            className="flex items-center justify-between gap-gutter-sm"
          >
            <span className="text-on-surface-variant">
              Squad referral <span className="font-mono">{breakdown.referralCode}</span>
            </span>
            <span className="font-mono text-success tabular-nums">
              −{formatInr(breakdown.referralDiscountInr)}
            </span>
          </div>
        )}

        {addonLines.length > 0 && (
          <ul data-testid="checkout-gear-addons" className="flex flex-col gap-gutter-xs">
            {addonLines.map((line) => (
              <li
                key={`${line.itemId}:${line.mode}`}
                className="flex items-center justify-between gap-gutter-sm"
              >
                <span className="text-on-surface-variant">{describeGearLine(line)}</span>
                <span className="font-mono text-on-surface tabular-nums">
                  {formatInr(line.lineTotalInr)}
                </span>
              </li>
            ))}
          </ul>
        )}

        {showGroupHint && (
          <p data-testid="checkout-group-hint" className="font-body text-body-sm text-secondary">
            Book {groupMinSeats} or more seats to save {groupPercent}% automatically.
          </p>
        )}

        {savingsInr > 0 && (
          <p
            data-testid="checkout-savings"
            className="font-mono text-mono-sm text-success tabular-nums"
          >
            You save {formatInr(savingsInr)} on this booking
          </p>
        )}

        <div className="border-t-2 border-dashed border-stone-300/80 pt-gutter-sm flex items-center justify-between gap-gutter-sm">
          <span className="font-headline text-title-md text-on-surface">Total Payable</span>
          <span
            data-testid="checkout-total-payable"
            className="font-mono text-title-lg text-primary tabular-nums"
          >
            {totalFormatted}
          </span>
        </div>

        {dueNowInr !== null && (
          <>
            <div
              data-testid="checkout-due-now"
              className="flex items-center justify-between gap-gutter-sm"
            >
              <span className="font-label text-label-lg text-on-surface">Advance Due Now</span>
              <span className="font-mono text-title-md text-primary tabular-nums">
                {formatInr(dueNowInr)}
              </span>
            </div>
            <div
              data-testid="checkout-balance-later"
              className="flex items-center justify-between gap-gutter-sm"
            >
              <span className="text-on-surface-variant">Balance Before Departure</span>
              <span className="font-mono text-on-surface tabular-nums">
                {formatInr(balanceLaterInr)}
              </span>
            </div>
          </>
        )}
      </div>

      <p className="font-body text-body-sm text-on-surface-variant">
        {reservation
          ? 'Your seats are temporarily held. Complete payment before the timer expires to confirm your booking.'
          : 'Seats are locked atomically for a limited hold window while you complete Razorpay payment.'}
      </p>
    </aside>
  );
}


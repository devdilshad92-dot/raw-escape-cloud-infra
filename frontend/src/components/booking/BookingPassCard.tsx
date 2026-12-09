import { useState } from 'react';
import type { BookingReservation } from '../../types/booking';
import { CheckIcon } from '../common/Icons';
import { QrCodeBadge } from './QrCodeBadge';
import { describeGearLine } from '../../utils/gear';

interface BookingPassCardProps {
  booking: BookingReservation;
  siteTitle?: string | null;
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

const STATUS_BADGE_CLASS: Record<string, string> = {
  CONFIRMED: 'bg-success/10 text-success ring-success/25',
  COMPLETED: 'bg-success/10 text-success ring-success/25',
  PAYMENT_PENDING: 'bg-accent-container text-accent-ink ring-accent/30',
  RESERVED: 'bg-accent-container text-accent-ink ring-accent/30',
  CANCELLED: 'bg-error-container text-on-error-container ring-error/25',
  EXPIRED: 'bg-error-container text-on-error-container ring-error/25',
  PAYMENT_FAILED: 'bg-error-container text-on-error-container ring-error/25',
};

/**
 * Digital adventure pass displaying confirmed expedition details and boarding QR pass.
 */
function describeDiscounts(booking: BookingReservation): string | null {
  const parts: string[] = [];
  const inr = (amount: number) => `₹${amount.toLocaleString('en-IN')}`;
  if (booking.groupDiscountInr) {
    const percent = booking.groupDiscountPercent ? ` (${booking.groupDiscountPercent}%)` : '';
    parts.push(`${inr(booking.groupDiscountInr)} group discount${percent}`);
  }
  if (booking.promoDiscountInr) {
    parts.push(`${inr(booking.promoDiscountInr)} off with ${booking.promoCode ?? 'promo code'}`);
  }
  return parts.length > 0 ? `Includes ${parts.join(' and ')}.` : null;
}

export function BookingPassCard({ booking, siteTitle }: BookingPassCardProps) {
  const [copied, setCopied] = useState(false);
  const discountSummary = describeDiscounts(booking);
  // Completed treks were confirmed first, so they show the same paid details.
  const isConfirmed = booking.status === 'CONFIRMED' || booking.status === 'COMPLETED';
  const isAdvance = booking.paymentOption === 'ADVANCE';
  const balanceDueInr = booking.balanceDueInr ?? 0;
  // A confirmed deposit booking has paid the upfront amount plus any recorded balance.
  const paidFormatted =
    isConfirmed && isAdvance && balanceDueInr > 0
      ? (booking.upfrontFormatted ?? booking.totalFormatted)
      : booking.totalFormatted;

  const qrPayload = JSON.stringify({
    ref: booking.publicReference,
    batch: booking.batch.batchCode,
    seats: booking.seatCount,
    status: booking.status,
  });

  const handleCopyReference = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(booking.publicReference);
      }
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const badgeClass =
    STATUS_BADGE_CLASS[booking.status] ?? 'bg-surface-container text-on-surface-variant ring-outline-variant';

  return (
    <article
      aria-label="Digital Adventure Pass"
      className="rounded-2xl overflow-hidden border border-stone-200/70 bg-surface-container-lowest shadow-card"
    >
      <div className="bg-pine-gradient text-on-primary p-3.5 sm:p-gutter-lg md:p-gutter-xl flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-xs">
          <span className="font-mono text-mono-sm text-secondary-container uppercase tracking-wider">
            {siteTitle ? `${siteTitle} • Digital Pass` : 'Digital Adventure Pass'}
          </span>
          <h1 className="font-display text-headline-md text-on-primary">
            {booking.batch.tripTitle}
          </h1>
          <p className="font-body text-body-md text-on-primary/90">
            {booking.batch.batchCode} • {booking.batch.locationSummary}
          </p>
          <p className="font-mono text-mono-sm text-on-primary/80 tabular-nums">
            {formatDateRange(booking.batch.startDate, booking.batch.endDate)}
          </p>
        </div>

        <div className="rounded-xl bg-white p-1.5 shadow-glass ring-1 ring-white/40">
          <QrCodeBadge
            value={qrPayload}
            label={`Boarding QR Code for ${booking.publicReference}`}
          />
        </div>
      </div>

      {/* Perforated tear line with ticket notches cut into both edges. */}
      <div aria-hidden="true" className="relative h-5 bg-surface-container-lowest">
        <span className="absolute -left-2.5 top-0 h-5 w-5 rounded-full bg-surface border border-stone-200/70" />
        <span className="absolute -right-2.5 top-0 h-5 w-5 rounded-full bg-surface border border-stone-200/70" />
        <span className="absolute left-4 right-4 top-1/2 border-t-2 border-dashed border-stone-300/80" />
      </div>

      <div className="px-gutter-lg md:px-gutter-xl pb-gutter-md border-b border-stone-200/70 flex flex-wrap items-center justify-between gap-gutter-sm">
        <div className="flex flex-col">
          <span className="font-label text-label-sm text-on-surface-variant">Booking ID</span>
          <span className="font-mono text-title-md text-primary tabular-nums">
            {booking.publicReference}
          </span>
        </div>

        <div className="flex items-center gap-gutter-sm">
          <span
            data-testid="pass-status"
            className={`inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded-full ring-1 ring-inset font-mono text-mono-sm tracking-wide ${badgeClass}`}
          >
            <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current" />
            {booking.status}
          </span>
          <button
            type="button"
            onClick={handleCopyReference}
            className="inline-flex items-center gap-gutter-xs px-gutter-md min-h-[36px] rounded-full bg-surface-container-low border border-outline-variant font-label text-label-sm text-on-surface hover:bg-surface-container transition-colors"
          >
            {copied && <CheckIcon className="w-3.5 h-3.5 text-success" />}
            <span>{copied ? 'Copied' : 'Copy ID'}</span>
          </button>
        </div>
      </div>

      <dl className="p-3.5 sm:p-gutter-lg md:p-gutter-xl grid grid-cols-1 sm:grid-cols-2 gap-4 sm:gap-gutter-lg">
        <div className="flex flex-col gap-gutter-xs">
          <dt className="font-label text-label-sm text-on-surface-variant">Lead Traveler</dt>
          <dd className="font-headline text-title-md text-on-surface">{booking.leadName}</dd>
        </div>
        <div className="flex flex-col gap-gutter-xs">
          <dt className="font-label text-label-sm text-on-surface-variant">Seats Reserved</dt>
          <dd className="font-mono text-title-md text-on-surface tabular-nums">
            {booking.seatCount} {booking.seatCount === 1 ? 'Trekker' : 'Trekkers'}
          </dd>
        </div>
        {booking.packageName && (
          <div className="flex flex-col gap-gutter-xs">
            <dt className="font-label text-label-sm text-on-surface-variant">Package</dt>
            <dd data-testid="pass-package" className="font-body text-body-md text-on-surface">
              {booking.packageName}
            </dd>
          </div>
        )}
        <div className="flex flex-col gap-gutter-xs">
          <dt className="font-label text-label-sm text-on-surface-variant">Pickup Point</dt>
          <dd data-testid="pass-pickup" className="font-body text-body-md text-on-surface">
            {/* The package's pickup wins over an older, independently chosen point. */}
            {booking.packagePickupLocation || booking.pickupPoint || 'Coordinated by trip captain'}
          </dd>
        </div>
        <div className="flex flex-col gap-gutter-xs">
          <dt className="font-label text-label-sm text-on-surface-variant">
            {isConfirmed ? 'Amount Paid' : 'Total Amount'}
          </dt>
          <dd
            className={
              isConfirmed
                ? 'font-mono text-title-md text-success tabular-nums'
                : 'font-mono text-title-md text-primary tabular-nums'
            }
          >
            {paidFormatted}
          </dd>
          {isAdvance && (
            <dd
              data-testid="booking-balance-due"
              className={
                balanceDueInr > 0
                  ? 'font-body text-body-sm text-on-surface font-semibold'
                  : 'font-body text-body-sm text-success'
              }
            >
              {balanceDueInr > 0
                ? `Balance due before departure: ₹${balanceDueInr.toLocaleString('en-IN')} (of ${booking.totalFormatted} total).`
                : `Balance paid. Total ${booking.totalFormatted} settled.`}
            </dd>
          )}
          {discountSummary && (
            <dd
              data-testid="booking-discount-summary"
              className="font-body text-body-sm text-on-surface-variant"
            >
              {discountSummary}
            </dd>
          )}
        </div>
        {booking.gearAddons && booking.gearAddons.length > 0 && (
          <div className="sm:col-span-2 flex flex-col gap-gutter-xs pt-gutter-sm border-t border-outline-variant">
            <dt className="font-label text-label-sm text-on-surface-variant">Gear Add-ons</dt>
            <dd data-testid="pass-gear">
              <ul className="flex flex-col gap-1 font-body text-body-md text-on-surface">
                {booking.gearAddons.map((line) => (
                  <li
                    key={`${line.itemId}:${line.mode}`}
                    className="flex items-center justify-between gap-gutter-sm"
                  >
                    <span>{describeGearLine(line)}</span>
                    <span className="font-mono tabular-nums">
                      ₹{line.lineTotalInr.toLocaleString('en-IN')}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-1 font-body text-body-sm text-on-surface-variant">
                Collect your gear from the trip captain at pickup.
              </p>
            </dd>
          </div>
        )}
        {booking.travelers.length > 0 && (
          <div className="sm:col-span-2 flex flex-col gap-gutter-xs pt-gutter-sm border-t border-outline-variant">
            <dt className="font-label text-label-sm text-on-surface-variant">
              Manifest Participants
            </dt>
            <dd className="font-body text-body-md text-on-surface">
              {booking.travelers.map((t) => t.fullName).join(', ')}
            </dd>
          </div>
        )}
      </dl>
    </article>
  );
}


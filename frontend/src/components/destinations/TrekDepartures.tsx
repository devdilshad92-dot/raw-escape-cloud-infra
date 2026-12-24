import { seatsLeftLabel } from '../../utils/batchSeats';
import { Check } from 'lucide-react';
import { useState } from 'react';
import type { BatchAvailability } from '../../types/landing';
import { departureMonths, formatDateRange, formatWeekdayRange } from '../../utils/tripDates';
import { PriceTag } from '../common/PriceTag';
import { VibeBadges } from '../common/VibeBadges';
import { TravellerStepper } from './TravellerStepper';
import { WaitlistForm } from './WaitlistForm';

/** At or below this many free seats the real count is highlighted. */
const LOW_SEATS = 5;

interface TrekDeparturesProps {
  batches: BatchAvailability[];
  selectedBatch: BatchAvailability | null;
  onSelect: (batchId: string) => void;
  /** Chosen package's price, which replaces every departure's own price. */
  packagePrice: { price: string; originalPrice: string | null } | null;
  notice: string | null;
  travellers: number;
  onTravellersChange: (travellers: number) => void;
  whatsappHref: string | null;
  /** Cost splitter button; null when the CMS turns it off. */
  splitterLabel: string | null;
  onOpenSplitter: () => void;
  /** When the seat counts were last read from the server. */
  checkedAt: number | null;
  /** The latest check did not work, so the counts may be old. */
  checkFailed: boolean;
  onCheckAgain: () => void;
}

const CHECK_TIME = new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' });

function seatText(batch: BatchAvailability): string {
  if (batch.bookingClosed) return 'Bookings closed';
  return batch.seatsLeft <= 0 ? 'Batch full' : seatsLeftLabel(batch.seatsLeft);
}

/** Departure cards with real seat counts, a month filter, the waitlist, and group enquiry. */
export function TrekDepartures({
  batches,
  selectedBatch,
  onSelect,
  packagePrice,
  notice,
  travellers,
  onTravellersChange,
  whatsappHref,
  splitterLabel,
  onOpenSplitter,
  checkedAt,
  checkFailed,
  onCheckAgain,
}: TrekDeparturesProps) {
  const [month, setMonth] = useState<string | null>(null);
  const months = departureMonths(batches.map((batch) => batch.startDate));
  // A refresh can remove the month being filtered; fall back to every date.
  const activeMonth = months.some((item) => item.key === month) ? month : null;
  const shown = activeMonth
    ? batches.filter((batch) => batch.startDate.startsWith(activeMonth))
    : batches;
  const selectedIsHidden =
    selectedBatch !== null && !shown.some((batch) => batch.id === selectedBatch.id);

  return (
    <section
      id="dates"
      aria-labelledby="batches-heading"
      className="scroll-mt-40 flex flex-col gap-gutter-md"
    >
      <div className="flex items-baseline justify-between gap-gutter-sm">
        <h2 id="batches-heading" className="font-headline text-headline-md text-on-surface">
          Upcoming Batches &amp; Seat Availability
        </h2>
        <span className="shrink-0 font-mono text-mono-sm text-on-surface-variant tabular-nums">
          {batches.length} {batches.length === 1 ? 'batch' : 'batches'}
        </span>
      </div>

      {batches.length > 0 && checkedAt !== null && (
        <div className="-mt-gutter-sm flex flex-wrap items-center gap-x-gutter-sm font-body text-body-sm">
          {checkFailed ? (
            <>
              <p role="status" className="text-warning tabular-nums">
                Could not check seats since {CHECK_TIME.format(checkedAt)}
              </p>
              <button
                type="button"
                onClick={onCheckAgain}
                className="min-h-[44px] font-label text-label-lg text-primary underline underline-offset-4"
              >
                Check again
              </button>
            </>
          ) : (
            <p className="text-on-surface-variant tabular-nums">
              Seats checked at {CHECK_TIME.format(checkedAt)}
            </p>
          )}
        </div>
      )}

      {notice && (
        <p
          role="status"
          className="rounded-md bg-warning-container px-gutter-md py-gutter-sm font-body text-body-md text-on-warning-container"
        >
          {notice}
        </p>
      )}

      {months.length > 1 && (
        <div
          role="group"
          aria-label="Filter departures by month"
          className="scrollbar-none -mx-page-margin flex gap-gutter-sm overflow-x-auto px-page-margin md:mx-0 md:flex-wrap md:px-0"
        >
          {[{ key: null, label: 'All dates' }, ...months].map((item) => (
            <button
              key={item.key ?? 'all'}
              type="button"
              aria-pressed={activeMonth === item.key}
              onClick={() => setMonth(item.key)}
              className={`min-h-[44px] shrink-0 rounded-full border px-gutter-md font-label text-label-lg transition-colors ${
                activeMonth === item.key
                  ? 'border-primary bg-primary text-on-primary'
                  : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:border-primary/50'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      )}

      {batches.length === 0 ? (
        <div className="p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low">
          <p className="font-body text-body-md text-on-surface-variant">
            No upcoming departure dates are currently open for online booking.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
          {shown.map((batch) => {
            const isSelected = selectedBatch?.id === batch.id;
            const fillPercent = Math.min(
              100,
              Math.max(0, Math.round((batch.seatsFilled / Math.max(batch.totalSeats, 1)) * 100)),
            );
            const isBookable = !batch.bookingClosed && batch.seatsLeft > 0;
            const weekdays = formatWeekdayRange(batch.startDate, batch.endDate);
            return (
              <button
                key={batch.id}
                type="button"
                aria-pressed={isSelected}
                onClick={() => onSelect(batch.id)}
                className={`text-left p-3.5 sm:p-gutter-lg rounded-2xl border bg-surface-container-lowest shadow-card flex flex-col gap-gutter-sm transition-colors ${
                  isSelected
                    ? 'border-primary ring-2 ring-primary'
                    : 'border-outline-variant hover:border-primary/50'
                }`}
              >
                <div className="flex items-start justify-between gap-gutter-sm">
                  <div className="flex min-w-0 flex-col">
                    <span className="font-mono text-mono-sm text-on-surface-variant">{batch.batchCode}</span>
                    <span className="font-headline text-title-md text-on-surface">
                      {formatDateRange(batch.startDate, batch.endDate)}
                    </span>
                    {weekdays && (
                      <span className="font-body text-body-sm text-on-surface-variant">{weekdays}</span>
                    )}
                  </div>
                  <PriceTag
                    price={packagePrice ? packagePrice.price : batch.priceFormatted}
                    originalPrice={
                      packagePrice ? packagePrice.originalPrice : batch.originalPriceFormatted
                    }
                  />
                </div>
                <VibeBadges inline badges={batch.vibeBadges} label={`${batch.batchCode} highlights`} />
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span
                    className={`font-label text-label-lg tabular-nums ${
                      isBookable && batch.seatsLeft > LOW_SEATS ? 'text-secondary' : 'text-warning'
                    }`}
                  >
                    {seatText(batch)}
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                    {batch.seatsFilled} / {batch.totalSeats} filled
                  </span>
                </div>
                <div
                  role="progressbar"
                  aria-valuenow={fillPercent}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-label={`${batch.batchCode} seat availability`}
                  className="w-full h-2 rounded-full bg-surface-container overflow-hidden"
                >
                  <div
                    style={{ transform: `scaleX(${fillPercent / 100})` }}
                    className="h-full w-full origin-left bg-secondary rounded-full"
                  />
                </div>
                {isSelected && (
                  <span className="inline-flex items-center gap-1 font-label text-label-lg text-primary">
                    <Check aria-hidden="true" className="h-4 w-4" />
                    Selected
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {selectedIsHidden && selectedBatch && (
        <p className="font-body text-body-md text-on-surface-variant">
          Your chosen date is {formatDateRange(selectedBatch.startDate, selectedBatch.endDate)}.
        </p>
      )}

      {whatsappHref && (
        <div
          aria-label="Ask about this trip on WhatsApp"
          role="group"
          className="p-gutter-md rounded-lg border border-outline-variant bg-surface flex flex-wrap items-center justify-between gap-gutter-md"
        >
          <TravellerStepper
            travellers={travellers}
            onChange={onTravellersChange}
            testId="enquiry-travellers"
          />
          <a
            href={whatsappHref}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-[44px] px-gutter-lg rounded-md bg-success text-on-success font-label text-label-lg inline-flex items-center justify-center"
          >
            Ask on WhatsApp
          </a>
        </div>
      )}

      {splitterLabel && batches.length > 0 && (
        <button
          type="button"
          onClick={onOpenSplitter}
          aria-haspopup="dialog"
          className="self-start min-h-[44px] px-gutter-lg rounded-md border border-primary text-primary font-label text-label-lg hover:bg-primary-container transition-colors"
        >
          {splitterLabel}
        </button>
      )}

      {selectedBatch && !selectedBatch.bookingClosed && selectedBatch.seatsLeft <= 0 && (
        <div id="batch-waitlist" className="scroll-mt-40">
          <WaitlistForm
            key={selectedBatch.id}
            batch={selectedBatch}
            batchLabel={selectedBatch.batchCode}
          />
        </div>
      )}
    </section>
  );
}

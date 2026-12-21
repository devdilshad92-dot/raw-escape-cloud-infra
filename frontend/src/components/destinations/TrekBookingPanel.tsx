import { seatsLeftLabel } from '../../utils/batchSeats';
import { Link } from 'react-router-dom';
import type { PriceQuote } from '../../types/booking';
import type { TripDetail } from '../../types/landing';
import type { TrekBookingSelection } from '../../hooks/useTrekBookingSelection';
import { formatShortRange } from '../../utils/tripDates';
import { formatInr } from '../../utils/tripPackages';
import { WhatsAppIcon } from '../common/Icons';
import { PriceTag } from '../common/PriceTag';
import { TravellerStepper } from './TravellerStepper';
import type { TrekAction } from './TrekActionBar';

export interface TrekBookingPanelProps {
  trip: TripDetail;
  selection: TrekBookingSelection;
  /** Per-person price for the current choice. */
  price: string;
  originalPrice?: string | null;
  action: TrekAction;
  /** Server quote for exactly this choice; the only source of totals. */
  quote: PriceQuote | null;
  isQuoteLoading: boolean;
  /** True when a quote was asked for, so a missing one can be explained. */
  wantsQuote: boolean;
  whatsappHref: string | null;
  splitterLabel: string | null;
  onOpenSplitter: () => void;
  hasCancellationPolicy: boolean;
  /** Called before an in-page link scrolls; the phone sheet closes itself here. */
  onNavigate?: () => void;
}

const SELECT =
  'min-h-[44px] w-full rounded-md border border-outline-variant bg-surface px-2 font-body text-body-md text-on-surface';
const MAIN_ACTION =
  'inline-flex min-h-[48px] w-full items-center justify-center rounded-md px-gutter-lg font-label text-label-lg transition-opacity hover:opacity-95';

function QuoteLine({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div
      className={`flex items-baseline justify-between gap-gutter-md ${
        strong ? 'font-label text-title-sm text-on-surface' : 'font-body text-body-md text-on-surface-variant'
      }`}
    >
      <dt>{label}</dt>
      <dd className="font-mono tabular-nums">{value}</dd>
    </div>
  );
}

/** Choices, server-priced total and booking action, shared by the desktop card and phone sheet. */
export function TrekBookingPanel({
  trip,
  selection,
  price,
  originalPrice,
  action,
  quote,
  isQuoteLoading,
  wantsQuote,
  whatsappHref,
  splitterLabel,
  onOpenSplitter,
  hasCancellationPolicy,
  onNavigate,
}: TrekBookingPanelProps) {
  const { selectedBatch, selectedPackage, travellers } = selection;
  const packages = trip.packages ?? [];
  const isClosed = action.kind === 'notify';

  return (
    <div className="flex flex-col gap-gutter-md">
      <p className="flex flex-wrap items-baseline gap-x-gutter-xs">
        <PriceTag
          price={price}
          originalPrice={originalPrice}
          className="inline-flex items-baseline gap-gutter-xs"
          priceClassName="font-mono text-headline-sm text-primary tabular-nums"
        />
        <span className="font-body text-body-sm text-on-surface-variant">per person</span>
      </p>

      {selection.notice && (
        <p
          role="status"
          className="rounded-md bg-warning-container px-gutter-sm py-gutter-sm font-body text-body-sm text-on-warning-container"
        >
          {selection.notice}
        </p>
      )}

      {!isClosed && (
        <>
          {packages.length > 1 && (
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-on-surface-variant">Package</span>
              <select
                value={selectedPackage?.id ?? ''}
                onChange={(event) => selection.selectPackage(event.target.value)}
                className={SELECT}
              >
                {packages.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} · {formatInr(item.priceInr)}
                  </option>
                ))}
              </select>
            </label>
          )}

          {trip.batches.length > 0 && (
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-md text-on-surface-variant">Departure</span>
              <select
                value={selectedBatch?.id ?? ''}
                onChange={(event) => selection.selectBatch(event.target.value)}
                className={SELECT}
              >
                {trip.batches.map((item) => (
                  <option key={item.id} value={item.id}>
                    {formatShortRange(item.startDate, item.endDate)}
                    {item.bookingClosed
                      ? ' (bookings closed)'
                      : item.seatsLeft <= 0
                        ? ' (full)'
                        : ` · ${seatsLeftLabel(item.seatsLeft)}`}
                  </option>
                ))}
              </select>
            </label>
          )}

          {selectedBatch && (
            <TravellerStepper
              travellers={travellers}
              onChange={selection.setTravellers}
              testId="booking-travellers"
            />
          )}
        </>
      )}

      {action.kind === 'options' && (
        <p role="alert" className="font-body text-body-md text-error">
          {action.message}
        </p>
      )}

      {wantsQuote && (
        <div data-testid="booking-total" aria-live="polite" className="border-t border-outline-variant pt-gutter-md">
          {quote ? (
            <dl className="flex flex-col gap-gutter-xs">
              <QuoteLine
                label={`${formatInr(quote.unitPriceInr)} × ${quote.seatCount}`}
                value={formatInr(quote.subtotalInr)}
              />
              {quote.groupDiscountInr > 0 && (
                <QuoteLine
                  label={`Group discount (${quote.groupDiscountPercent}%)`}
                  value={`− ${formatInr(quote.groupDiscountInr)}`}
                />
              )}
              {quote.addonsTotalInr ? (
                <QuoteLine label="Gear" value={formatInr(quote.addonsTotalInr)} />
              ) : null}
              <QuoteLine strong label="Total" value={formatInr(quote.totalInr)} />
              {quote.advanceTotalInr != null && quote.balanceAfterAdvanceInr != null && (
                <>
                  <QuoteLine label="Pay now from" value={formatInr(quote.advanceTotalInr)} />
                  <QuoteLine label="Balance later" value={formatInr(quote.balanceAfterAdvanceInr)} />
                </>
              )}
            </dl>
          ) : isQuoteLoading ? (
            <div
              aria-busy="true"
              aria-label="Loading the total"
              className="h-14 rounded-md bg-surface-container animate-pulse motion-reduce:animate-none"
            />
          ) : (
            <p className="font-body text-body-sm text-on-surface-variant">
              The total is confirmed at checkout.
            </p>
          )}
        </div>
      )}

      {action.kind === 'book' ? (
        <Link to={action.href} className={`${MAIN_ACTION} bg-primary text-on-primary`}>
          Book Now
        </Link>
      ) : action.kind === 'waitlist' ? (
        <a
          href="#batch-waitlist"
          onClick={onNavigate}
          className={`${MAIN_ACTION} border border-primary bg-surface text-primary`}
        >
          Join Waitlist
        </a>
      ) : action.kind === 'notify' ? (
        <a
          href="#season-notify"
          onClick={onNavigate}
          className={`${MAIN_ACTION} border border-primary bg-surface text-primary`}
        >
          Notify Me
        </a>
      ) : action.kind === 'browse' ? (
        <Link
          to="/destinations"
          className={`${MAIN_ACTION} border border-outline bg-surface text-on-surface`}
        >
          Browse Treks
        </Link>
      ) : null}

      {whatsappHref && (
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className={`${MAIN_ACTION} gap-gutter-xs border border-success bg-surface text-success`}
        >
          <WhatsAppIcon className="h-5 w-5 shrink-0" />
          Ask on WhatsApp
        </a>
      )}

      <div className="flex flex-col">
        {splitterLabel && !isClosed && trip.batches.length > 0 && (
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={onOpenSplitter}
            className="min-h-[44px] self-start font-label text-label-lg text-primary hover:underline"
          >
            {splitterLabel}
          </button>
        )}
        {hasCancellationPolicy && (
          <a
            href="#cancellation"
            onClick={onNavigate}
            className="inline-flex min-h-[44px] items-center self-start font-label text-label-lg text-primary hover:underline"
          >
            View cancellation policy
          </a>
        )}
        {action.kind === 'book' && (
          <p className="font-body text-body-sm text-on-surface-variant">
            Secure payment by Razorpay.
          </p>
        )}
      </div>
    </div>
  );
}

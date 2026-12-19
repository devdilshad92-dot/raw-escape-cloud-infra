import { canBookOnline } from '../../utils/batchSeats';
import { MD_UP, useMediaQuery } from '../../hooks/useMediaQuery';
import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { usePriceQuote } from '../../hooks/usePriceQuote';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { BatchAvailability, CostSplitter, TripDetail } from '../../types/landing';
import {
  MAX_SPLIT_TRAVELLERS,
  groupCheckoutPath,
  shareQuoteUrl,
  splitAmount,
} from '../../utils/costSplit';
import { gearSelections, type GearQuantities } from '../../utils/gear';
import { formatInr } from '../../utils/tripPackages';
import { GearAddonSelector } from '../checkout/GearAddonSelector';
import { CloseIcon } from '../common/Icons';

interface CostSplitterDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  config: CostSplitter;
  trip: TripDetail;
  batch: BatchAvailability | null;
  onBatchChange: (batchId: string) => void;
  packageId: string | null;
  onPackageChange: (packageId: string) => void;
  travellers: number;
  onTravellersChange: (travellers: number) => void;
  gear: GearQuantities;
  onGearChange: (next: GearQuantities) => void;
  /** Site origin for the share link, e.g. "https://rawescape.in". */
  origin: string;
}

const SELECT =
  'min-h-[44px] w-full rounded-md border border-outline-variant bg-surface px-2 font-body text-body-md text-on-surface';

function shortDate(iso: string): string {
  const [year, month, day] = iso.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day)).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    timeZone: 'UTC',
  });
}

/** "Split Cost with Friends": server-priced group quote, split per person, with a share link. */
export function CostSplitterDrawer({
  isOpen,
  onClose,
  config,
  trip,
  batch,
  onBatchChange,
  packageId,
  onPackageChange,
  travellers,
  onTravellersChange,
  gear,
  onGearChange,
  origin,
}: CostSplitterDrawerProps) {
  const isDesktop = useMediaQuery(MD_UP);
  const [copyStatus, setCopyStatus] = useState<'idle' | 'copied' | 'manual'>('idle');
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    if (isOpen) {
      setCopyStatus('idle');
      closeRef.current?.focus();
    }
  }, [isOpen]);

  const selections = gearSelections(trip.gearItems, gear);
  const { quote, isLoading } = usePriceQuote({
    batchId: batch?.id ?? null,
    seatCount: travellers,
    promoCode: null,
    packageId,
    gear: selections,
    enabled: isOpen && Boolean(batch),
  });

  const linkParams = { batchId: batch?.id ?? null, packageId, travellers, gear };
  const shareUrl = shareQuoteUrl(origin, trip.slug, linkParams);
  const split = quote ? splitAmount(quote.totalInr, travellers) : null;
  const depositSplit =
    quote?.advanceTotalInr != null ? splitAmount(quote.advanceTotalInr, travellers) : null;
  const seatsShort = batch ? batch.seatsLeft < travellers : false;

  const whatsappText = [
    config.shareIntro,
    `${trip.title}${batch ? ` (${shortDate(batch.startDate)})` : ''}`,
    split ? `– ${formatInr(split.each)} each for ${travellers}.` : `– ${travellers} of us.`,
    shareUrl,
  ].join(' ');

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(shareUrl);
      setCopyStatus('copied');
    } catch {
      setCopyStatus('manual');
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end md:items-stretch md:justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_ENTER_TRANSITION}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-on-surface/40"
          />
          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="cost-splitter-heading"
            initial={isDesktop ? { x: '100%' } : { y: '100%' }}
            animate={isDesktop ? { x: 0 } : { y: 0 }}
            exit={{
              ...(isDesktop ? { x: '100%' } : { y: '100%' }),
              transition: SURFACE_EXIT_TRANSITION,
            }}
            transition={SURFACE_ENTER_TRANSITION}
            // Bottom sheet on phones, right-hand drawer from md up.
            className="relative z-10 w-full max-h-[88dvh] rounded-t-3xl border-t md:max-w-md md:h-full md:max-h-none md:rounded-none md:border-t-0 md:border-l bg-surface border-outline-variant shadow-2xl flex flex-col pb-[env(safe-area-inset-bottom)] md:pb-0"
          >
            <div aria-hidden="true" className="md:hidden flex justify-center pt-3 pb-1 shrink-0">
              <span className="h-1.5 w-10 rounded-full bg-stone-300" />
            </div>
            <header className="px-gutter-lg py-gutter-lg border-b border-outline-variant flex items-start justify-between gap-gutter-md">
              <div className="flex flex-col gap-1">
                <h2 id="cost-splitter-heading" className="font-headline text-title-lg text-on-surface">
                  {config.heading}
                </h2>
                {config.intro && (
                  <p className="font-body text-body-md text-on-surface-variant">{config.intro}</p>
                )}
              </div>
              <button
                ref={closeRef}
                type="button"
                onClick={onClose}
                aria-label="Close cost splitter"
                className="w-10 h-10 shrink-0 rounded-full flex items-center justify-center text-on-surface-variant hover:bg-surface-container transition-colors"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto px-gutter-lg py-gutter-lg flex flex-col gap-gutter-lg">
              {trip.batches.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-lg text-on-surface">Departure</span>
                  <select
                    value={batch?.id ?? ''}
                    onChange={(e) => onBatchChange(e.target.value)}
                    className={SELECT}
                  >
                    {trip.batches.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.startDate === item.endDate
                          ? shortDate(item.startDate)
                          : `${shortDate(item.startDate)} – ${shortDate(item.endDate)}`}{' '}
                        · {item.batchCode}
                        {item.bookingClosed ? ' (bookings closed)' : item.seatsLeft <= 0 ? ' (full)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
              )}

              {trip.packages && trip.packages.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-lg text-on-surface">Package</span>
                  <select
                    value={packageId ?? ''}
                    onChange={(e) => onPackageChange(e.target.value)}
                    className={SELECT}
                  >
                    {trip.packages.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.name} · {formatInr(item.priceInr)} per seat
                      </option>
                    ))}
                  </select>
                </label>
              )}

              <div className="flex items-center justify-between gap-gutter-md">
                <span id="split-group-size" className="font-label text-label-lg text-on-surface">
                  Group size
                </span>
                <div role="group" aria-labelledby="split-group-size" className="flex items-center gap-gutter-sm">
                  <button
                    type="button"
                    aria-label="Fewer people"
                    disabled={travellers <= 1}
                    onClick={() => onTravellersChange(Math.max(1, travellers - 1))}
                    className="w-11 h-11 rounded-md border border-outline-variant bg-surface-container-low disabled:opacity-40"
                  >
                    −
                  </button>
                  <span
                    data-testid="split-travellers"
                    aria-live="polite"
                    className="w-8 text-center font-mono text-title-md tabular-nums"
                  >
                    {travellers}
                  </span>
                  <button
                    type="button"
                    aria-label="More people"
                    disabled={travellers >= MAX_SPLIT_TRAVELLERS}
                    onClick={() => onTravellersChange(Math.min(MAX_SPLIT_TRAVELLERS, travellers + 1))}
                    className="w-11 h-11 rounded-md border border-outline-variant bg-surface-container-low disabled:opacity-40"
                  >
                    +
                  </button>
                </div>
              </div>
              {batch?.bookingClosed && (
                <p role="alert" className="font-body text-body-md text-warning">
                  Online booking for this departure has closed. Ask us on WhatsApp.
                </p>
              )}
              {seatsShort && batch && !batch.bookingClosed && (
                <p role="alert" className="font-body text-body-md text-warning">
                  Only {batch.seatsLeft} {batch.seatsLeft === 1 ? 'seat is' : 'seats are'} left on
                  this departure.
                </p>
              )}

              {trip.gearItems && trip.gearItems.length > 0 && (
                <GearAddonSelector
                  items={trip.gearItems}
                  quantities={gear}
                  onChange={(key, quantity) => onGearChange({ ...gear, [key]: quantity })}
                  heading="Gear for the group (optional)"
                  note="Gear is added to the group total and split evenly."
                  headingId="split-gear-heading"
                />
              )}

              <section
                aria-labelledby="split-breakdown-heading"
                aria-busy={isLoading}
                data-testid="split-breakdown"
                className="flex flex-col gap-gutter-sm p-gutter-md rounded-lg bg-surface-container-low"
              >
                <h3 id="split-breakdown-heading" className="sr-only">
                  Price breakdown
                </h3>
                {!batch ? (
                  <p className="font-body text-body-md text-on-surface-variant">
                    No departures are open for booking yet.
                  </p>
                ) : isLoading ? (
                  <p className="font-body text-body-md text-on-surface-variant">Calculating…</p>
                ) : !quote || !split ? (
                  <p role="alert" className="font-body text-body-md text-error">
                    We couldn&rsquo;t price this group right now. Try again in a moment.
                  </p>
                ) : (
                  <>
                    <dl className="flex flex-col gap-1 font-body text-body-md">
                      <div className="flex justify-between gap-gutter-md">
                        <dt className="text-on-surface-variant">
                          {formatInr(quote.unitPriceInr)} × {travellers}
                          {quote.packageName ? ` · ${quote.packageName}` : ''}
                        </dt>
                        <dd className="font-mono tabular-nums">{formatInr(quote.subtotalInr)}</dd>
                      </div>
                      {quote.groupDiscountInr > 0 && (
                        <div className="flex justify-between gap-gutter-md">
                          <dt className="text-on-surface-variant">
                            Group discount ({quote.groupDiscountPercent}%)
                          </dt>
                          <dd className="font-mono tabular-nums text-success">
                            −{formatInr(quote.groupDiscountInr)}
                          </dd>
                        </div>
                      )}
                      {(quote.addonsTotalInr ?? 0) > 0 && (
                        <div className="flex justify-between gap-gutter-md">
                          <dt className="text-on-surface-variant">Gear</dt>
                          <dd className="font-mono tabular-nums">
                            {formatInr(quote.addonsTotalInr ?? 0)}
                          </dd>
                        </div>
                      )}
                      <div className="flex justify-between gap-gutter-md pt-1 border-t border-outline-variant">
                        <dt className="font-label text-label-lg text-on-surface">Group total</dt>
                        <dd className="font-mono tabular-nums text-on-surface">
                          {formatInr(quote.totalInr)}
                        </dd>
                      </div>
                    </dl>
                    <div
                      data-testid="split-per-person"
                      className="flex flex-col gap-1 p-gutter-md rounded-md bg-primary-container text-on-primary-container"
                    >
                      <span className="font-label text-label-lg">{config.perPersonLabel}</span>
                      <span className="font-headline text-headline-lg tabular-nums">
                        {formatInr(split.each)}
                      </span>
                      {split.extraCount > 0 && (
                        <span className="font-body text-body-md">
                          {split.extraCount} {split.extraCount === 1 ? 'person pays' : 'people pay'}{' '}
                          {formatInr(split.each + 1)} so the total adds up.
                        </span>
                      )}
                      {depositSplit && quote.advanceTotalInr != null && (
                        <span className="font-body text-body-md">
                          Or {formatInr(quote.advanceTotalInr)} deposit now (
                          {depositSplit.extraCount > 0
                            ? `${formatInr(depositSplit.each)}–${formatInr(depositSplit.each + 1)}`
                            : formatInr(depositSplit.each)}{' '}
                          each).
                        </span>
                      )}
                    </div>
                  </>
                )}
                {config.note && (
                  <p className="font-body text-label-sm text-on-surface-variant">{config.note}</p>
                )}
              </section>
            </div>

            <footer className="px-gutter-lg py-gutter-md border-t border-outline-variant flex flex-col gap-gutter-sm">
              {copyStatus === 'copied' && (
                <p role="status" className="font-body text-body-md text-success">
                  {config.copiedMessage}
                </p>
              )}
              {copyStatus === 'manual' && (
                <label className="flex flex-col gap-1">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Copy this link
                  </span>
                  <input
                    readOnly
                    value={shareUrl}
                    onFocus={(e) => e.currentTarget.select()}
                    className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm"
                  />
                </label>
              )}
              <div className="grid grid-cols-2 gap-gutter-sm">
                <button
                  type="button"
                  onClick={() => void copyLink()}
                  className="min-h-[44px] px-gutter-md rounded-md border border-outline text-on-surface font-label text-label-lg hover:bg-surface-container transition-colors"
                >
                  {config.copyLabel}
                </button>
                <a
                  href={`https://wa.me/?text=${encodeURIComponent(whatsappText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-gutter-md rounded-md bg-success text-on-success font-label text-label-lg inline-flex items-center justify-center text-center"
                >
                  {config.whatsappLabel}
                </a>
              </div>
              {batch && canBookOnline(batch) && !seatsShort && (
                <Link
                  to={groupCheckoutPath(batch.id, { packageId, travellers, gear })}
                  className="min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg inline-flex items-center justify-center hover:bg-secondary transition-colors"
                >
                  {config.bookLabel}
                </Link>
              )}
            </footer>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}

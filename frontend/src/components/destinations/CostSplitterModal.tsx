import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { fetchPriceQuote } from '../../services/bookingApi';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import type { PriceQuote } from '../../types/booking';
import type {
  BatchAvailability,
  CostSplitterConfig,
  GearItem,
  GearMode,
  TripDetail,
  TripPackage,
} from '../../types/landing';
import {
  encodeGearParam,
  estimateGearAddons,
  addonsTotal,
  gearKey,
  gearSelections,
  gearUnitPrice,
  MAX_GEAR_QUANTITY,
  type GearQuantities,
} from '../../utils/gear';
import { checkoutPath, formatInr } from '../../utils/tripPackages';

interface CostSplitterModalProps {
  isOpen: boolean;
  onClose: () => void;
  config: CostSplitterConfig;
  trip: TripDetail;
  batches: BatchAvailability[];
  selectedBatchId: string | null;
  onSelectBatch: (batchId: string) => void;
  selectedPackage: TripPackage | null;
  onSelectPackage: (packageId: string) => void;
  travellers: number;
  onChangeTravellers: (count: number) => void;
  gearQuantities: GearQuantities;
  onChangeGearQuantities: (next: GearQuantities) => void;
}

const MAX_TRAVELLERS = 20;

/**
 * Interactive "Split Cost with Friends" calculator that prices via server quote and builds a shareable link.
 */
export function CostSplitterModal({
  isOpen,
  onClose,
  config,
  trip,
  batches,
  selectedBatchId,
  onSelectBatch,
  selectedPackage,
  onSelectPackage,
  travellers,
  onChangeTravellers,
  gearQuantities,
  onChangeGearQuantities,
}: CostSplitterModalProps) {
  const [quote, setQuote] = useState<PriceQuote | null>(null);
  const [loadingQuote, setLoadingQuote] = useState<boolean>(false);
  const [copyFeedback, setCopyFeedback] = useState<string | null>(null);

  const activeBatch = useMemo(
    () => batches.find((b) => b.id === selectedBatchId) ?? batches.find((b) => b.seatsLeft > 0) ?? batches[0] ?? null,
    [batches, selectedBatchId],
  );

  const selections = useMemo(
    () => gearSelections(trip.gearItems, gearQuantities),
    [trip.gearItems, gearQuantities],
  );

  useEffect(() => {
    if (!isOpen || !activeBatch) {
      return;
    }

    const controller = new AbortController();
    setLoadingQuote(true);
    fetchPriceQuote(
      {
        batchId: activeBatch.id,
        seatCount: travellers,
        packageId: selectedPackage?.id ?? null,
        gear: selections,
      },
      controller.signal,
    )
      .then((data) => setQuote(data))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setQuote(null);
      })
      .finally(() => setLoadingQuote(false));

    return () => controller.abort();
  }, [isOpen, activeBatch, travellers, selectedPackage?.id, selections]);

  useEffect(() => {
    if (!copyFeedback) return undefined;
    const id = window.setTimeout(() => setCopyFeedback(null), 3000);
    return () => window.clearTimeout(id);
  }, [copyFeedback]);

  const fallbackUnitPrice = selectedPackage?.priceInr ?? activeBatch?.priceInr ?? trip.basePriceInr;
  const fallbackAddons = useMemo(
    () => addonsTotal(estimateGearAddons(trip.gearItems, selections)),
    [trip.gearItems, selections],
  );
  const totalInr = quote ? quote.totalInr : fallbackUnitPrice * travellers + fallbackAddons;
  const perPersonInr = Math.round(totalInr / Math.max(travellers, 1));
  const gearParam = useMemo(() => encodeGearParam(selections), [selections]);

  const shareUrl = useMemo(() => {
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    const qs = new URLSearchParams();
    if (activeBatch) qs.set('batch', activeBatch.id);
    if (selectedPackage) qs.set('package', selectedPackage.id);
    qs.set('travellers', String(travellers));
    if (gearParam) qs.set('gear', gearParam);
    qs.set('split', '1');
    return `${origin}/destinations/${trip.slug}?${qs.toString()}`;
  }, [activeBatch, selectedPackage, travellers, gearParam, trip.slug]);

  const whatsappHref = useMemo(() => {
    const message = `${config.shareIntro} ${trip.title} for ${travellers} — ${formatInr(perPersonInr)} per person (${formatInr(totalInr)} total). ${shareUrl}`;
    return `https://wa.me/?text=${encodeURIComponent(message)}`;
  }, [config.shareIntro, trip.title, travellers, perPersonInr, totalInr, shareUrl]);

  const updateGearQty = (item: GearItem, mode: GearMode, nextQty: number) => {
    const clamped = Math.max(0, Math.min(MAX_GEAR_QUANTITY, nextQty));
    onChangeGearQuantities({
      ...gearQuantities,
      [gearKey(item.id, mode)]: clamped,
    });
  };

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(shareUrl);
      }
      setCopyFeedback(config.copiedMessage);
    } catch {
      setCopyFeedback(config.copiedMessage);
    }
  };

  const bookHref = activeBatch
    ? checkoutPath(activeBatch.id, selectedPackage?.id, {
        seats: travellers,
        gearParam: gearParam || null,
      })
    : '/destinations';

  return (
    <AnimatePresence>
      {isOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-scrim/60 p-0 sm:p-gutter-md"
          role="dialog"
          aria-modal="true"
          aria-labelledby="cost-splitter-heading"
          data-testid="cost-splitter-modal"
        >
          <motion.div
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={SURFACE_ENTER_TRANSITION}
            className="w-full max-w-xl max-h-[90dvh] overflow-y-auto rounded-t-2xl sm:rounded-2xl bg-surface border border-outline-variant shadow-xl p-3.5 sm:p-gutter-lg flex flex-col gap-gutter-md"
          >
            <div className="flex items-start justify-between gap-gutter-md">
              <div className="flex flex-col gap-1">
                <h2
                  id="cost-splitter-heading"
                  className="font-headline text-headline-sm text-on-surface"
                >
                  {config.heading}
                </h2>
                {config.intro && (
                  <p className="font-body text-body-sm text-on-surface-variant">{config.intro}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Close cost splitter"
                onClick={onClose}
                className="min-h-[40px] min-w-[40px] rounded-md border border-outline-variant text-on-surface-variant hover:bg-surface-container font-label text-label-md"
              >
                ✕
              </button>
            </div>

            {batches.length > 0 && (
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="splitter-batch-select"
                  className="font-label text-label-md text-on-surface"
                >
                  Departure Batch
                </label>
                <select
                  id="splitter-batch-select"
                  value={activeBatch?.id ?? ''}
                  onChange={(e) => onSelectBatch(e.target.value)}
                  className="min-h-[44px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-body text-body-md"
                >
                  {batches.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.batchCode} ({b.startDate} – {b.endDate})
                    </option>
                  ))}
                </select>
              </div>
            )}

            {trip.packages && trip.packages.length > 0 && (
              <div className="flex flex-col gap-1">
                <label
                  htmlFor="splitter-package-select"
                  className="font-label text-label-md text-on-surface"
                >
                  Package Tier
                </label>
                <select
                  id="splitter-package-select"
                  value={selectedPackage?.id ?? ''}
                  onChange={(e) => onSelectPackage(e.target.value)}
                  className="min-h-[44px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-body text-body-md"
                >
                  {trip.packages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} ({formatInr(pkg.priceInr)}/person)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div className="flex items-center justify-between gap-gutter-md p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low">
              <span className="font-label text-label-lg text-on-surface">Group Size</span>
              <div className="flex items-center gap-gutter-sm">
                <button
                  type="button"
                  aria-label="Decrease group size"
                  disabled={travellers <= 1}
                  onClick={() => onChangeTravellers(Math.max(1, travellers - 1))}
                  className="w-10 h-10 rounded-md border border-outline bg-surface disabled:opacity-40 font-headline text-title-md"
                >
                  −
                </button>
                <span
                  data-testid="splitter-travellers-count"
                  className="w-10 text-center font-mono text-title-md tabular-nums"
                >
                  {travellers}
                </span>
                <button
                  type="button"
                  aria-label="Increase group size"
                  disabled={travellers >= MAX_TRAVELLERS}
                  onClick={() => onChangeTravellers(Math.min(MAX_TRAVELLERS, travellers + 1))}
                  className="w-10 h-10 rounded-md border border-outline bg-surface disabled:opacity-40 font-headline text-title-md"
                >
                  +
                </button>
              </div>
            </div>

            {trip.gearItems && trip.gearItems.length > 0 && (
              <div className="flex flex-col gap-gutter-sm">
                <p className="font-label text-label-md text-on-surface">Optional Shared Gear</p>
                <div className="flex flex-col gap-gutter-xs">
                  {trip.gearItems.map((item) => (
                    <div
                      key={item.id}
                      className="p-gutter-sm rounded-lg border border-outline-variant bg-surface flex flex-wrap items-center justify-between gap-gutter-sm"
                    >
                      <span className="font-body text-body-sm text-on-surface">{item.name}</span>
                      <div className="flex flex-wrap items-center gap-gutter-md">
                        {(['RENT', 'BUY'] as const).map((mode) => {
                          const price = gearUnitPrice(item, mode);
                          if (price === null) return null;
                          const qty = gearQuantities[gearKey(item.id, mode)] ?? 0;
                          return (
                            <label key={mode} className="inline-flex items-center gap-1.5 text-xs">
                              <span className="text-on-surface-variant">
                                {mode === 'RENT' ? 'Rent' : 'Buy'} ({formatInr(price)})
                              </span>
                              <input
                                type="number"
                                min={0}
                                max={MAX_GEAR_QUANTITY}
                                aria-label={`${mode === 'RENT' ? 'Rent' : 'Buy'} ${item.name} quantity`}
                                value={qty}
                                onChange={(e) =>
                                  updateGearQty(item, mode, Number.parseInt(e.target.value || '0', 10))
                                }
                                className="w-14 px-2 py-1 rounded border border-outline bg-surface text-right font-mono text-mono-sm"
                              />
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <div className="p-gutter-lg rounded-xl bg-primary-container/35 border border-primary/25 flex flex-col gap-gutter-sm">
              <div className="flex items-baseline justify-between gap-gutter-md">
                <span className="font-label text-label-lg text-on-surface">
                  {config.perPersonLabel}
                </span>
                <span
                  data-testid="splitter-per-person"
                  className="font-headline text-headline-md text-primary tabular-nums"
                >
                  {loadingQuote ? '...' : formatInr(perPersonInr)}
                </span>
              </div>

              <div className="flex items-center justify-between text-xs text-on-surface-variant font-mono">
                <span>
                  Group total ({travellers} {travellers === 1 ? 'person' : 'people'})
                </span>
                <span className="tabular-nums">{formatInr(totalInr)}</span>
              </div>

              {quote && quote.groupDiscountInr > 0 && (
                <div className="flex items-center justify-between text-xs text-success font-mono">
                  <span>Group discount ({quote.groupDiscountPercent}%)</span>
                  <span className="tabular-nums">−{formatInr(quote.groupDiscountInr)}</span>
                </div>
              )}

              {config.note && (
                <p className="font-body text-body-sm text-on-surface-variant pt-1 border-t border-outline-variant/50">
                  {config.note}
                </p>
              )}
            </div>

            {copyFeedback && (
              <p
                role="status"
                className="px-gutter-md py-gutter-sm rounded-md bg-primary-container text-on-primary-container font-body text-body-sm"
              >
                {copyFeedback}
              </p>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
              <button
                type="button"
                onClick={handleCopy}
                className="min-h-[44px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container"
              >
                {config.copyLabel}
              </button>
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container inline-flex items-center justify-center"
              >
                {config.whatsappLabel}
              </a>
              <Link
                to={bookHref}
                onClick={onClose}
                className="min-h-[44px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-primary/90 inline-flex items-center justify-center"
              >
                {config.bookLabel}
              </Link>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}


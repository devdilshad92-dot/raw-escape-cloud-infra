import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import type { TripBatchCardData } from '../../types/landing';
import { formatDay } from '../../utils/batchFilters';
import { canBookOnline, seatsLeftLabel } from '../../utils/batchSeats';
import { CloseIcon } from '../common/Icons';
import { PriceTag } from '../common/PriceTag';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';

interface QuickReserveModalProps {
  batch: TripBatchCardData | null;
  onClose: () => void;
}

/**
 * Quick departure selector & confirmation modal bridging a batch card CTA to
 * the `/book/:batchId` reservation flow without leaving the homepage grid.
 */
export function QuickReserveModal({ batch, onClose }: QuickReserveModalProps) {
  useEscapeKey(Boolean(batch), onClose);
  const [selectedBatchId, setSelectedBatchId] = useState<string>('');

  useEffect(() => {
    setSelectedBatchId(batch?.id ?? '');
  }, [batch?.id]);

  const datePills = batch?.datePills ?? [];
  const hasMultipleDates = datePills.length > 1;
  const activePill = datePills.find((pill) => pill.id === selectedBatchId) ?? null;
  const targetBatchId = activePill?.id ?? batch?.id ?? '';
  const activeSeatsLeft = activePill ? activePill.seatsLeft : (batch?.seatsLeft ?? 0);
  const activeClosed = activePill ? Boolean(activePill.bookingClosed) : Boolean(batch?.bookingClosed);
  const canContinue = Boolean(targetBatchId) && !activeClosed && activeSeatsLeft > 0;

  return (
    <AnimatePresence>
      {batch ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-page-margin">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_EXIT_TRANSITION}
            onClick={onClose}
            className="fixed inset-0 bg-primary/40"
            aria-hidden="true"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="booking-modal-title"
            initial={{ opacity: 0, y: 48 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 48 }}
            transition={SURFACE_ENTER_TRANSITION}
            // Bottom sheet on phones, centred card from sm up.
            className="relative z-10 w-full max-w-md max-h-[90dvh] overflow-y-auto bg-surface text-on-surface border border-outline-variant rounded-t-3xl sm:rounded-xl p-gutter-lg pt-2 sm:pt-gutter-lg pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:pb-gutter-lg flex flex-col gap-gutter-md shadow-xl"
          >
            <div aria-hidden="true" className="sm:hidden flex justify-center pt-1">
              <span className="h-1.5 w-10 rounded-full bg-stone-300" />
            </div>
            <header className="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
              <h2 id="booking-modal-title" className="font-headline text-title-lg text-on-surface">
                Reserve Batch Seat
              </h2>
              <button
                type="button"
                aria-label="Close reservation dialog"
                onClick={onClose}
                className="inline-flex items-center justify-center w-11 h-11 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </header>

            <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant flex items-center justify-between gap-gutter-sm">
              <div className="flex flex-col min-w-0">
                <span className="font-headline text-title-md text-on-surface truncate">{batch.title}</span>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {batch.batchCode} • {activeClosed ? 'Bookings closed' : activeSeatsLeft <= 0 ? 'Batch full' : seatsLeftLabel(activeSeatsLeft)}
                </span>
              </div>
              <PriceTag
                price={batch.priceFormatted}
                originalPrice={batch.originalPriceFormatted}
                className="inline-flex flex-col items-end shrink-0"
                priceClassName="font-mono text-title-md text-primary tabular-nums shrink-0"
              />
            </div>

            {hasMultipleDates && (
              <fieldset className="flex flex-col gap-gutter-xs">
                <legend className="font-label text-label-sm uppercase tracking-[0.12em] text-on-surface-variant mb-1">
                  Choose your departure
                </legend>
                <div className="flex flex-col gap-2">
                  {datePills.map((pill) => {
                    const bookable = canBookOnline(pill);
                    const isSelected = pill.id === targetBatchId;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        disabled={!bookable}
                        aria-pressed={isSelected}
                        onClick={() => setSelectedBatchId(pill.id)}
                        className={`w-full min-h-[48px] px-gutter-md py-2 rounded-xl border text-left flex items-center justify-between gap-gutter-sm transition-colors ${
                          isSelected
                            ? 'border-primary bg-primary-container/35 text-on-surface'
                            : 'border-outline-variant bg-surface-container-lowest text-on-surface hover:border-secondary'
                        } disabled:opacity-50 disabled:cursor-not-allowed`}
                      >
                        <span className="font-body text-body-md font-medium tabular-nums">
                          {formatDay(pill.startDate)}
                          {pill.endDate && pill.endDate !== pill.startDate
                            ? ` – ${formatDay(pill.endDate)}`
                            : ''}
                        </span>
                        <span
                          className={`font-mono text-mono-sm tabular-nums ${
                            !bookable
                              ? 'text-on-surface-variant'
                              : pill.seatsLeft <= 4
                                ? 'text-accent-ink font-medium'
                                : 'text-secondary'
                          }`}
                        >
                          {pill.bookingClosed
                            ? 'Closed'
                            : pill.seatsLeft <= 0
                              ? 'Full'
                              : seatsLeftLabel(pill.seatsLeft)}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </fieldset>
            )}

            <p className="font-body text-body-md text-on-surface-variant">
              Continue to seat reservation and trekker details to lock your spot for this batch.
            </p>

            {canContinue ? (
              <Link
                to={`/book/${targetBatchId}`}
                className="w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-primary text-on-primary rounded-md font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change"
              >
                Continue to Trekker Info
              </Link>
            ) : (
              <button
                type="button"
                disabled
                className="w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-surface-container text-on-surface-variant rounded-md font-label text-label-lg opacity-60 cursor-not-allowed"
              >
                {activeClosed ? 'Bookings closed' : 'Batch Full'}
              </button>
            )}
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

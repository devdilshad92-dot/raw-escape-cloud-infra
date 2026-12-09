import { AnimatePresence, motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import type { TripBatchCardData } from '../../types/landing';
import { CloseIcon } from '../common/Icons';
import { PriceTag } from '../common/PriceTag';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';

interface QuickReserveModalProps {
  batch: TripBatchCardData | null;
  onClose: () => void;
}

/**
 * Confirmation modal bridging a batch card CTA to the `/book/:batchId` reservation flow.
 */
export function QuickReserveModal({ batch, onClose }: QuickReserveModalProps) {
  useEscapeKey(Boolean(batch), onClose);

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
                className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change"
              >
                <CloseIcon className="w-5 h-5" />
              </button>
            </header>

            <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant flex items-center justify-between gap-gutter-sm">
              <div className="flex flex-col">
                <span className="font-headline text-title-md text-on-surface">{batch.title}</span>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {batch.batchCode} • {batch.seatsLeft} seats left
                </span>
              </div>
              <PriceTag
                price={batch.priceFormatted}
                originalPrice={batch.originalPriceFormatted}
                className="inline-flex flex-col items-end shrink-0"
                priceClassName="font-mono text-title-md text-primary tabular-nums shrink-0"
              />
            </div>

            <p className="font-body text-body-md text-on-surface-variant">
              Continue to seat reservation and trekker details to lock your spot for this batch.
            </p>

            <Link
              to={`/book/${batch.id}`}
              className="w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-primary text-on-primary rounded-md font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change"
            >
              Continue to Trekker Info
            </Link>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

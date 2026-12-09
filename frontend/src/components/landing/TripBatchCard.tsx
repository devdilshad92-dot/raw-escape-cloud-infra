import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import type { TripBatchCardData } from '../../types/landing';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import { PriceTag } from '../common/PriceTag';

interface TripBatchCardProps {
  batch: TripBatchCardData;
  onReserve: (batch: TripBatchCardData) => void;
}

/**
 * Expedition batch card displaying live seat availability and reserve action.
 */
export function TripBatchCard({ batch, onReserve }: TripBatchCardProps) {
  const safeTotal = Math.max(batch.totalSeats, 1);
  const fillPercent = Math.min(100, Math.max(0, Math.round((batch.seatsFilled / safeTotal) * 100)));
  const isSoldOut = batch.seatsLeft <= 0;

  return (
    <motion.article
      layout
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: -8 }}
      whileHover={{ y: -4 }}
      transition={SURFACE_ENTER_TRANSITION}
      className="group bg-surface-container-low border border-outline-variant rounded-lg overflow-hidden flex flex-col hover:shadow-lg hover:border-secondary/60 transition-[box-shadow,border-color] duration-surface-enter ease-surface-enter"
    >
      <div className="relative aspect-video w-full bg-surface-container overflow-hidden">
        <img
          src={batch.imageUrl}
          alt={batch.imageAlt}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
        />
        <span className="absolute top-3 left-3 px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-mono text-mono-sm tabular-nums">
          {batch.batchCode}
        </span>
      </div>

      <div className="p-3.5 sm:p-gutter-lg flex-1 flex flex-col justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-md">
          <header className="flex items-start justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h3 className="font-headline text-title-lg text-on-surface">
                <Link
                  to={`/destinations/${batch.tripSlug}`}
                  className="hover:text-secondary transition-colors duration-state-change ease-state-change"
                >
                  {batch.title}
                </Link>
              </h3>
              <p className="font-body text-body-md text-on-surface-variant">
                {batch.locationSummary} • {batch.durationLabel}
              </p>
            </div>
            <PriceTag
              price={batch.priceFormatted}
              originalPrice={batch.originalPriceFormatted}
              className="inline-flex flex-col items-end shrink-0"
              priceClassName="font-mono text-title-md text-primary tabular-nums shrink-0"
            />
          </header>

          <div className="flex flex-col gap-gutter-xs">
            <div className="flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-secondary tabular-nums">
                {isSoldOut ? 'Batch full' : `${batch.seatsLeft} seats left`}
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
              aria-label={`${batch.title} ${batch.batchCode} seat availability`}
              className="w-full h-2.5 rounded-full bg-surface-container overflow-hidden"
            >
              {/* Animate via scaleX so only transform runs on the compositor */}
              <motion.div
                initial={{ scaleX: 0 }}
                animate={{ scaleX: fillPercent / 100 }}
                transition={{ duration: 0.6, ease: [0.2, 0, 0, 1] }}
                className="h-full w-full origin-left bg-secondary rounded-full"
              />
            </div>
          </div>
        </div>

        <footer>
          <button
            type="button"
            disabled={isSoldOut}
            onClick={() => onReserve(batch)}
            className={
              isSoldOut
                ? 'w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-surface-container text-on-surface-variant rounded-md font-label text-label-lg opacity-60 cursor-not-allowed'
                : 'w-full inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-primary text-on-primary rounded-md font-label text-label-lg hover:bg-secondary active:scale-[0.99] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary transition-colors duration-state-change ease-state-change'
            }
          >
            {isSoldOut ? 'Batch Full' : 'Reserve Seat'}
          </button>
        </footer>
      </div>
    </motion.article>
  );
}

import { AnimatePresence } from 'framer-motion';
import type { TripBatchCardData } from '../../types/landing';
import { TripBatchCard } from './TripBatchCard';

interface UpcomingBatchesSectionProps {
  batches: TripBatchCardData[];
  isLoading: boolean;
  error: string | null;
  onRetry: () => void;
  onReserve: (batch: TripBatchCardData) => void;
}

/**
 * Upcoming trip batches grid with explicit loading, error, and empty states.
 */
export function UpcomingBatchesSection({
  batches,
  isLoading,
  error,
  onRetry,
  onReserve,
}: UpcomingBatchesSectionProps) {
  const countLabel = batches.length === 1 ? '1 active trek' : `${batches.length} active treks`;

  return (
    <section
      id="upcoming-batches"
      aria-labelledby="upcoming-treks-heading"
      className="flex flex-col gap-gutter-lg scroll-mt-28"
    >
      <div className="flex items-baseline justify-between gap-gutter-sm">
        <h2 id="upcoming-treks-heading" className="font-headline text-headline-md text-on-surface">
          Upcoming Batches
        </h2>
        <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
          {isLoading ? 'Loading...' : countLabel}
        </span>
      </div>

      {isLoading ? (
        <div
          aria-label="Loading upcoming batches"
          className="grid grid-cols-1 md:grid-cols-2 gap-gutter-xl"
        >
          {[0, 1].map((skeleton) => (
            <div
              key={skeleton}
              className="h-80 rounded-lg border border-outline-variant bg-surface-container-low animate-pulse"
            />
          ))}
        </div>
      ) : error ? (
        <div
          role="alert"
          className="rounded-lg border border-error/40 bg-error-container/40 p-gutter-lg flex flex-col sm:flex-row sm:items-center justify-between gap-gutter-md"
        >
          <div className="flex flex-col gap-gutter-xs">
            <h3 className="font-headline text-title-md text-on-error-container">
              Unable to load upcoming batches
            </h3>
            <p className="font-body text-body-md text-on-error-container">{error}</p>
          </div>
          <button
            type="button"
            onClick={onRetry}
            className="inline-flex items-center justify-center min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change shrink-0"
          >
            Try Again
          </button>
        </div>
      ) : batches.length === 0 ? (
        <div className="rounded-lg border border-outline-variant bg-surface-container-low p-gutter-lg sm:p-gutter-xl text-center">
          <p className="font-headline text-title-md text-on-surface">
            No batches match this filter right now.
          </p>
          <p className="mt-gutter-xs font-body text-body-md text-on-surface-variant">
            Check another category or explore all upcoming departures.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 items-stretch gap-gutter-xl">
          <AnimatePresence mode="popLayout">
            {batches.map((batch) => (
              <TripBatchCard key={batch.id} batch={batch} onReserve={onReserve} />
            ))}
          </AnimatePresence>
        </div>
      )}
    </section>
  );
}


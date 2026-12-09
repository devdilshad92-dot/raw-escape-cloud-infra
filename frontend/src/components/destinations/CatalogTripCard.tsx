import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import { PriceTag } from '../common/PriceTag';
import type { TripSummary } from '../../types/landing';

interface CatalogTripCardProps {
  trip: TripSummary;
}

function formatNextBatchDate(isoDate: string | null): string | null {
  if (!isoDate) {
    return null;
  }
  const parsed = new Date(`${isoDate}T00:00:00`);
  if (Number.isNaN(parsed.getTime())) {
    return isoDate;
  }
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
  });
}

/**
 * Destination catalog card rendered inside the Explore Destinations grid.
 */
export function CatalogTripCard({ trip }: CatalogTripCardProps) {
  const nextDateLabel = formatNextBatchDate(trip.nextBatchDate);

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
          src={trip.coverImageUrl}
          alt={trip.coverImageAlt}
          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500 ease-out"
        />
        <span className="absolute top-3 left-3 px-gutter-sm py-gutter-xs rounded bg-primary text-on-primary font-mono text-mono-sm">
          {trip.difficulty}
        </span>
        <span className="absolute top-3 right-3 px-gutter-sm py-gutter-xs rounded bg-surface/90 backdrop-blur-sm text-on-surface font-mono text-mono-sm tabular-nums">
          {trip.upcomingBatchesCount > 0
            ? `${trip.upcomingBatchesCount} open ${trip.upcomingBatchesCount === 1 ? 'batch' : 'batches'}`
            : 'Batches opening soon'}
        </span>
      </div>

      <div className="p-3.5 sm:p-gutter-lg flex-1 flex flex-col justify-between gap-gutter-md">
        <div className="flex flex-col gap-gutter-sm">
          <header className="flex items-start justify-between gap-gutter-sm">
            <div className="flex flex-col gap-gutter-xs">
              <h2 className="font-headline text-title-lg text-on-surface">
                <Link
                  to={`/destinations/${trip.slug}`}
                  className="hover:text-secondary transition-colors duration-state-change ease-state-change"
                >
                  {trip.title}
                </Link>
              </h2>
              <p className="font-body text-body-md text-on-surface-variant">
                {trip.locationSummary} • {trip.durationLabel}
              </p>
            </div>
            <PriceTag
              price={trip.priceFormatted}
              originalPrice={trip.originalPriceFormatted}
              className="inline-flex flex-col items-end shrink-0"
              priceClassName="font-mono text-title-md text-primary tabular-nums shrink-0"
            />
          </header>

          {trip.shortDescription && (
            <p className="font-body text-body-sm text-on-surface-variant line-clamp-2">
              {trip.shortDescription}
            </p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-gutter-xs pt-gutter-xs">
            <div className="flex flex-wrap gap-gutter-xs">
              {trip.categories.map((category) => (
                <span
                  key={category.id}
                  className="px-gutter-sm py-gutter-xs rounded-full bg-surface-container text-on-surface-variant font-label text-label-sm"
                >
                  {category.label}
                </span>
              ))}
            </div>
            {nextDateLabel && (
              <span className="font-mono text-mono-sm text-secondary tabular-nums">
                Next: {nextDateLabel}
              </span>
            )}
          </div>
        </div>

        <footer>
          <Link
            to={`/destinations/${trip.slug}`}
            className="w-full min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors duration-state-change ease-state-change flex items-center justify-center"
          >
            View Itinerary
          </Link>
        </footer>
      </div>
    </motion.article>
  );
}


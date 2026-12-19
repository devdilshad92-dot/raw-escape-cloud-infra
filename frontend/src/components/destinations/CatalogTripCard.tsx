import { motion } from 'framer-motion';
import { Clock, MapPin, Mountain } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  CINEMATIC_REVEAL_TRANSITION,
  REVEAL_FLOAT_PX,
  SURFACE_ENTER_TRANSITION,
} from '../../styles/motion';
import { useMotionPreset } from '../../hooks/useMotionPreset';
import { formatAltitude } from '../../utils/altitude';
import { CheckIcon } from '../common/Icons';
import { EditorialImage } from '../common/EditorialImage';
import { PriceTag } from '../common/PriceTag';
import { TripOfferBadges } from '../common/TripOfferBadges';
import { VibeBadges } from '../common/VibeBadges';
import { effectiveAdvanceInr } from '../../utils/tripOffer';
import type { TripSummary } from '../../types/landing';

interface CatalogTripCardProps {
  trip: TripSummary;
  /** Present when the CMS turns trek comparison on. */
  compare?: {
    label: string;
    selected: boolean;
    /** True when the comparison is full and this trip is not in it. */
    disabled: boolean;
    onToggle: () => void;
  };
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
export function CatalogTripCard({ trip, compare }: CatalogTripCardProps) {
  const nextDateLabel = formatNextBatchDate(trip.nextBatchDate);

  const preset = useMotionPreset();
  const meta = [
    {
      key: 'duration',
      icon: Clock,
      label: 'Duration',
      value: trip.durationLabel,
    },
    trip.maxAltitudeM
      ? {
          key: 'altitude',
          icon: Mountain,
          label: 'Max altitude',
          value: formatAltitude(trip.maxAltitudeM),
        }
      : null,
    {
      key: 'region',
      icon: MapPin,
      label: 'Region',
      value: trip.region || trip.locationSummary,
    },
  ].filter((item): item is NonNullable<typeof item> => Boolean(item && item.value));

  return (
    <motion.article
      layout={preset !== 'NONE'}
      initial={preset === 'NONE' ? false : { opacity: 0, y: REVEAL_FLOAT_PX[preset] }}
      animate={{ opacity: 1, y: 0 }}
      exit={preset === 'NONE' ? undefined : { opacity: 0, y: -8 }}
      transition={preset === 'CINEMATIC' ? CINEMATIC_REVEAL_TRANSITION : SURFACE_ENTER_TRANSITION}
      className="h-full min-w-0"
    >
      <div className="group motion-lift h-full min-w-0 flex flex-col rounded-2xl overflow-hidden bg-surface-container-lowest border border-champagne/25 hover:border-champagne/50 shadow-card hover:shadow-card-hover">
        <div className="relative aspect-[4/3] w-full bg-[#EAE5DA] overflow-hidden">
          <EditorialImage
            src={trip.coverImageUrl}
            alt={trip.coverImageAlt}
            className="w-full h-full"
            imgClassName="transition-transform duration-500 ease-luxe group-hover:scale-[1.045] motion-reduce:transition-none motion-reduce:group-hover:scale-100"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-scrim/45 via-transparent to-scrim/10" />
          <span className="absolute top-gutter-md left-gutter-md inline-flex items-center max-w-[calc(100%-8rem)] truncate rounded-full border border-white/25 bg-scrim/45 backdrop-blur-md px-gutter-sm py-0.5 font-label text-label-sm text-white">
            {trip.difficulty}
          </span>
          <div className="absolute top-gutter-md right-gutter-md rounded-2xl bg-surface-container-lowest/90 backdrop-blur-md px-gutter-md py-1 shadow-glass">
            <PriceTag
              price={trip.priceFormatted}
              originalPrice={trip.originalPriceFormatted}
              className="inline-flex flex-col items-end"
              priceClassName="font-mono text-title-md text-primary tabular-nums"
            />
          </div>
          {trip.availabilityStatus === 'SEASONALLY_CLOSED' ? (
            <span
              data-testid="season-closed-badge"
              className="absolute bottom-gutter-md left-gutter-md px-gutter-sm py-gutter-xs rounded-full bg-accent text-on-accent font-label text-label-sm shadow-glass"
            >
              {trip.reopensLabel || 'Seasonally closed'}
            </span>
          ) : (
          <span className="absolute bottom-gutter-md left-gutter-md px-gutter-sm py-gutter-xs rounded-full bg-scrim/60 backdrop-blur-md text-white font-mono text-mono-sm tabular-nums">
            {trip.upcomingBatchesCount > 0
              ? `${trip.upcomingBatchesCount} open ${trip.upcomingBatchesCount === 1 ? 'batch' : 'batches'}`
              : 'Batches opening soon'}
          </span>
          )}
        </div>

        <div className="p-6 flex-1 min-w-0 flex flex-col gap-gutter-lg">
          <div className="flex flex-col gap-gutter-sm min-w-0">
            <header className="flex flex-col gap-gutter-xs min-w-0">
              <p className="font-label text-label-sm uppercase tracking-[0.14em] text-accent-ink truncate">
                {trip.locationSummary}
              </p>
              <h2 className="font-display text-headline-sm text-on-surface tracking-tight line-clamp-2 break-words min-h-[2.6em]">
                <Link
                  to={`/destinations/${trip.slug}`}
                  className="hover:text-secondary transition-colors duration-state-change ease-state-change"
                >
                  {trip.title}
                </Link>
              </h2>
            </header>

            <dl className="flex flex-wrap gap-x-gutter-lg gap-y-gutter-xs">
              {meta.map(({ key, icon: Icon, label, value }) => (
                <div key={key} className="flex items-center gap-gutter-xs text-on-surface-variant">
                  <Icon className="h-4 w-4 shrink-0 text-secondary" aria-hidden="true" />
                  <dt className="sr-only">{label}</dt>
                  <dd className="font-body text-body-sm tabular-nums">{value}</dd>
                </div>
              ))}
            </dl>

            <VibeBadges badges={trip.vibeBadges} label={`${trip.title} highlights`} />

            <TripOfferBadges
              groupDiscountLabel={trip.groupDiscountLabel}
              advanceInr={effectiveAdvanceInr({ trip }, trip.basePriceInr)}
            />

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

          <footer className="mt-auto flex gap-gutter-sm">
            <Link
              to={`/destinations/${trip.slug}`}
              className="flex-1 min-h-[48px] px-gutter-lg rounded-full bg-pine-gradient text-on-primary font-label text-label-lg shadow-card hover:brightness-110 transition-[filter] duration-state-change ease-state-change flex items-center justify-center"
            >
              View Itinerary
            </Link>
            {compare && (
              <button
                type="button"
                aria-pressed={compare.selected}
                aria-label={`${compare.label} ${trip.title}`}
                disabled={compare.disabled}
                onClick={compare.onToggle}
                className={`min-h-[48px] shrink-0 inline-flex items-center gap-gutter-xs rounded-full border px-gutter-md font-label text-label-lg transition-colors duration-state-change ease-state-change disabled:cursor-not-allowed disabled:opacity-50 ${
                  compare.selected
                    ? 'border-primary bg-primary-container text-on-primary-container'
                    : 'border-outline-variant text-on-surface hover:bg-surface-container'
                }`}
              >
                {compare.selected && <CheckIcon className="h-4 w-4" aria-hidden="true" />}
                {compare.label}
              </button>
            )}
          </footer>
        </div>
      </div>
    </motion.article>
  );
}

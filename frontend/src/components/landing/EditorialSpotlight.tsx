import { motion, useReducedMotion } from 'framer-motion';
import { ArrowUpRight } from 'lucide-react';
import { useRef } from 'react';
import { Link } from 'react-router-dom';
import { useInView } from '../../hooks/useInView';
import { useMotionPreset } from '../../hooks/useMotionPreset';
import type { TripBatchCardData } from '../../types/landing';
import { formatAltitude } from '../../utils/altitude';
import { formatDay } from '../../utils/batchFilters';
import { EditorialImage } from '../common/EditorialImage';
import { PriceTag } from '../common/PriceTag';

interface EditorialSpotlightProps {
  batch: TripBatchCardData | null | undefined;
  eyebrow?: string;
}

/**
 * Full-width editorial spotlight featuring one real published upcoming batch
 * (55–60% photo / 40–45% copy on desktop; stacked photo -> copy on mobile).
 * All trip details, dates, and pricing come strictly from authoritative batch data.
 */
export function EditorialSpotlight({
  batch,
  eyebrow = 'The Raw Escape Edit',
}: EditorialSpotlightProps) {
  const ref = useRef<HTMLElement>(null);
  const preset = useMotionPreset();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const reduceMotion = prefersReducedMotion || preset === 'NONE';
  const inView = useInView(ref, { threshold: 0.15, enabled: !reduceMotion });

  if (!batch) return null;

  const specs = [
    batch.durationLabel,
    batch.difficulty,
    batch.maxAltitudeM ? formatAltitude(batch.maxAltitudeM) : null,
  ].filter((item): item is string => Boolean(item));

  const departureText =
    batch.startDate && batch.endDate && batch.endDate !== batch.startDate
      ? `${formatDay(batch.startDate)} – ${formatDay(batch.endDate)}`
      : batch.startDate
        ? formatDay(batch.startDate)
        : null;

  return (
    <section
      ref={ref}
      aria-labelledby="editorial-spotlight-heading"
      className="flex flex-col gap-gutter-lg"
    >
      <div className="flex flex-col gap-1.5">
        <p className="font-label text-[11px] font-semibold uppercase tracking-[0.22em] text-champagne-ink">
          {eyebrow}
        </p>
        <p className="font-body text-body-md text-on-surface-variant">
          A closer look at one of our next departures.
        </p>
      </div>

      <motion.div
        initial={reduceMotion ? false : { opacity: 0, y: 16 }}
        animate={inView ? { opacity: 1, y: 0 } : { opacity: 0, y: 16 }}
        transition={{ duration: reduceMotion ? 0 : 0.7, ease: [0.22, 1, 0.36, 1] }}
        className="grid grid-cols-1 md:grid-cols-12 rounded-3xl overflow-hidden bg-surface-container-lowest border border-champagne/25 shadow-card"
      >
        <div className="md:col-span-7 relative aspect-[4/3] md:aspect-auto md:min-h-[380px]">
          <EditorialImage
            src={batch.imageUrl}
            sizes="(min-width: 768px) 700px, 100vw"
            alt={batch.imageAlt}
            className="w-full h-full"
          />
          <span className="absolute bottom-4 left-4 inline-flex items-center rounded-full border border-white/25 bg-scrim/55 backdrop-blur-md px-gutter-md py-1 font-label text-label-sm uppercase tracking-[0.14em] text-white">
            01 / Featured escape
          </span>
        </div>

        <div className="md:col-span-5 p-6 sm:p-8 lg:p-10 flex flex-col justify-between gap-gutter-lg">
          <div className="flex flex-col gap-gutter-md">
            <p className="font-label text-label-sm uppercase tracking-[0.16em] text-accent-ink">
              {batch.locationSummary}
            </p>
            <h2
              id="editorial-spotlight-heading"
              className="font-display text-display-sm sm:text-display-md text-on-surface tracking-tight text-balance"
            >
              {batch.title}
            </h2>

            {specs.length > 0 && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-gutter-sm border-t border-champagne/25 font-label text-label-sm uppercase tracking-[0.1em] text-on-surface-variant tabular-nums">
                {specs.map((spec) => (
                  <span key={spec}>{spec}</span>
                ))}
              </div>
            )}

            {departureText && (
              <div className="flex flex-col gap-0.5">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Next departure
                </span>
                <span className="font-body text-body-lg font-medium text-on-surface tabular-nums">
                  {departureText}
                </span>
              </div>
            )}
          </div>

          <div className="flex flex-col gap-gutter-md pt-gutter-md border-t border-champagne/20">
            <div className="flex items-baseline justify-between gap-gutter-sm">
              <span className="font-label text-label-sm text-on-surface-variant">From</span>
              <PriceTag
                price={batch.priceFormatted}
                originalPrice={batch.originalPriceFormatted}
                className="inline-flex items-baseline gap-2"
                priceClassName="font-mono text-headline-sm text-primary tabular-nums"
              />
            </div>

            <Link
              to={`/destinations/${batch.tripSlug}`}
              className="group/spot inline-flex items-center justify-center gap-2 min-h-[48px] px-gutter-xl rounded-full bg-pine-gradient text-on-primary font-label text-label-lg shadow-card hover:brightness-110 transition-[filter,transform] duration-state-change"
            >
              <span>Explore this trek</span>
              <ArrowUpRight
                className="h-4 w-4 shrink-0 transition-transform duration-200 group-hover/spot:translate-x-0.5 group-hover/spot:-translate-y-0.5 motion-reduce:transform-none"
                aria-hidden="true"
              />
            </Link>
          </div>
        </div>
      </motion.div>
    </section>
  );
}

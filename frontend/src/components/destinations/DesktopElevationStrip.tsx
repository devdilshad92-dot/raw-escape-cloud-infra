import { AnimatePresence, motion } from 'framer-motion';
import { useMemo } from 'react';
import { JOURNEY_EASE, useJourneyReducedMotion } from '../../styles/journeyMotion';
import type { ItineraryDay } from '../../types/landing';
import { buildElevationProfile, formatFeet } from '../../utils/elevationProfile';

interface DesktopElevationStripProps {
  itinerary: ItineraryDay[];
  highlightedDay: number | null;
  /** True only when the full elevation chart has scrolled off-screen while reading the itinerary. */
  isVisible: boolean;
  onSelectDay: (day: number) => void;
}

/**
 * Compact sticky desktop elevation explorer shown inside the itinerary column when the full
 * elevation chart scrolls off-screen. Never overlaps the sticky right-hand booking card.
 */
export function DesktopElevationStrip({
  itinerary,
  highlightedDay,
  isVisible,
  onSelectDay,
}: DesktopElevationStripProps) {
  const prefersReducedMotion = useJourneyReducedMotion();
  const profile = useMemo(() => buildElevationProfile(itinerary), [itinerary]);

  if (!profile) return null;

  const { points } = profile;
  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const activePoint =
    points.find((p) => p.day === highlightedDay) ?? null;

  return (
    <AnimatePresence>
      {isVisible && (
        <motion.div
          data-testid="desktop-elevation-strip"
          aria-label="Compact elevation navigator"
          initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -8 }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: JOURNEY_EASE }}
          className="hidden lg:flex sticky top-[160px] z-20 mb-gutter-md items-center gap-gutter-md rounded-xl border border-outline-variant bg-surface/95 px-gutter-md py-2 backdrop-blur-md shadow-card"
        >
          <div className="min-w-0 shrink-0 max-w-[180px]">
            <span className="block font-label text-[11px] uppercase tracking-[0.12em] text-champagne-ink">
              {activePoint ? `Day ${activePoint.day}` : 'Elevation'}
            </span>
            <span className="block truncate font-mono text-mono-sm tabular-nums text-on-surface">
              {activePoint ? formatFeet(activePoint.altitudeFt) : `Peak ${formatFeet(profile.highestFt)}`}
            </span>
          </div>

          <div className="relative h-8 min-w-0 flex-1">
            <svg
              aria-hidden="true"
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              className="h-full w-full overflow-visible"
            >
              <path
                d={line}
                fill="none"
                strokeWidth={2}
                strokeLinejoin="round"
                strokeLinecap="round"
                vectorEffect="non-scaling-stroke"
                className="stroke-primary/70"
              />
            </svg>
            {points.map((point) => {
              const isActive = point.day === highlightedDay;
              return (
                <button
                  key={point.day}
                  type="button"
                  aria-label={`Jump to Day ${point.day}: ${point.title}, ${formatFeet(point.altitudeFt)}`}
                  aria-current={isActive ? 'true' : undefined}
                  onClick={() => onSelectDay(point.day)}
                  style={{ left: `${point.x}%`, top: `${point.y}%` }}
                  className="absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span
                    className={`block rounded-full border border-surface transition-transform motion-reduce:transition-none ${
                      isActive
                        ? 'h-3 w-3 bg-accent ring-2 ring-accent/30 scale-110'
                        : 'h-2 w-2 bg-primary/70 hover:scale-125'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

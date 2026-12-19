import { AnimatePresence, motion } from 'framer-motion';
import { useState, type KeyboardEvent } from 'react';
import { JOURNEY_EASE, useJourneyReducedMotion } from '../../styles/journeyMotion';
import type { PickupPoint } from '../../types/landing';
import type { travelNotesToShow } from '../../utils/travelInfo';
import { LocationPinIcon } from '../common/Icons';

interface TrekPickupPointsProps {
  pickupPoints: PickupPoint[];
  reportingTimeLabel?: string | null;
  travelNotes: ReturnType<typeof travelNotesToShow>;
}

/** Boarding points, reporting time and How to Reach transport tabs with smooth active indicator. */
export function TrekPickupPoints({ pickupPoints, reportingTimeLabel, travelNotes }: TrekPickupPointsProps) {
  const prefersReducedMotion = useJourneyReducedMotion();
  const [selectedMode, setSelectedMode] = useState<string | null>(
    () => travelNotes[0]?.key ?? null,
  );

  const hasPickups = pickupPoints.length > 0 || Boolean(reportingTimeLabel);
  if (!hasPickups && travelNotes.length === 0) return null;

  const activeNote =
    travelNotes.find((item) => item.key === selectedMode) ?? travelNotes[0] ?? null;

  const onTabKeyDown = (event: KeyboardEvent<HTMLButtonElement>, currentIndex: number) => {
    if (travelNotes.length < 2) return;
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault();
      const delta = event.key === 'ArrowRight' ? 1 : -1;
      const nextIndex = (currentIndex + delta + travelNotes.length) % travelNotes.length;
      const nextKey = travelNotes[nextIndex].key;
      setSelectedMode(nextKey);
      document.getElementById(`how-to-reach-tab-${nextKey}`)?.focus();
    }
  };

  return (
    <div id="pickup" className="scroll-mt-40 flex flex-col gap-gutter-xl md:gap-gutter-2xl">
      {hasPickups && (
        <section aria-labelledby="pickups-heading" className="flex flex-col gap-gutter-md">
          <h2 id="pickups-heading" className="font-headline text-headline-md text-on-surface">
            Boarding &amp; Pickup Points
          </h2>
          {reportingTimeLabel && (
            <p
              data-testid="reporting-time"
              className="px-gutter-md py-gutter-sm rounded-md border border-champagne bg-surface-container-lowest font-body text-body-md text-on-surface"
            >
              <span className="font-label text-label-lg">Reporting time: </span>
              {reportingTimeLabel}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            {pickupPoints.map((point) => (
              <div
                key={`${point.name}-${point.time}`}
                className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex items-start gap-gutter-sm"
              >
                <LocationPinIcon className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                <div className="flex min-w-0 flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    <h3 className="font-headline text-title-sm text-on-surface">{point.name}</h3>
                    <span className="px-2 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-primary">
                      {point.time}
                    </span>
                  </div>
                  {point.location && (
                    <p className="font-body text-body-sm text-on-surface-variant">{point.location}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {travelNotes.length > 0 && activeNote && (
        <section aria-labelledby="how-to-reach-heading" className="flex flex-col gap-gutter-md">
          <h2 id="how-to-reach-heading" className="font-headline text-headline-md text-on-surface">
            How to Reach
          </h2>

          {travelNotes.length === 1 ? (
            <div
              data-testid={`how-to-reach-${activeNote.key}`}
              className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs"
            >
              <h3 className="font-headline text-title-sm text-on-surface">{activeNote.label}</h3>
              <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                {activeNote.note}
              </p>
            </div>
          ) : (
            <div className="flex flex-col gap-gutter-sm">
              <div
                role="tablist"
                aria-label="Travel modes"
                className="flex flex-wrap gap-1.5 border-b border-outline-variant pb-1.5"
              >
                {travelNotes.map((item, idx) => {
                  const isActive = item.key === activeNote.key;
                  return (
                    <button
                      key={item.key}
                      id={`how-to-reach-tab-${item.key}`}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      aria-controls={`how-to-reach-panel-${item.key}`}
                      tabIndex={isActive ? 0 : -1}
                      onClick={() => setSelectedMode(item.key)}
                      onKeyDown={(event) => onTabKeyDown(event, idx)}
                      className={`relative min-h-[44px] rounded-full px-gutter-md py-1.5 font-label text-label-md transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary ${
                        isActive
                          ? 'text-on-primary'
                          : 'text-on-surface-variant hover:bg-surface-container hover:text-on-surface'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          layoutId="how-to-reach-active-tab"
                          aria-hidden="true"
                          transition={{
                            duration: prefersReducedMotion ? 0 : 0.24,
                            ease: JOURNEY_EASE,
                          }}
                          className="absolute inset-0 rounded-full bg-primary"
                        />
                      )}
                      <span className="relative z-10">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={activeNote.key}
                  id={`how-to-reach-panel-${activeNote.key}`}
                  role="tabpanel"
                  aria-labelledby={`how-to-reach-tab-${activeNote.key}`}
                  data-testid={`how-to-reach-${activeNote.key}`}
                  initial={prefersReducedMotion ? false : { opacity: 0, y: 4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -4 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 0.18, ease: JOURNEY_EASE }}
                  className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low"
                >
                  <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                    {activeNote.note}
                  </p>
                </motion.div>
              </AnimatePresence>
            </div>
          )}
        </section>
      )}
    </div>
  );
}

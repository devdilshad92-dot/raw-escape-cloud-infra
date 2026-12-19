import { AnimatePresence, motion, type MotionValue } from 'framer-motion';
import { ChevronDown, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { JOURNEY_EASE, useJourneyReducedMotion } from '../../styles/journeyMotion';
import type { ItineraryDay } from '../../types/landing';
import { formatFeet } from '../../utils/elevationProfile';

interface MobileDayIndicatorProps {
  itinerary: ItineraryDay[];
  activeDay: number | null;
  progress: MotionValue<number>;
  /** True only while the itinerary section is in view. */
  isVisible: boolean;
  onSelectDay: (day: number) => void;
}

/**
 * Compact sticky mobile day indicator shown only while reading the itinerary.
 * Positioned below the top navbar (above the bottom booking bar) to avoid overlaps.
 * Tapping opens an accessible day navigator sheet.
 */
export function MobileDayIndicator({
  itinerary,
  activeDay,
  progress,
  isVisible,
  onSelectDay,
}: MobileDayIndicatorProps) {
  const prefersReducedMotion = useJourneyReducedMotion();
  const [isOpen, setIsOpen] = useState(false);
  const closeRef = useRef<HTMLButtonElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);

  useEscapeKey(isOpen, () => setIsOpen(false));

  useEffect(() => {
    if (!isOpen) return undefined;
    const triggerEl = triggerRef.current;
    closeRef.current?.focus();
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
      triggerEl?.focus();
    };
  }, [isOpen]);

  // Close sheet automatically if user scrolls completely out of the itinerary.
  useEffect(() => {
    if (!isVisible && isOpen) setIsOpen(false);
  }, [isVisible, isOpen]);

  const currentDay = useMemo(
    () =>
      itinerary.find((d) => d.day === activeDay) ??
      (itinerary.length > 0 ? itinerary[0] : null),
    [activeDay, itinerary],
  );

  if (itinerary.length < 2 || !currentDay) return null;

  return (
    <>
      <AnimatePresence>
        {isVisible && (
          <motion.div
            data-testid="mobile-day-indicator"
            initial={prefersReducedMotion ? false : { opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0, y: -8 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.2, ease: JOURNEY_EASE }}
            className="lg:hidden fixed inset-x-0 top-[116px] z-30 border-b border-outline-variant bg-surface/95 backdrop-blur-md shadow-sm"
          >
            <button
              ref={triggerRef}
              type="button"
              onClick={() => setIsOpen(true)}
              aria-haspopup="dialog"
              aria-expanded={isOpen}
              className="flex w-full min-h-[44px] items-center justify-between gap-gutter-sm px-page-margin py-2 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-primary"
            >
              <div className="flex min-w-0 items-center gap-gutter-sm">
                <span className="inline-flex h-6 min-w-[24px] shrink-0 items-center justify-center rounded-full bg-primary px-1.5 font-mono text-[11px] font-semibold tabular-nums text-on-primary">
                  D{currentDay.day}
                </span>
                <span className="truncate font-label text-label-md text-on-surface">
                  {currentDay.title}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-gutter-xs">
                {typeof currentDay.altitudeFt === 'number' && (
                  <span className="font-mono text-[11px] tabular-nums text-on-surface-variant">
                    {formatFeet(currentDay.altitudeFt)}
                  </span>
                )}
                <ChevronDown className="h-4 w-4 text-on-surface-variant" aria-hidden="true" />
              </div>
            </button>
            <div aria-hidden="true" className="h-[2px] w-full bg-stone-200/80">
              <motion.div
                style={{ scaleX: progress, transformOrigin: 'left' }}
                className="h-full w-full bg-primary"
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {isOpen && (
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-label="Jump to itinerary day"
            data-testid="mobile-day-navigator"
            initial={prefersReducedMotion ? false : { opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : { opacity: 0 }}
            transition={{ duration: prefersReducedMotion ? 0 : 0.18 }}
            className="lg:hidden fixed inset-0 z-[55] flex flex-col justify-end bg-scrim/50 backdrop-blur-xs"
            onClick={() => setIsOpen(false)}
          >
            <motion.div
              initial={prefersReducedMotion ? false : { y: 28, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={prefersReducedMotion ? { opacity: 0, transition: { duration: 0 } } : { y: 28, opacity: 0 }}
              transition={{ duration: prefersReducedMotion ? 0 : 0.24, ease: JOURNEY_EASE }}
              onClick={(event) => event.stopPropagation()}
              className="max-h-[75dvh] overflow-y-auto rounded-t-2xl border-t border-outline-variant bg-surface px-page-margin pb-gutter-xl pt-gutter-md shadow-xl"
            >
              <div className="mb-gutter-sm flex items-center justify-between gap-gutter-sm">
                <h2 className="font-display text-title-lg text-on-surface">
                  Itinerary Days
                </h2>
                <button
                  ref={closeRef}
                  type="button"
                  onClick={() => setIsOpen(false)}
                  aria-label="Close day navigator"
                  className="inline-flex h-11 w-11 items-center justify-center rounded-full border border-outline-variant text-on-surface hover:bg-surface-container"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              <ul className="flex flex-col divide-y divide-outline-variant/60">
                {itinerary.map((day) => {
                  const isCurrent = day.day === currentDay.day;
                  return (
                    <li key={day.day}>
                      <button
                        type="button"
                        aria-current={isCurrent ? 'true' : undefined}
                        onClick={() => {
                          setIsOpen(false);
                          onSelectDay(day.day);
                        }}
                        className={`flex w-full min-h-[48px] items-center justify-between gap-gutter-sm py-gutter-sm px-2 rounded-lg text-left transition-colors ${
                          isCurrent
                            ? 'bg-primary-container/60 text-on-primary-container'
                            : 'hover:bg-surface-container-low text-on-surface'
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-gutter-sm">
                          <span
                            className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-full font-mono text-[11px] font-semibold tabular-nums ${
                              isCurrent
                                ? 'bg-primary text-on-primary'
                                : 'border border-outline-variant bg-surface-container-lowest text-on-surface-variant'
                            }`}
                          >
                            {day.day}
                          </span>
                          <span className="truncate font-label text-label-md">
                            {day.title}
                          </span>
                        </div>
                        {typeof day.altitudeFt === 'number' && (
                          <span className="shrink-0 font-mono text-[11px] tabular-nums text-on-surface-variant">
                            {formatFeet(day.altitudeFt)}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

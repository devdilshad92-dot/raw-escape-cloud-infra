import { AnimatePresence, motion, type MotionValue } from 'framer-motion';
import { BedDouble, Clock, Footprints, MapPin, Mountain, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { useTrailProgress } from '../../hooks/useTrailProgress';
import {
  ACCORDION_CONTENT_TRANSITION,
  ACCORDION_TRANSITION,
  JOURNEY_EASE,
  NODE_RING_DURATION_S,
  useJourneyReducedMotion,
} from '../../styles/journeyMotion';
import type { ItineraryDay, PublicDayPlace } from '../../types/landing';
import { formatElevationM } from '../../types/locations';
import { formatDurationHours, formatFeet, formatKm } from '../../utils/elevationProfile';
import { ExpandMoreIcon } from '../common/Icons';
import { MotionReveal } from '../motion/MotionReveal';
import { JourneySummaryStats } from './JourneySummaryStats';

interface TrekItineraryProps {
  itinerary: ItineraryDay[];
  /** Optional controlled expanded days (used when synchronized with the elevation chart). */
  expandedDays?: number[];
  onToggleDay?: (day: number) => void;
  onExpandAll?: () => void;
  onCollapseAll?: () => void;
  /** Optional externally highlighted day (e.g. chart hover/focus). */
  highlightedDay?: number | null;
  /** Called only when the scroll-spy active reading day changes. */
  onActiveDayChange?: (day: number | null) => void;
  /** Called when the user hovers or focuses a day card. */
  onHighlightDay?: (day: number | null, source: 'hover' | 'focus') => void;
  /** Optional shared MotionValue for external progress indicators (e.g. mobile sticky bar). */
  progressMotionValue?: MotionValue<number>;
  /** Lock ref pausing scroll-spy during explicit chart-to-day navigation. */
  isNavigationLockedRef?: RefObject<boolean>;
}

function formatPlaceLabel(place: PublicDayPlace): string {
  const name = place.name.trim();
  const elev = formatElevationM(place.elevationM);
  return elev ? `${name} (${elev})` : name;
}

/** Recorded details of one day; anything not recorded is left out. */
function dayDetails(day: ItineraryDay): { icon: LucideIcon; label: string; value: string }[] {
  const stay = day.stay?.trim();
  const startName = day.start?.name?.trim();
  const endName = day.end?.name?.trim();
  const route =
    startName && endName
      ? `${formatPlaceLabel(day.start!)} → ${formatPlaceLabel(day.end!)}`
      : startName
        ? formatPlaceLabel(day.start!)
        : endName
          ? formatPlaceLabel(day.end!)
          : null;
  const highestName = day.highestPoint?.name?.trim();
  return [
    ...(route ? [{ icon: MapPin, label: 'Route', value: route }] : []),
    ...(highestName
      ? [{ icon: Mountain, label: 'Highest landmark', value: formatPlaceLabel(day.highestPoint!) }]
      : []),
    // 0 ft is a real figure for a beach day, so check for a number rather than truthiness.
    ...(typeof day.altitudeFt === 'number'
      ? [{ icon: Mountain, label: 'Highest point', value: formatFeet(day.altitudeFt) }]
      : []),
    ...(day.distanceKm ? [{ icon: Footprints, label: 'On foot', value: formatKm(day.distanceKm) }] : []),
    ...(typeof day.durationHours === 'number'
      ? [{ icon: Clock, label: 'Duration', value: formatDurationHours(day.durationHours) }]
      : []),
    ...(stay ? [{ icon: BedDouble, label: 'Stay', value: stay }] : []),
    ...(day.meals?.length
      ? [{ icon: UtensilsCrossed, label: 'Meals', value: day.meals.join(', ') }]
      : []),
  ];
}

/**
 * Day-by-day timeline with scroll-linked deep forest-green trail progress,
 * active reading day treatment, one-time node ring, smooth accordion height transitions,
 * and bidirectional synchronization hooks for the elevation profile chart.
 */
export function TrekItinerary({
  itinerary,
  expandedDays: controlledExpandedDays,
  onToggleDay,
  onExpandAll,
  onCollapseAll,
  highlightedDay = null,
  onActiveDayChange,
  onHighlightDay,
  progressMotionValue,
  isNavigationLockedRef,
}: TrekItineraryProps) {
  const prefersReducedMotion = useJourneyReducedMotion();
  const [internalExpandedDays, setInternalExpandedDays] = useState<number[]>(() =>
    itinerary.length > 0 ? [itinerary[0].day] : [],
  );

  const expandedDays = controlledExpandedDays ?? internalExpandedDays;
  const allExpanded =
    itinerary.length > 0 && itinerary.every((item) => expandedDays.includes(item.day));

  const dayNumbers = useMemo(() => itinerary.map((item) => item.day), [itinerary]);
  const listRef = useRef<HTMLOListElement | null>(null);
  const nodeRefs = useRef<Map<number, HTMLElement>>(new Map());
  const itemRefs = useRef<Map<number, HTMLElement>>(new Map());

  const { progress, railTopPx, railHeightPx, activeDay, recalculate } = useTrailProgress({
    dayNumbers,
    listRef,
    nodeRefs,
    itemRefs,
    isNavigationLockedRef,
    onActiveDayChange,
    externalProgress: progressMotionValue,
    disabled: prefersReducedMotion,
  });

  // Recalculate rail geometry whenever expanded state changes.
  useEffect(() => {
    recalculate();
  }, [expandedDays, recalculate]);

  const setNodeRef = useCallback(
    (day: number) => (el: HTMLElement | null) => {
      if (el) nodeRefs.current.set(day, el);
      else nodeRefs.current.delete(day);
    },
    [],
  );

  const setItemRef = useCallback(
    (day: number) => (el: HTMLElement | null) => {
      if (el) itemRefs.current.set(day, el);
      else itemRefs.current.delete(day);
    },
    [],
  );

  const toggleDay = (day: number) => {
    if (onToggleDay) {
      onToggleDay(day);
      return;
    }
    setInternalExpandedDays((current) =>
      current.includes(day) ? current.filter((item) => item !== day) : [...current, day],
    );
  };

  const handleExpandCollapseAll = () => {
    if (allExpanded) {
      if (onCollapseAll) onCollapseAll();
      else setInternalExpandedDays([]);
    } else if (onExpandAll) {
      onExpandAll();
    } else {
      setInternalExpandedDays(itinerary.map((item) => item.day));
    }
  };

  const activeIndex = useMemo(
    () => (activeDay !== null ? dayNumbers.indexOf(activeDay) : -1),
    [activeDay, dayNumbers],
  );

  return (
    <section
      id="itinerary"
      aria-labelledby="itinerary-heading"
      className="scroll-mt-44 flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-gutter-md">
        <h2
          id="itinerary-heading"
          className="font-display text-headline-lg text-on-surface tracking-tight"
        >
          Day-by-Day Itinerary
        </h2>
        {itinerary.length > 1 && (
          <button
            type="button"
            onClick={handleExpandCollapseAll}
            className="min-h-[44px] font-label text-label-lg text-primary hover:underline"
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      {itinerary.length > 0 && <JourneySummaryStats itinerary={itinerary} />}

      {itinerary.length === 0 ? (
        <p className="font-body text-body-md text-on-surface-variant">
          Detailed itinerary schedule will be shared upon batch confirmation.
        </p>
      ) : (
        <ol ref={listRef} className="relative flex flex-col gap-gutter-md">
          {/* Continuous background rail + scroll-linked deep forest-green progress fill */}
          {itinerary.length > 1 && railHeightPx > 0 && (
            <>
              <span
                aria-hidden="true"
                data-testid="trail-rail-track"
                style={{ top: `${railTopPx}px`, height: `${railHeightPx}px` }}
                className="pointer-events-none absolute left-5 w-[2px] -translate-x-1/2 rounded-full bg-stone-300/80"
              />
              <motion.span
                aria-hidden="true"
                data-testid="trail-rail-progress"
                style={{
                  top: `${railTopPx}px`,
                  height: `${railHeightPx}px`,
                  scaleY: progress,
                  transformOrigin: 'top',
                }}
                className="pointer-events-none absolute left-5 w-[2px] -translate-x-1/2 rounded-full bg-primary"
              />
            </>
          )}

          {itinerary.map((item, index) => {
            const isExpanded = expandedDays.includes(item.day);
            const isActive = activeDay === item.day;
            const isPassed = activeIndex >= 0 && index < activeIndex;
            const isChartHighlighted = highlightedDay === item.day && !isActive;
            const panelId = `itinerary-day-panel-${item.day}`;
            const triggerId = `itinerary-day-trigger-${item.day}`;

            const details = dayDetails(item);
            const glance = [
              typeof item.altitudeFt === 'number' ? formatFeet(item.altitudeFt) : null,
              item.distanceKm ? formatKm(item.distanceKm) : null,
            ].filter(Boolean);

            const nodeState = isActive ? 'active' : isPassed ? 'passed' : 'upcoming';

            const nodeClass = isActive
              ? 'bg-pine-gradient text-on-primary border border-primary'
              : isPassed
                ? 'bg-primary-container text-primary border border-primary/60'
                : isExpanded
                  ? 'bg-surface-container-lowest text-primary border border-primary/60'
                  : 'bg-surface-container-lowest text-on-surface-variant border border-stone-300';

            const cardClass = isActive
              ? 'border-primary/45 bg-surface-container-low/50 shadow-card-hover'
              : isChartHighlighted
                ? 'border-champagne bg-surface-container-low/40 shadow-card'
                : 'border-stone-200/70 bg-surface-container-lowest shadow-card';

            return (
              <MotionReveal
                as="li"
                key={item.day}
                index={index}
                className="relative flex gap-gutter-sm md:gap-gutter-lg"
              >
                <div
                  id={`itinerary-day-${item.day}`}
                  ref={setItemRef(item.day)}
                  data-testid={`itinerary-day-${item.day}`}
                  data-day-state={nodeState}
                  className="scroll-mt-44 flex w-full gap-gutter-sm md:gap-gutter-lg"
                  onMouseEnter={() => onHighlightDay?.(item.day, 'hover')}
                  onMouseLeave={() => onHighlightDay?.(null, 'hover')}
                  onFocus={() => onHighlightDay?.(item.day, 'focus')}
                  onBlur={(event) => {
                    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                      onHighlightDay?.(null, 'focus');
                    }
                  }}
                >
                  <span
                    ref={setNodeRef(item.day)}
                    aria-hidden="true"
                    data-testid={`itinerary-node-${item.day}`}
                    data-node-state={nodeState}
                    className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-title-md tabular-nums ring-4 ring-surface transition-colors duration-200 motion-reduce:transition-none ${nodeClass}`}
                  >
                    {/* Subtle one-time active node ring (no continuous pulsing). */}
                    {isActive && !prefersReducedMotion && (
                      <motion.span
                        key={`ring-${item.day}`}
                        aria-hidden="true"
                        initial={{ scale: 0.9, opacity: 0.65 }}
                        animate={{ scale: 1.45, opacity: 0 }}
                        transition={{ duration: NODE_RING_DURATION_S, ease: JOURNEY_EASE }}
                        className="pointer-events-none absolute inset-0 rounded-full border-2 border-primary/60"
                      />
                    )}
                    {item.day}
                  </span>

                  <article
                    className={`flex-1 min-w-0 rounded-2xl border transition-[background-color,border-color,box-shadow] duration-200 motion-reduce:transition-none overflow-hidden ${cardClass}`}
                  >
                    <button
                      id={triggerId}
                      type="button"
                      aria-expanded={isExpanded}
                      aria-controls={panelId}
                      onClick={() => toggleDay(item.day)}
                      className="w-full min-h-[44px] px-gutter-md sm:px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left hover:bg-surface-container-low/70 transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-primary"
                    >
                      <div className="flex flex-col gap-0.5 min-w-0">
                        <span className="font-label text-label-sm uppercase tracking-[0.14em] text-accent-ink">
                          Day {item.day}
                        </span>
                        <h3 className="font-display text-title-lg text-on-surface tracking-tight break-words">
                          {item.title}
                        </h3>
                        {glance.length > 0 && (
                          <span
                            data-testid={`itinerary-glance-${item.day}`}
                            className="font-body text-body-sm text-on-surface-variant tabular-nums"
                          >
                            {glance.join(' · ')}
                          </span>
                        )}
                      </div>
                      <ExpandMoreIcon
                        className={`w-5 h-5 text-on-surface-variant shrink-0 transition-transform duration-200 motion-reduce:transition-none ${
                          isExpanded ? 'rotate-180' : 'rotate-0'
                        }`}
                      />
                    </button>

                    <AnimatePresence initial={false}>
                      {isExpanded && (
                        <motion.div
                          id={panelId}
                          role="region"
                          aria-labelledby={triggerId}
                          initial={prefersReducedMotion ? false : { height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={
                            prefersReducedMotion
                              ? { opacity: 0, transition: { duration: 0 } }
                              : { height: 0, opacity: 0 }
                          }
                          transition={
                            prefersReducedMotion ? { duration: 0 } : ACCORDION_TRANSITION
                          }
                          onAnimationComplete={recalculate}
                          className="overflow-hidden"
                        >
                          <motion.div
                            initial={prefersReducedMotion ? false : { opacity: 0, y: -4 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0 }}
                            transition={
                              prefersReducedMotion ? { duration: 0 } : ACCORDION_CONTENT_TRANSITION
                            }
                            className="flex flex-col gap-gutter-md px-gutter-md sm:px-gutter-lg pb-gutter-lg pt-gutter-md border-t border-stone-200/70"
                          >
                            <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line break-words">
                              {item.description}
                            </p>
                            {details.length > 0 && (
                              <dl
                                data-testid={`itinerary-details-${item.day}`}
                                className="grid grid-cols-1 gap-x-gutter-lg gap-y-gutter-sm sm:grid-cols-2"
                              >
                                {details.map(({ icon: Icon, label, value }) => (
                                  <div key={label} className="flex min-w-0 items-start gap-gutter-sm">
                                    <Icon
                                      aria-hidden="true"
                                      className="mt-0.5 h-5 w-5 shrink-0 text-primary"
                                    />
                                    <div className="min-w-0">
                                      <dt className="font-label text-label-sm text-on-surface-variant">
                                        {label}
                                      </dt>
                                      <dd className="break-words font-body text-body-md text-on-surface tabular-nums">
                                        {value}
                                      </dd>
                                    </div>
                                  </div>
                                ))}
                              </dl>
                            )}
                            {item.terrain?.length || item.transport?.length ? (
                              <div className="flex flex-wrap gap-1.5">
                                {item.terrain?.map((tag) => (
                                  <span
                                    key={`terrain-${tag}`}
                                    className="inline-flex items-center rounded-full bg-surface-container px-2.5 py-0.5 font-label text-label-sm text-on-surface-variant"
                                  >
                                    {tag}
                                  </span>
                                ))}
                                {item.transport?.map((tag) => (
                                  <span
                                    key={`transport-${tag}`}
                                    className="inline-flex items-center rounded-full border border-outline-variant bg-surface px-2.5 py-0.5 font-label text-label-sm text-on-surface-variant"
                                  >
                                    {tag}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                            {item.notes?.trim() && (
                              <p className="font-body text-body-sm text-on-surface-variant whitespace-pre-line break-words">
                                {item.notes.trim()}
                              </p>
                            )}
                          </motion.div>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </article>
                </div>
              </MotionReveal>
            );
          })}
        </ol>
      )}
    </section>
  );
}

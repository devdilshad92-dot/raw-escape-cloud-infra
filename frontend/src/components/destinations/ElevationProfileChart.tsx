import { motion } from 'framer-motion';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  CHART_ACTIVE_MARKER_DURATION_S,
  CHART_DRAW_DURATION_S,
  CHART_MARKER_DURATION_S,
  chartMarkerDelay,
  JOURNEY_EASE,
  useJourneyReducedMotion,
} from '../../styles/journeyMotion';
import type { ItineraryDay } from '../../types/landing';
import { buildElevationProfile, formatFeet, formatKm } from '../../utils/elevationProfile';

interface ElevationProfileChartProps {
  itinerary: ItineraryDay[];
  id?: string;
  /** Externally highlighted day (e.g. from itinerary scroll-spy, hover, or focus). */
  highlightedDay?: number | null;
  /** Called when a user hovers or focuses a chart point so the itinerary can subtly reflect it. */
  onHighlightDay?: (day: number | null, source: 'hover' | 'focus') => void;
  /** Called when a user clicks or keyboard-activates a chart point to expand and jump to that day. */
  onSelectDay?: (day: number) => void;
}

/** Build coordinate keyframes along the actual polyline between two point indices. */
function buildSegmentKeyframes(
  points: { x: number; y: number }[],
  fromIndex: number | null,
  toIndex: number,
): { left: string[]; top: string[] } {
  const target = points[toIndex];
  if (fromIndex === null || fromIndex === toIndex || !points[fromIndex]) {
    return { left: [`${target.x}%`], top: [`${target.y}%`] };
  }
  const step = fromIndex < toIndex ? 1 : -1;
  const left: string[] = [];
  const top: string[] = [];
  for (let i = fromIndex; step > 0 ? i <= toIndex : i >= toIndex; i += step) {
    left.push(`${points[i].x}%`);
    top.push(`${points[i].y}%`);
  }
  return { left, top };
}

/**
 * Elevation & Distance Profile: one altitude line across the itinerary days. Distance has a
 * different unit, so it is shown as per-day labels and a total rather than a second axis.
 * The line is an SVG stretched to the plot; labels and points are HTML so text stays crisp
 * at any width. Each point is focusable, shows a tooltip, and synchronizes bidirectionally
 * with the day-by-day itinerary.
 */
export function ElevationProfileChart({
  itinerary,
  id,
  highlightedDay = null,
  onHighlightDay,
  onSelectDay,
}: ElevationProfileChartProps) {
  const profile = useMemo(() => buildElevationProfile(itinerary), [itinerary]);
  const singleDayFallback = useMemo(() => {
    const withAltitude = itinerary.filter((d) => typeof d.altitudeFt === 'number');
    if (withAltitude.length !== 1) return null;
    const distances = itinerary
      .map((d) => d.distanceKm)
      .filter((km): km is number => typeof km === 'number');
    const totalDistanceKm =
      distances.length > 0
        ? Math.round(distances.reduce((sum, km) => sum + km, 0) * 10) / 10
        : null;
    return {
      highestFt: withAltitude[0].altitudeFt as number,
      totalDistanceKm,
    };
  }, [itinerary]);

  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState<number | null>(null);
  const prefersReducedMotion = useJourneyReducedMotion();

  const sectionRef = useRef<HTMLElement | null>(null);
  const clipId = useId();
  const [hasEntered, setHasEntered] = useState<boolean>(() => {
    if (typeof window === 'undefined' || typeof IntersectionObserver === 'undefined') {
      return true;
    }
    return false;
  });

  useEffect(() => {
    if (prefersReducedMotion) {
      setHasEntered(true);
      return undefined;
    }
    if (hasEntered || typeof IntersectionObserver === 'undefined') return undefined;
    const el = sectionRef.current;
    if (!el) return undefined;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setHasEntered(true);
          observer.disconnect();
        }
      },
      { threshold: 0.2 },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [hasEntered, prefersReducedMotion]);

  // Track previous active index so the traveling marker glides along actual chart geometry.
  const prevActiveIndexRef = useRef<number | null>(null);

  const syncedIndex = useMemo(() => {
    if (!profile || highlightedDay === null) return null;
    const idx = profile.points.findIndex((p) => p.day === highlightedDay);
    return idx >= 0 ? idx : null;
  }, [highlightedDay, profile]);

  // Local keyboard focus/hover takes priority for tooltip; scroll-spy highlights the dot/line.
  const tooltipIndex = focusedIndex ?? hoveredIndex;
  const activeIndex = tooltipIndex ?? syncedIndex;

  useEffect(() => {
    if (activeIndex !== null) {
      prevActiveIndexRef.current = activeIndex;
    }
  }, [activeIndex]);

  if (!profile) {
    if (!singleDayFallback) return null;
    return (
      <section
        id={id}
        aria-labelledby="elevation-heading"
        className="scroll-mt-40 flex flex-col gap-gutter-md"
      >
        <div className="flex flex-col gap-1">
          <h2 id="elevation-heading" className="font-headline text-headline-md text-on-surface">
            Elevation &amp; Distance Profile
          </h2>
        </div>
        <div className="rounded-lg border border-outline-variant bg-surface p-3.5 sm:p-gutter-lg">
          <p
            data-testid="elevation-summary"
            className="font-body text-body-md text-on-surface-variant"
          >
            Highest point {formatFeet(singleDayFallback.highestFt)}
            {singleDayFallback.totalDistanceKm !== null &&
              ` · ${formatKm(singleDayFallback.totalDistanceKm)} on foot`}
          </p>
        </div>
      </section>
    );
  }

  const { points, ticks, baselineY, highestFt, totalDistanceKm, tableDays } = profile;

  const line = points.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x},${p.y}`).join(' ');
  const area = `${line} L${points[points.length - 1].x},${baselineY} L${points[0].x},${baselineY} Z`;
  const active = activeIndex !== null ? points[activeIndex] : null;
  const tooltipPoint = tooltipIndex !== null ? points[tooltipIndex] : null;

  const shouldAnimateEntrance = hasEntered && !prefersReducedMotion;
  const showCompletedImmediately = prefersReducedMotion;

  const markerKeyframes =
    activeIndex !== null
      ? buildSegmentKeyframes(points, prevActiveIndexRef.current, activeIndex)
      : null;

  return (
    <section
      ref={sectionRef}
      id={id}
      aria-labelledby="elevation-heading"
      data-entered={hasEntered || showCompletedImmediately ? 'true' : 'false'}
      className="scroll-mt-40 flex flex-col gap-gutter-md"
    >
      <div className="flex flex-col gap-1">
        <h2 id="elevation-heading" className="font-headline text-headline-md text-on-surface">
          Elevation &amp; Distance Profile
        </h2>
        <p
          data-testid="elevation-summary"
          className="font-body text-body-md text-on-surface-variant"
        >
          Highest point {formatFeet(highestFt)}
          {totalDistanceKm !== null && ` · ${formatKm(totalDistanceKm)} on foot`}
        </p>
      </div>

      <div className="rounded-lg border border-outline-variant bg-surface p-3.5 sm:p-gutter-lg">
        <div className="flex gap-gutter-sm">
          {/* Altitude axis */}
          <div aria-hidden="true" className="relative h-48 w-12 shrink-0 sm:h-56">
            {ticks.map((tick) => (
              <span
                key={tick.value}
                style={{ top: `${tick.y}%` }}
                className="absolute right-0 -translate-y-1/2 font-mono text-[11px] tabular-nums text-on-surface-variant"
              >
                {tick.value >= 1000 ? `${tick.value / 1000}k` : tick.value}
              </span>
            ))}
          </div>

          <div className="relative min-w-0 flex-1">
            <div
              className="relative h-48 sm:h-56"
              onMouseLeave={() => {
                setHoveredIndex(null);
                onHighlightDay?.(null, 'hover');
              }}
            >
              {ticks.map((tick) => (
                <div
                  key={tick.value}
                  aria-hidden="true"
                  style={{ top: `${tick.y}%` }}
                  className="absolute inset-x-0 border-t border-outline-variant/60"
                />
              ))}
              <svg
                aria-hidden="true"
                viewBox="0 0 100 100"
                preserveAspectRatio="none"
                className="absolute inset-0 h-full w-full overflow-visible"
              >
                <defs>
                  <clipPath id={clipId}>
                    <motion.rect
                      x={-2}
                      y={-4}
                      height={108}
                      initial={showCompletedImmediately ? { width: 104 } : { width: 0 }}
                      animate={showCompletedImmediately || shouldAnimateEntrance ? { width: 104 } : { width: 0 }}
                      transition={{
                        duration: showCompletedImmediately ? 0 : CHART_DRAW_DURATION_S,
                        ease: JOURNEY_EASE,
                      }}
                    />
                  </clipPath>
                </defs>
                {/* Clip both area and line together so they reveal in lockstep without SVG dasharray gaps. */}
                <g clipPath={`url(#${clipId})`}>
                  <motion.path
                    d={area}
                    initial={showCompletedImmediately ? { opacity: 1 } : { opacity: 0.25 }}
                    animate={showCompletedImmediately || shouldAnimateEntrance ? { opacity: 1 } : { opacity: 0.25 }}
                    transition={{
                      duration: showCompletedImmediately ? 0 : CHART_DRAW_DURATION_S,
                      ease: JOURNEY_EASE,
                    }}
                    className="fill-primary/10"
                  />
                  <path
                    d={line}
                    fill="none"
                    strokeWidth={2}
                    strokeLinejoin="round"
                    strokeLinecap="round"
                    vectorEffect="non-scaling-stroke"
                    className="stroke-primary"
                  />
                </g>
              </svg>

              {active && (
                <div
                  aria-hidden="true"
                  style={{ left: `${active.x}%` }}
                  className="pointer-events-none absolute inset-y-0 border-l border-dashed border-on-surface-variant/45 transition-[left] duration-200 motion-reduce:transition-none"
                />
              )}

              {/* Animated indicator traveling along actual chart geometry */}
              {active && markerKeyframes && (
                <motion.span
                  aria-hidden="true"
                  data-testid="elevation-active-marker"
                  initial={false}
                  animate={{ left: markerKeyframes.left, top: markerKeyframes.top }}
                  transition={{
                    duration: prefersReducedMotion ? 0 : CHART_ACTIVE_MARKER_DURATION_S,
                    ease: JOURNEY_EASE,
                  }}
                  className="pointer-events-none absolute z-[5] h-4 w-4 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface bg-accent ring-4 ring-accent/25"
                />
              )}

              {points.map((point, index) => {
                const isActive = activeIndex === index;
                const delay = showCompletedImmediately
                  ? 0
                  : chartMarkerDelay(index, points.length);
                return (
                  <button
                    key={point.day}
                    type="button"
                    aria-label={`Day ${point.day}, ${point.title}: ${formatFeet(point.altitudeFt)}${
                      point.distanceKm !== null ? `, ${formatKm(point.distanceKm)} walked` : ''
                    }`}
                    aria-current={isActive ? 'true' : undefined}
                    data-testid={`elevation-point-${point.day}`}
                    style={{ left: `${point.x}%`, top: `${point.y}%` }}
                    onMouseEnter={() => {
                      setHoveredIndex(index);
                      onHighlightDay?.(point.day, 'hover');
                    }}
                    onClick={() => {
                      setHoveredIndex((prev) => (prev === index ? null : index));
                      onSelectDay?.(point.day);
                    }}
                    onFocus={() => {
                      setFocusedIndex(index);
                      onHighlightDay?.(point.day, 'focus');
                    }}
                    onBlur={() => {
                      setFocusedIndex(null);
                      onHighlightDay?.(null, 'focus');
                    }}
                    className="group absolute z-10 flex h-9 w-9 min-h-[36px] min-w-[36px] -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                  >
                    <motion.span
                      initial={showCompletedImmediately ? false : { opacity: 0, scale: 0.6 }}
                      animate={
                        showCompletedImmediately || shouldAnimateEntrance
                          ? { opacity: isActive ? 0 : 1, scale: 1 }
                          : { opacity: 0, scale: 0.6 }
                      }
                      transition={{
                        duration: showCompletedImmediately ? 0 : CHART_MARKER_DURATION_S,
                        delay: showCompletedImmediately ? 0 : delay,
                        ease: JOURNEY_EASE,
                      }}
                      className="block h-2.5 w-2.5 rounded-full border-2 border-surface bg-primary group-hover:scale-125 transition-transform motion-reduce:transition-none"
                    />
                  </button>
                );
              })}

              {tooltipPoint && (
                <div
                  role="tooltip"
                  data-testid="elevation-tooltip"
                  // Open towards the side and direction with more room, so it stays inside the card.
                  style={
                    tooltipPoint.x < 50
                      ? { left: `${tooltipPoint.x}%`, top: `${tooltipPoint.y}%` }
                      : { right: `${100 - tooltipPoint.x}%`, top: `${tooltipPoint.y}%` }
                  }
                  className={`pointer-events-none absolute z-20 w-max max-w-[14rem] rounded-md ${
                    tooltipPoint.x < 50 ? '-translate-x-4' : 'translate-x-4'
                  } ${
                    tooltipPoint.y < 50 ? 'translate-y-4' : '-translate-y-[calc(100%+14px)]'
                  } bg-on-surface px-2.5 py-1.5 font-body text-body-md text-surface shadow-lg`}
                >
                  <span className="block font-label text-label-md">
                    Day {tooltipPoint.day} · {tooltipPoint.title}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatFeet(tooltipPoint.altitudeFt)}
                    {tooltipPoint.distanceKm !== null && ` · ${formatKm(tooltipPoint.distanceKm)}`}
                  </span>
                </div>
              )}
            </div>

            {/* Day axis, with each day's walking distance under it */}
            <div aria-hidden="true" className="relative mt-gutter-sm h-9">
              {points.map((point, index) => {
                const isActive = activeIndex === index;
                return (
                  <span
                    key={point.day}
                    style={{ left: `${point.x}%` }}
                    className={`absolute -translate-x-1/2 whitespace-nowrap text-center font-mono text-[11px] leading-tight tabular-nums transition-colors motion-reduce:transition-none ${
                      isActive ? 'text-primary font-semibold' : 'text-on-surface-variant'
                    }`}
                  >
                    <span className={`block font-label ${isActive ? 'text-primary' : 'text-on-surface'}`}>
                      D{point.day}
                    </span>
                    {point.distanceKm !== null && <span className="block">{formatKm(point.distanceKm)}</span>}
                  </span>
                );
              })}
            </div>
          </div>
        </div>

        <details className="mt-gutter-sm">
          <summary className="cursor-pointer font-label text-label-md text-primary">
            View as table
          </summary>
          <div className="mt-gutter-sm overflow-x-auto">
            <table className="w-full text-left font-body text-body-md">
              <thead className="font-label text-label-md text-on-surface-variant">
                <tr>
                  <th scope="col" className="py-1 pr-gutter-md">
                    Day
                  </th>
                  <th scope="col" className="py-1 pr-gutter-md text-right">
                    Altitude
                  </th>
                  <th scope="col" className="py-1 text-right">
                    Distance
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-outline-variant">
                {tableDays.map((day) => (
                  <tr key={day.day}>
                    <th scope="row" className="py-1 pr-gutter-md font-normal text-on-surface">
                      Day {day.day} · {day.title}
                    </th>
                    <td className="py-1 pr-gutter-md text-right font-mono tabular-nums">
                      {day.altitudeFt != null ? formatFeet(day.altitudeFt) : '—'}
                    </td>
                    <td className="py-1 text-right font-mono tabular-nums">
                      {day.distanceKm != null ? formatKm(day.distanceKm) : '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </details>
      </div>
      <p className="font-body text-body-sm text-on-surface-variant">
        Highest point reached each day. Not a GPS track or navigation map.
      </p>
    </section>
  );
}

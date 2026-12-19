import { useMemo, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';
import type { ItineraryDay } from '../../types/landing';
import { buildElevationProfile, formatFeet, formatKm } from '../../utils/elevationProfile';

interface ElevationProfileChartProps {
  itinerary: ItineraryDay[];
  id?: string;
}

/**
 * Elevation & Distance Profile: one altitude line across the itinerary days. Distance has a
 * different unit, so it is shown as per-day labels and a total rather than a second axis.
 * The line is an SVG stretched to the plot; labels and points are HTML so text stays crisp
 * at any width. Each point is focusable and shows a tooltip; a table view holds every figure.
 */
export function ElevationProfileChart({ itinerary, id }: ElevationProfileChartProps) {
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
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;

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
            <div className="relative h-48 sm:h-56" onMouseLeave={() => setActiveIndex(null)}>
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
                <path d={area} className="fill-primary/10" />
                <motion.path
                  d={line}
                  fill="none"
                  strokeWidth={2}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                  vectorEffect="non-scaling-stroke"
                  initial={prefersReducedMotion ? false : { pathLength: 0 }}
                  animate={{ pathLength: 1 }}
                  transition={{ duration: prefersReducedMotion ? 0 : 1.0, ease: [0.22, 1, 0.36, 1] }}
                  className="stroke-primary"
                />
              </svg>

              {active && (
                <div
                  aria-hidden="true"
                  style={{ left: `${active.x}%` }}
                  className="pointer-events-none absolute inset-y-0 border-l border-dashed border-on-surface-variant/50"
                />
              )}

              {points.map((point, index) => (
                <button
                  key={point.day}
                  type="button"
                  aria-label={`Day ${point.day}, ${point.title}: ${formatFeet(point.altitudeFt)}${
                    point.distanceKm !== null ? `, ${formatKm(point.distanceKm)} walked` : ''
                  }`}
                  style={{ left: `${point.x}%`, top: `${point.y}%` }}
                  onMouseEnter={() => setActiveIndex(index)}
                  onClick={() => setActiveIndex((prev) => (prev === index ? null : index))}
                  onFocus={() => setActiveIndex(index)}
                  onBlur={() => setActiveIndex(null)}
                  className="group absolute flex h-8 w-8 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                >
                  <span
                    className={`block rounded-full border-2 border-surface transition-transform motion-reduce:transition-none ${
                      activeIndex === index
                        ? 'h-4 w-4 bg-accent ring-4 ring-accent/25'
                        : 'h-2.5 w-2.5 bg-primary'
                    }`}
                  />
                </button>
              ))}

              {active && (
                <div
                  role="tooltip"
                  data-testid="elevation-tooltip"
                  // Open towards the side and direction with more room, so it stays inside the card.
                  style={
                    active.x < 50
                      ? { left: `${active.x}%`, top: `${active.y}%` }
                      : { right: `${100 - active.x}%`, top: `${active.y}%` }
                  }
                  className={`pointer-events-none absolute z-10 w-max max-w-[14rem] rounded-md ${
                    active.x < 50 ? '-translate-x-4' : 'translate-x-4'
                  } ${active.y < 50 ? 'translate-y-4' : '-translate-y-[calc(100%+14px)]'} bg-on-surface px-2.5 py-1.5 font-body text-body-md text-surface shadow-lg`}
                >
                  <span className="block font-label text-label-md">
                    Day {active.day} · {active.title}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatFeet(active.altitudeFt)}
                    {active.distanceKm !== null && ` · ${formatKm(active.distanceKm)}`}
                  </span>
                </div>
              )}
            </div>

            {/* Day axis, with each day's walking distance under it */}
            <div aria-hidden="true" className="relative mt-gutter-sm h-9">
              {points.map((point) => (
                <span
                  key={point.day}
                  style={{ left: `${point.x}%` }}
                  className="absolute -translate-x-1/2 whitespace-nowrap text-center font-mono text-[11px] leading-tight tabular-nums text-on-surface-variant"
                >
                  <span className="block font-label text-on-surface">D{point.day}</span>
                  {point.distanceKm !== null && <span className="block">{formatKm(point.distanceKm)}</span>}
                </span>
              ))}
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

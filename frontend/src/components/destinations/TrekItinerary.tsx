import { AnimatePresence, motion } from 'framer-motion';
import { BedDouble, Clock, Footprints, MapPin, Mountain, UtensilsCrossed, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import type { ItineraryDay, PublicDayPlace } from '../../types/landing';
import { formatDurationHours, formatFeet, formatKm } from '../../utils/elevationProfile';
import { formatElevationM } from '../../types/locations';
import { ExpandMoreIcon } from '../common/Icons';
import { MotionReveal } from '../motion/MotionReveal';

interface TrekItineraryProps {
  itinerary: ItineraryDay[];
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

/** Day-by-day timeline. Altitude and distance stay visible while a day is collapsed. */
export function TrekItinerary({ itinerary }: TrekItineraryProps) {
  const [expandedDays, setExpandedDays] = useState<number[]>(() =>
    itinerary.length > 0 ? [itinerary[0].day] : [],
  );
  const allExpanded = itinerary.every((item) => expandedDays.includes(item.day));

  const toggleDay = (day: number) =>
    setExpandedDays((current) =>
      current.includes(day) ? current.filter((item) => item !== day) : [...current, day],
    );

  return (
    <section
      id="itinerary"
      aria-labelledby="itinerary-heading"
      className="scroll-mt-40 flex flex-col gap-gutter-md"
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
            onClick={() => setExpandedDays(allExpanded ? [] : itinerary.map((item) => item.day))}
            className="min-h-[44px] font-label text-label-lg text-primary hover:underline"
          >
            {allExpanded ? 'Collapse all' : 'Expand all'}
          </button>
        )}
      </div>

      {itinerary.length === 0 ? (
        <p className="font-body text-body-md text-on-surface-variant">
          Detailed itinerary schedule will be shared upon batch confirmation.
        </p>
      ) : (
        <ol className="relative flex flex-col gap-gutter-md">
          {itinerary.map((item, index) => {
            const isExpanded = expandedDays.includes(item.day);
            const details = dayDetails(item);
            const glance = [
              typeof item.altitudeFt === 'number' ? formatFeet(item.altitudeFt) : null,
              item.distanceKm ? formatKm(item.distanceKm) : null,
            ].filter(Boolean);
            return (
              <MotionReveal
                as="li"
                key={item.day}
                index={index}
                className="relative flex gap-gutter-sm md:gap-gutter-lg"
              >
                {/* Trail line joining this milestone to the next one. */}
                {index < itinerary.length - 1 && (
                  <span
                    aria-hidden="true"
                    className="absolute left-5 top-10 -bottom-gutter-md w-px -translate-x-1/2 bg-gradient-to-b from-primary/50 to-stone-300"
                  />
                )}
                <span
                  aria-hidden="true"
                  className={`relative z-10 flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-display text-title-md tabular-nums ring-4 ring-surface transition-colors ${
                    isExpanded
                      ? 'bg-pine-gradient text-on-primary'
                      : 'bg-surface-container-lowest text-primary border border-primary/40'
                  }`}
                >
                  {item.day}
                </span>
                <article className="flex-1 min-w-0 rounded-2xl border border-stone-200/70 bg-surface-container-lowest shadow-card overflow-hidden">
                  <button
                    type="button"
                    aria-expanded={isExpanded}
                    onClick={() => toggleDay(item.day)}
                    className="w-full px-gutter-md sm:px-gutter-lg py-gutter-md flex items-center justify-between gap-gutter-md text-left hover:bg-surface-container-low transition-colors"
                  >
                    <div className="flex flex-col gap-0.5 min-w-0">
                      <span className="font-label text-label-sm uppercase tracking-[0.14em] text-accent-ink">
                        Day {item.day}
                      </span>
                      <h3 className="font-display text-title-lg text-on-surface tracking-tight">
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
                      className={`w-5 h-5 text-on-surface-variant shrink-0 transition-transform duration-200 ${
                        isExpanded ? 'rotate-180' : 'rotate-0'
                      }`}
                    />
                  </button>
                  <AnimatePresence initial={false}>
                    {isExpanded && (
                      <motion.div
                        initial={{ opacity: 0, y: -4 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0, y: -4 }}
                        transition={SURFACE_ENTER_TRANSITION}
                        className="flex flex-col gap-gutter-md px-gutter-md sm:px-gutter-lg pb-gutter-lg pt-gutter-md border-t border-stone-200/70"
                      >
                        <p className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                          {item.description}
                        </p>
                        {details.length > 0 && (
                          <dl
                            data-testid={`itinerary-details-${item.day}`}
                            className="grid grid-cols-1 gap-x-gutter-lg gap-y-gutter-sm sm:grid-cols-2"
                          >
                            {details.map(({ icon: Icon, label, value }) => (
                              <div key={label} className="flex min-w-0 items-start gap-gutter-sm">
                                <Icon aria-hidden="true" className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
                                <div className="min-w-0">
                                  <dt className="font-label text-label-sm text-on-surface-variant">{label}</dt>
                                  <dd className="break-words font-body text-body-md text-on-surface tabular-nums">
                                    {value}
                                  </dd>
                                </div>
                              </div>
                            ))}
                          </dl>
                        )}
                        {(item.terrain?.length || item.transport?.length) ? (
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
                          <p className="font-body text-body-sm text-on-surface-variant whitespace-pre-line">
                            {item.notes.trim()}
                          </p>
                        )}
                      </motion.div>
                    )}
                  </AnimatePresence>
                </article>
              </MotionReveal>
            );
          })}
        </ol>
      )}
    </section>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useInView } from '../../hooks/useInView';
import { readRecent } from '../../hooks/useRecentlyViewed';
import { useSavedTrips } from '../../hooks/useSavedTrips';
import { fetchPublicTrips } from '../../services/landingApi';
import type { TripSummary } from '../../types/landing';
import { recommendTreks } from '../../utils/tripRecommendations';

/**
 * Up to three open treks to look at next. Saved and viewed treks are read from this device only
 * and never sent anywhere. The list loads as the visitor nears it, and hides if it cannot.
 */
export function RecommendedTreks({ currentSlug }: { currentSlug: string }) {
  const anchor = useRef<HTMLDivElement>(null);
  const isNear = useInView(anchor, { rootMargin: '600px 0px', threshold: 0 });
  const { savedSlugs } = useSavedTrips();
  const [trips, setTrips] = useState<TripSummary[]>([]);

  useEffect(() => {
    if (!isNear) return undefined;
    const controller = new AbortController();
    fetchPublicTrips({}, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setTrips(Array.isArray(data) ? data : []);
      })
      .catch(() => undefined);
    return () => controller.abort();
  }, [isNear]);

  const picks = useMemo(
    () => recommendTreks(trips, currentSlug, [...savedSlugs, ...readRecent()]),
    [trips, currentSlug, savedSlugs],
  );

  return (
    <div ref={anchor}>
      {picks.trips.length > 0 && (
        <section
          aria-labelledby="recommended-heading"
          className="flex flex-col gap-gutter-md border-t border-outline-variant pt-gutter-xl"
        >
          <div>
            <h2 id="recommended-heading" className="font-headline text-headline-md text-on-surface">
              {picks.isPersonal ? 'Picked for you' : 'More treks to look at'}
            </h2>
            <p className="font-body text-body-md text-on-surface-variant">
              {picks.isPersonal
                ? 'Close to the treks you viewed or saved on this device.'
                : 'Close to this trek, with open dates.'}
            </p>
          </div>
          <ul className="scrollbar-none -mx-page-margin flex snap-x snap-mandatory gap-gutter-md overflow-x-auto scroll-px-page-margin px-page-margin md:mx-0 md:grid md:grid-cols-3 md:overflow-visible md:px-0">
            {picks.trips.map((trip) => (
              <li key={trip.slug} className="w-[72vw] max-w-[300px] shrink-0 snap-start md:w-auto md:max-w-none">
                <Link
                  to={`/destinations/${trip.slug}`}
                  className="flex h-full flex-col overflow-hidden rounded-2xl border border-outline-variant bg-surface-container-lowest shadow-card transition-colors hover:border-primary/50"
                >
                  <img
                    src={trip.coverImageUrl || undefined}
                    alt={trip.coverImageAlt}
                    loading="lazy"
                    decoding="async"
                    className="aspect-[3/2] w-full bg-surface-container object-cover"
                  />
                  <span className="flex flex-1 flex-col gap-gutter-xs p-gutter-md">
                    <span className="font-headline text-title-md text-on-surface">{trip.title}</span>
                    <span className="font-body text-body-sm text-on-surface-variant">
                      {trip.locationSummary}, {trip.durationLabel}
                    </span>
                    <span className="mt-auto pt-gutter-xs font-label text-label-lg tabular-nums text-on-surface">
                      From {trip.priceFormatted}
                    </span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}

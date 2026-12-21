import type { TripSummary } from '../types/landing';

function interests(trip: TripSummary) {
  const tags = new Set<string>();
  for (const badge of trip.vibeBadges ?? []) {
    if (badge.trim()) tags.add('vibe:' + badge.trim().toLowerCase());
  }
  if (trip.region?.trim()) tags.add('region:' + trip.region.trim().toLowerCase());
  for (const category of trip.categories) {
    if (category.slug) tags.add('category:' + category.slug);
  }
  return tags;
}

/** Rank locally using only CMS tags shared with a saved trek. Preserve ties and filters. */
export function rankSimilar(trips: TripSummary[], saved: TripSummary[]): TripSummary[] {
  const known = new Set(saved.map(t => t.slug));
  const profiles = saved.map(interests);
  return trips.map(trip => {
    let score = 0;
    if (!known.has(trip.slug) && trip.upcomingBatchesCount > 0 &&
        (!trip.availabilityStatus || trip.availabilityStatus === 'ACTIVE')) {
      const tags = [...interests(trip)];
      for (const profile of profiles) {
        score = Math.max(score, tags.filter(tag => profile.has(tag)).length);
      }
    }
    return { trip, score };
  }).sort((a, b) => b.score - a.score).map(({ trip }) => trip);
}

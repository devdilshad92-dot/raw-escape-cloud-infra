import type { ComparisonFieldKey, TripSummary } from '../types/landing';
import { formatAltitude } from './altitude';

const MISSING = '—';

function formatDeparture(isoDate: string | null): string | null {
  if (!isoDate) return null;
  const parsed = new Date(`${isoDate}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime())) return isoDate;
  return parsed.toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

/** The text a comparison row shows for one trip; missing values show a dash. */
export function comparisonValue(trip: TripSummary, key: ComparisonFieldKey): string {
  switch (key) {
    case 'price':
      return trip.priceFormatted;
    case 'duration':
      return trip.durationLabel;
    case 'difficulty':
      return trip.difficulty;
    case 'region':
      return trip.region || MISSING;
    case 'location':
      return trip.locationSummary;
    case 'max_altitude':
      return trip.maxAltitudeM != null ? formatAltitude(trip.maxAltitudeM) : MISSING;
    case 'next_departure':
      return formatDeparture(trip.nextBatchDate) ?? MISSING;
    case 'upcoming_batches':
      return String(trip.upcomingBatchesCount);
    case 'vibe_badges':
      return trip.vibeBadges && trip.vibeBadges.length > 0 ? trip.vibeBadges.join(', ') : MISSING;
  }
}

/** Add or remove a trip; adding past the limit leaves the list unchanged. */
export function toggleCompared(
  compared: TripSummary[],
  trip: TripSummary,
  maxTrips: number,
): TripSummary[] {
  if (compared.some((t) => t.id === trip.id)) {
    return compared.filter((t) => t.id !== trip.id);
  }
  return compared.length >= maxTrips ? compared : [...compared, trip];
}

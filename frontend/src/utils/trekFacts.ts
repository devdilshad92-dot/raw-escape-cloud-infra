import type { ItineraryDay, TripDetail } from '../types/landing';
import { formatAltitude } from './altitude';
import { formatKm } from './elevationProfile';

export type TrekFactKey =
  | 'duration'
  | 'difficulty'
  | 'altitude'
  | 'distance'
  | 'price'
  | 'meals'
  | 'stay'
  | 'group'
  | 'pickup'
  | 'region'
  | 'diet'
  | 'seasons';

export interface TrekFact {
  key: TrekFactKey;
  label: string;
  value: string;
}

/** Total walking distance over the days that have one; null when none do. */
export function totalDistanceKm(itinerary: ItineraryDay[]): number | null {
  const distances = itinerary
    .map((day) => day.distanceKm)
    .filter((km): km is number => typeof km === 'number');
  const total = Math.round(distances.reduce((sum, km) => sum + km, 0) * 10) / 10;
  return total > 0 ? total : null;
}

/**
 * Essentials shown under the gallery, most useful first. Every value comes from the trek's
 * own records; anything not recorded is left out.
 */
export function buildTrekFacts(trip: TripDetail, startingPrice: string): TrekFact[] {
  const distance = totalDistanceKm(trip.itinerary);
  const mealCount = trip.itinerary.reduce((sum, day) => sum + (day.meals?.length ?? 0), 0);
  const stays = [
    ...new Set(trip.itinerary.map((day) => day.stay?.trim()).filter((stay): stay is string => !!stay)),
  ];
  const groupSize = Math.max(0, ...trip.batches.map((batch) => batch.totalSeats));
  const pickups = trip.pickupPoints;

  const facts: (TrekFact | null)[] = [
    { key: 'duration', label: 'Duration', value: trip.durationLabel },
    { key: 'difficulty', label: 'Difficulty', value: trip.difficulty },
    trip.maxAltitudeM
      ? { key: 'altitude', label: 'Max Altitude', value: formatAltitude(trip.maxAltitudeM) }
      : null,
    distance ? { key: 'distance', label: 'Walking Distance', value: formatKm(distance) } : null,
    { key: 'price', label: 'Starting From', value: startingPrice },
    mealCount > 0 ? { key: 'meals', label: 'Meals', value: `${mealCount} included` } : null,
    stays.length > 0 ? { key: 'stay', label: 'Stay', value: stays.join(', ') } : null,
    groupSize > 0 ? { key: 'group', label: 'Group Size', value: `Up to ${groupSize}` } : null,
    pickups.length > 0
      ? {
          key: 'pickup',
          label: 'Pickup',
          value: pickups.length === 1 ? pickups[0].name : `${pickups.length} points`,
        }
      : null,
    { key: 'region', label: 'Region', value: trip.locationSummary },
    trip.dietOptions?.length
      ? { key: 'diet', label: 'Food options', value: trip.dietOptions.join(', ') }
      : null,
    trip.bestSeasons?.length
      ? { key: 'seasons', label: 'Best seasons', value: trip.bestSeasons.join(', ') }
      : null,
  ];
  return facts.filter((fact): fact is TrekFact => fact !== null);
}

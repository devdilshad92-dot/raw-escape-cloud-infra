import type { ItineraryDay } from '../types/landing';

export type TrailDetailsTab = 'basics' | 'itinerary';

export interface MissingTrailDetailsInput {
  itinerary?: ItineraryDay[] | null;
  latitude: number | null;
  longitude: number | null;
}

export interface MissingTrailDetailsResult {
  tab: TrailDetailsTab;
  message: string;
}

/**
 * Check the weather coordinates and daily altitudes every new or published trek must have.
 * Pass `itinerary: null` or omit it to skip itinerary checks when structured content failed to load.
 * 0 ft is valid (e.g. sea-level camps).
 */
export function missingTrailDetails({
  itinerary,
  latitude,
  longitude,
}: MissingTrailDetailsInput): MissingTrailDetailsResult | null {
  if (latitude === null || longitude === null) {
    return {
      tab: 'basics',
      message: 'Add the weather location (latitude and longitude). It is required for every trek.',
    };
  }
  if (itinerary != null) {
    if (itinerary.length === 0) {
      return {
        tab: 'itinerary',
        message: 'Add at least one itinerary day with its altitude. It is required for every trek.',
      };
    }
    const missingDays = itinerary
      .filter((day) => day.altitudeFt === null || day.altitudeFt === undefined)
      .map((day) => day.day);
    if (missingDays.length > 0) {
      return {
        tab: 'itinerary',
        message: `Add the altitude for day ${missingDays.join(', ')}. It is required for every trek.`,
      };
    }
  }
  return null;
}

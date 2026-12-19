/**
 * "Worth checking" hints for a trek. They never block saving and never change a value:
 * a person decides whether the trek or the hint is right.
 */
import { metresToFeet } from '../types/locations';
import { computeDayAltitudeFt, isDayEmpty, type DayPlaceDraft } from './elevationProfile';
import { parseMaxAltitude } from './altitude';
import type { TripDraftState } from './tripDraft';
import { parseCoordinates } from './weather';

export type TrekAdviceTab = 'basics' | 'itinerary';

export interface AdvicePlace {
  name: string;
  elevationM?: number | null;
}

export interface AdviceDay {
  title: string;
  altitudeFt?: number | null;
  meals?: string[];
  highestPoint?: AdvicePlace | null;
  waypoints?: AdvicePlace[];
}

export interface AdviceLinkedPlace {
  name: string;
  status: 'REVIEW' | 'VERIFIED';
  latitude: number | null;
  longitude: number | null;
}

export interface TrekAdviceInput {
  durationLabel: string;
  maxAltitudeM: number | null;
  latitude: number | null;
  longitude: number | null;
  days: AdviceDay[];
  place?: AdviceLinkedPlace | null;
  weatherPlace?: AdviceLinkedPlace | null;
}

export interface TrekAdviceItem {
  key: string;
  tab: TrekAdviceTab;
  message: string;
  focusSelector: string;
}

const MAX_ABOVE_DAYS_M = 50;
const HIGHEST_POINT_GAP_M = 100;
const FAR_WEATHER_KM = 100;
/** Rounding slack between whole metres and whole feet. */
const ROUNDING_FT = 4;
const FEET_PER_METRE = 3.280839895;

function formatM(value: number): string {
  return `${Math.round(value).toLocaleString('en-IN')} m`;
}

/** Days in labels such as "3D/2N", "3 days" or "3 Day trek"; null when there is no clear number. */
export function durationDays(label: string): number | null {
  const match = /(?:^|[^\d.])(\d{1,2})\s*(?:d(?:ays?)?)(?![a-z])/i.exec(label);
  const days = match ? Number(match[1]) : 0;
  return days > 0 ? days : null;
}

/** Great-circle distance in kilometres. */
export function distanceKm(
  a: { latitude: number; longitude: number },
  b: { latitude: number; longitude: number },
): number {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = rad(b.latitude - a.latitude);
  const dLon = rad(b.longitude - a.longitude);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(dLon / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function trekAdvice(input: TrekAdviceInput): TrekAdviceItem[] {
  const items: TrekAdviceItem[] = [];
  const { days, maxAltitudeM } = input;
  const add = (key: string, tab: TrekAdviceTab, focusSelector: string, message: string) =>
    items.push({ key, tab, focusSelector, message });

  const altitudes = days
    .map((day) => day.altitudeFt)
    .filter((ft): ft is number => typeof ft === 'number');

  days.forEach((day, index) => {
    const n = index + 1;
    const field = `[data-day-altitude="${index}"]`;
    const ft = typeof day.altitudeFt === 'number' ? day.altitudeFt : null;
    if (!day.title.trim()) {
      add(`day-${n}-title`, 'itinerary', `[data-day-title="${index}"]`, `Day ${n} has no title.`);
    }
    if (ft !== null && maxAltitudeM !== null && ft > metresToFeet(maxAltitudeM) + ROUNDING_FT) {
      add(
        `day-${n}-above-max`,
        'itinerary',
        field,
        `Day ${n} goes higher (${formatM(ft / FEET_PER_METRE)}) than the trek's highest altitude (${formatM(maxAltitudeM)}).`,
      );
    }
    const top = day.highestPoint;
    if (
      ft !== null &&
      top?.elevationM != null &&
      Math.abs(top.elevationM - ft / FEET_PER_METRE) > HIGHEST_POINT_GAP_M
    ) {
      add(
        `day-${n}-highest-point`,
        'itinerary',
        field,
        `Day ${n}: ${top.name} is ${formatM(top.elevationM)}, but the day's altitude is ${formatM(ft / FEET_PER_METRE)}.`,
      );
    }
    const higher = (day.waypoints ?? []).filter(
      (w) => ft !== null && w.elevationM != null && metresToFeet(w.elevationM) > ft + ROUNDING_FT,
    );
    if (higher.length > 0) {
      add(
        `day-${n}-waypoint`,
        'itinerary',
        field,
        `Day ${n}: ${higher.map((w) => w.name).join(', ')} is higher than the day's altitude.`,
      );
    }
    const meals = day.meals ?? [];
    if (meals.length > 1 && meals.some((meal) => /^no meals?$/i.test(meal.trim()))) {
      add(`day-${n}-meals`, 'itinerary', field, `Day ${n} says "No meals" and also lists meals.`);
    }
  });

  if (maxAltitudeM !== null && altitudes.length > 0 && altitudes.length === days.length) {
    const highestDayM = Math.max(...altitudes) / FEET_PER_METRE;
    if (maxAltitudeM - highestDayM > MAX_ABOVE_DAYS_M) {
      add(
        'max-above-days',
        'basics',
        '#trip-max-altitude',
        `The trek's highest altitude is ${formatM(maxAltitudeM)}, but no day goes above ${formatM(highestDayM)}.`,
      );
    }
  }

  const expected = durationDays(input.durationLabel);
  if (expected !== null && days.length > 0 && expected !== days.length) {
    add(
      'duration',
      'itinerary',
      '[data-add-day]',
      `The duration says ${expected} ${expected === 1 ? 'day' : 'days'}, but the itinerary has ${days.length}.`,
    );
  }

  const { place, weatherPlace, latitude, longitude } = input;
  if (
    place &&
    place.latitude !== null &&
    place.longitude !== null &&
    latitude !== null &&
    longitude !== null
  ) {
    const km = distanceKm(
      { latitude, longitude },
      { latitude: place.latitude, longitude: place.longitude },
    );
    if (km > FAR_WEATHER_KM) {
      add(
        'weather-far',
        'basics',
        '#trip-latitude',
        `The weather location is about ${Math.round(km)} km from ${place.name}.`,
      );
    }
  }
  const unverified = [place, weatherPlace].filter((p) => p?.status === 'REVIEW');
  for (const name of new Set(unverified.map((p) => p!.name))) {
    add(`unverified-${name}`, 'basics', '#trip-library-place', `${name} has not been verified yet.`);
  }
  return items;
}

/** The same hints for the open form; blank rows are skipped, as Save skips them. */
export function draftAdvice(
  draft: TripDraftState,
  places: Pick<TrekAdviceInput, 'place' | 'weatherPlace'> = {},
): TrekAdviceItem[] {
  const altitude = parseMaxAltitude(draft.maxAltitudeM);
  const coordinates = parseCoordinates(draft.latitude, draft.longitude);
  const toPlace = (place: DayPlaceDraft | null | undefined): AdvicePlace | null => {
    if (!place?.name.trim()) return null;
    const text = place.elevationText.trim();
    const elevationM = text === '' ? null : Number(text);
    return { name: place.name.trim(), elevationM: Number.isFinite(elevationM) ? elevationM : null };
  };
  return trekAdvice({
    durationLabel: draft.durationLabel,
    maxAltitudeM: altitude.ok ? altitude.value : null,
    latitude: coordinates.ok ? coordinates.latitude : null,
    longitude: coordinates.ok ? coordinates.longitude : null,
    days: draft.itinerary
      .filter((day) => !isDayEmpty(day))
      .map((day) => ({
        title: day.title,
        altitudeFt: computeDayAltitudeFt(day),
        meals: day.meals,
        highestPoint: toPlace(day.highestPoint),
        waypoints: (day.waypoints ?? []).map(toPlace).filter((p): p is AdvicePlace => p !== null),
      })),
    ...places,
  });
}

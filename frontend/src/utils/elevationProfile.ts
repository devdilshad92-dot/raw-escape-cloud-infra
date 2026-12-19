import type { ItineraryDay, ItineraryMeal } from '../types/landing';

export const ITINERARY_MEALS: ItineraryMeal[] = ['Breakfast', 'Lunch', 'Snacks', 'Dinner'];
export const MAX_DAY_STAY_LENGTH = 80;

/** Same limits the backend enforces on itinerary figures. */
export const MAX_DAY_ALTITUDE_FT = 30000;
export const MAX_DAY_DISTANCE_KM = 100;

export interface ProfilePoint {
  day: number;
  title: string;
  altitudeFt: number;
  distanceKm: number | null;
  /** Horizontal position, 0–100 (percent of the plot width). */
  x: number;
  /** Vertical position, 0–100 (percent of the plot height, 0 = top). */
  y: number;
}

export interface ElevationProfile {
  points: ProfilePoint[];
  /** Altitude gridline values, lowest first, with their vertical positions. */
  ticks: { value: number; y: number }[];
  /** Vertical position of the lowest tick, where the shaded area stops. */
  baselineY: number;
  highestFt: number;
  /** Total walked distance over every day that has a figure; null when none do. */
  totalDistanceKm: number | null;
  /** Days that have at least one figure, for the table view. */
  tableDays: ItineraryDay[];
}

const X_PAD = 6;
const Y_TOP = 12;
const Y_BOTTOM = 92;
const TICK_COUNT = 4;

/** Round a tick step up to 1, 2 or 5 times a power of ten, e.g. 1,734 ft -> 2,000 ft. */
function niceStep(raw: number): number {
  const power = 10 ** Math.floor(Math.log10(Math.max(raw, 1)));
  const scaled = raw / power;
  const nice = scaled <= 1 ? 1 : scaled <= 2 ? 2 : scaled <= 5 ? 5 : 10;
  return nice * power;
}

/**
 * Build the chart geometry from the itinerary. Days without an altitude are skipped on the
 * line (their distance still counts towards the total). Returns null when fewer than two
 * days have an altitude, because one point is not a profile.
 */
export function buildElevationProfile(itinerary: ItineraryDay[]): ElevationProfile | null {
  const days = [...itinerary].sort((a, b) => a.day - b.day);
  const plotted = days.filter((d) => typeof d.altitudeFt === 'number');
  if (plotted.length < 2) return null;

  const altitudes = plotted.map((d) => d.altitudeFt as number);
  const highest = Math.max(...altitudes);
  const lowest = Math.min(...altitudes);
  const step = niceStep((highest - lowest || highest || 1000) / (TICK_COUNT - 1));
  const axisMin = Math.floor(lowest / step) * step;
  const axisMax = Math.max(Math.ceil(highest / step) * step, axisMin + step);
  const toY = (value: number) =>
    Y_BOTTOM - ((value - axisMin) / (axisMax - axisMin)) * (Y_BOTTOM - Y_TOP);

  const points = plotted.map((d, index) => ({
    day: d.day,
    title: d.title,
    altitudeFt: d.altitudeFt as number,
    distanceKm: d.distanceKm ?? null,
    x: X_PAD + (index / (plotted.length - 1)) * (100 - 2 * X_PAD),
    y: toY(d.altitudeFt as number),
  }));

  const ticks: { value: number; y: number }[] = [];
  for (let value = axisMin; value <= axisMax; value += step) {
    ticks.push({ value, y: toY(value) });
  }

  const distances = days
    .map((d) => d.distanceKm)
    .filter((km): km is number => typeof km === 'number');
  const totalDistanceKm =
    distances.length > 0 ? Math.round(distances.reduce((sum, km) => sum + km, 0) * 10) / 10 : null;

  return {
    points,
    ticks,
    baselineY: Y_BOTTOM,
    highestFt: highest,
    totalDistanceKm,
    tableDays: days.filter(
      (d) => typeof d.altitudeFt === 'number' || typeof d.distanceKm === 'number',
    ),
  };
}

export function formatFeet(value: number): string {
  return `${value.toLocaleString('en-IN')} ft`;
}

export function formatKm(value: number): string {
  return `${value.toLocaleString('en-IN', { maximumFractionDigits: 1 })} km`;
}

/** An itinerary row in the admin form: figures are kept as typed text until saved. */
export interface ItineraryDayDraft {
  title: string;
  description: string;
  altitudeText: string;
  distanceText: string;
  /** Overnight stay for the brochure day card; blank sends null. */
  stay: string;
  meals: ItineraryMeal[];
}

export function toItineraryDrafts(days: ItineraryDay[]): ItineraryDayDraft[] {
  return days.map((d) => ({
    title: d.title,
    description: d.description,
    altitudeText: d.altitudeFt != null ? String(d.altitudeFt) : '',
    distanceText: d.distanceKm != null ? String(d.distanceKm) : '',
    stay: d.stay ?? '',
    meals: d.meals ?? [],
  }));
}

export const EMPTY_ITINERARY_DAY: ItineraryDayDraft = {
  title: '',
  description: '',
  altitudeText: '',
  distanceText: '',
  stay: '',
  meals: [],
};

type ParseResult = { ok: true; value: ItineraryDay[] } | { ok: false; error: string };

/**
 * Turn the admin rows into the API payload. Rows with no title, description or
 * altitude are dropped; days are renumbered in order. Blank figures are sent as null.
 */
export function parseItineraryDrafts(drafts: ItineraryDayDraft[]): ParseResult {
  const kept = drafts.filter(
    (d) => d.title.trim() || d.description.trim() || d.altitudeText.trim(),
  );
  const value: ItineraryDay[] = [];
  for (const [index, d] of kept.entries()) {
    const day = index + 1;
    const altitudeText = d.altitudeText.trim();
    const distanceText = d.distanceText.trim();
    const altitudeFt = altitudeText === '' ? null : Number(altitudeText);
    const distanceKm = distanceText === '' ? null : Number(distanceText);
    if (
      altitudeFt !== null &&
      (!Number.isInteger(altitudeFt) || altitudeFt < 0 || altitudeFt > MAX_DAY_ALTITUDE_FT)
    ) {
      return {
        ok: false,
        error: `Day ${day} altitude must be a whole number of feet from 0 to ${MAX_DAY_ALTITUDE_FT.toLocaleString('en-IN')}.`,
      };
    }
    if (
      distanceKm !== null &&
      (!Number.isFinite(distanceKm) || distanceKm < 0 || distanceKm > MAX_DAY_DISTANCE_KM)
    ) {
      return {
        ok: false,
        error: `Day ${day} distance must be from 0 to ${MAX_DAY_DISTANCE_KM} km.`,
      };
    }
    const stay = d.stay.trim();
    if (stay.length > MAX_DAY_STAY_LENGTH) {
      return { ok: false, error: `Day ${day} stay must be at most ${MAX_DAY_STAY_LENGTH} characters.` };
    }
    value.push({
      day,
      title: d.title.trim() || `Day ${day}`,
      description: d.description.trim(),
      altitudeFt,
      distanceKm,
      stay: stay || null,
      meals: ITINERARY_MEALS.filter((meal) => d.meals.includes(meal)),
    });
  }
  return { ok: true, value };
}

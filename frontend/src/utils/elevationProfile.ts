import type { DayPlace, ItineraryDay, ItineraryMeal, StandardItineraryMeal } from '../types/landing';
import {
  MAX_DAY_DURATION_HOURS,
  MAX_DAY_NOTES_LENGTH,
  MAX_DAY_TAG_LENGTH,
  MAX_DAY_TERRAIN,
  MAX_DAY_TRANSPORT,
  MAX_DAY_WAYPOINTS,
  MAX_ITINERARY_MEALS,
  MAX_MEAL_LENGTH,
} from '../types/trekForm';

export const ITINERARY_MEALS: StandardItineraryMeal[] = ['Breakfast', 'Lunch', 'Snacks', 'Dinner'];
export const MAX_DAY_STAY_LENGTH = 80;

/** Same limits the backend enforces on itinerary figures. */
export const MAX_DAY_ALTITUDE_FT = 30000;
export const MAX_DAY_DISTANCE_KM = 100;
export const FEET_PER_METRE = 3.280839895;
export const MAX_DAY_ALTITUDE_M = Math.floor(MAX_DAY_ALTITUDE_FT / FEET_PER_METRE);
export const MIN_DAY_ELEVATION_M = -500;
export const MAX_DAY_ELEVATION_M = 9000;

export type AltitudeUnit = 'ft' | 'm';

const STANDARD_MEAL_ORDER = new Map(ITINERARY_MEALS.map((meal, idx) => [meal.toLowerCase(), idx]));
const STANDARD_MEAL_CANONICAL = new Map(ITINERARY_MEALS.map((meal) => [meal.toLowerCase(), meal]));

const KNOWN_DAY_KEYS = new Set([
  'routePin',
  'day',
  'title',
  'description',
  'altitudeFt',
  'distanceKm',
  'stay',
  'meals',
  'start',
  'end',
  'highestPoint',
  'waypoints',
  'durationHours',
  'terrain',
  'transport',
  'notes',
]);

const OPTIONAL_NEW_DAY_KEYS = [
  'start',
  'end',
  'highestPoint',
  'waypoints',
  'durationHours',
  'terrain',
  'transport',
  'notes',
] as const;

type OptionalNewDayKey = (typeof OPTIONAL_NEW_DAY_KEYS)[number];

let nextDraftSeq = 1;

/** Generate a stable client-only key so React state follows a day when reordered. */
export function createDayDraftId(prefix = 'day'): string {
  const id = `${prefix}-${nextDraftSeq}`;
  nextDraftSeq += 1;
  return id;
}

/** Exact conversion matching backend/spec: Math.round(m * 3.280839895). */
export function metresToExactFeet(metres: number): number {
  return Math.round(metres * FEET_PER_METRE);
}

/** Rounded feet -> metres conversion for display only (never overwrites saved text). */
export function feetToMetres(feet: number): number {
  return Math.round(feet / FEET_PER_METRE);
}

/** Format duration in hours (e.g. 1 -> "1 hr", 4.5 -> "4.5 hrs"). */
export function formatDurationHours(hours: number): string {
  const rounded = Math.round(hours * 10) / 10;
  return `${rounded} ${rounded === 1 ? 'hr' : 'hrs'}`;
}

/** Editable representation of a day place (start, end, highest point, or waypoint). */
export interface DayPlaceDraft {
  draftId?: string;
  locationId?: string | null;
  name: string;
  /** Optional elevation in metres kept as typed text. */
  elevationText: string;
  /** UI-only metadata from the picked library place; never serialized to the API. */
  isPublic?: boolean | null;
  status?: 'REVIEW' | 'VERIFIED' | null;
}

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
  /** Stable React key; assigned automatically on load, add, and duplicate. */
  draftId?: string;
  title: string;
  description: string;
  /** Exact typed altitude text; never rewritten when switching the display unit toggle. */
  altitudeText: string;
  /** Unit in which `altitudeText` was typed or loaded (defaults to `'ft'`). */
  altitudeUnit?: AltitudeUnit;
  distanceText: string;
  routeCoordinates?: string;
  /** Overnight stay for the brochure day card; blank sends null. */
  stay: string;
  meals: ItineraryMeal[];
  start?: DayPlaceDraft | null;
  end?: DayPlaceDraft | null;
  highestPoint?: DayPlaceDraft | null;
  waypoints?: DayPlaceDraft[];
  durationText?: string;
  terrain?: string[];
  transport?: string[];
  notes?: string;
  /** Optional new keys that were present on the loaded API object (so old days stay clean). */
  presentKeys?: OptionalNewDayKey[];
  /** Unknown keys from the API object, preserved verbatim on save. */
  extra?: Record<string, unknown>;
}

function toDayPlaceDraft(place: DayPlace | null | undefined, withId = false): DayPlaceDraft | null {
  if (!place) return null;
  return {
    ...(withId ? { draftId: createDayDraftId('wp') } : {}),
    locationId: place.locationId ?? null,
    name: place.name ?? '',
    elevationText: place.elevationM != null ? String(place.elevationM) : '',
  };
}

function cleanMealsList(rawMeals: string[]): { ok: true; value: ItineraryMeal[] } | { ok: false; error: string } {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawMeals) {
    const item = raw.trim().replace(/\s+/g, ' ');
    if (!item) continue;
    if (item.length > MAX_MEAL_LENGTH) {
      return { ok: false, error: `Meal labels must be ${MAX_MEAL_LENGTH} characters or fewer.` };
    }
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(item);
  }
  if (cleaned.length > MAX_ITINERARY_MEALS) {
    return { ok: false, error: `Choose at most ${MAX_ITINERARY_MEALS} meals per day.` };
  }
  const standard = cleaned
    .filter((item) => STANDARD_MEAL_ORDER.has(item.toLowerCase()))
    .map((item) => STANDARD_MEAL_CANONICAL.get(item.toLowerCase()) as StandardItineraryMeal)
    .sort((a, b) => (STANDARD_MEAL_ORDER.get(a.toLowerCase()) ?? 0) - (STANDARD_MEAL_ORDER.get(b.toLowerCase()) ?? 0));
  const custom = cleaned.filter((item) => !STANDARD_MEAL_ORDER.has(item.toLowerCase()));
  return { ok: true, value: [...standard, ...custom] };
}

function cleanTagList(
  rawItems: string[],
  maxItems: number,
  label: string,
): { ok: true; value: string[] } | { ok: false; error: string } {
  const cleaned: string[] = [];
  const seen = new Set<string>();
  for (const raw of rawItems) {
    const item = raw.trim().replace(/\s+/g, ' ');
    if (!item) continue;
    if (item.length > MAX_DAY_TAG_LENGTH) {
      return { ok: false, error: `Each item in ${label} must be ${MAX_DAY_TAG_LENGTH} characters or fewer.` };
    }
    const key = item.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    cleaned.push(item);
  }
  if (cleaned.length > maxItems) {
    return { ok: false, error: `${label} may contain at most ${maxItems} items.` };
  }
  return { ok: true, value: cleaned };
}

/** True when a day draft has no user-entered content at all. */
export function isDayEmpty(day: ItineraryDayDraft): boolean {
  if (day.title.trim()) return false;
  if (day.description.trim()) return false;
  if (day.altitudeText.trim()) return false;
  if (day.routeCoordinates?.trim()) return false;
  if (day.distanceText.trim()) return false;
  if (day.stay.trim()) return false;
  if (day.meals.length > 0) return false;
  if (day.start?.name.trim() || day.start?.locationId) return false;
  if (day.end?.name.trim() || day.end?.locationId) return false;
  if (day.highestPoint?.name.trim() || day.highestPoint?.locationId) return false;
  if ((day.waypoints ?? []).some((wp) => wp.name.trim() || wp.locationId)) return false;
  if (day.durationText?.trim()) return false;
  if ((day.terrain ?? []).length > 0) return false;
  if ((day.transport ?? []).length > 0) return false;
  if (day.notes?.trim()) return false;
  return true;
}

/** Compute the exact `altitudeFt` integer from a draft's stored text & unit, or null if blank/invalid. */
export function computeDayAltitudeFt(day: Pick<ItineraryDayDraft, 'altitudeText' | 'altitudeUnit'>): number | null {
  const text = day.altitudeText.trim();
  if (text === '') return null;
  const raw = Number(text);
  if (!Number.isFinite(raw) || raw < 0) return null;
  const unit = day.altitudeUnit ?? 'ft';
  if (unit === 'ft') {
    if (!Number.isInteger(raw) || raw > MAX_DAY_ALTITUDE_FT) return null;
    return raw;
  }
  const ft = metresToExactFeet(raw);
  if (ft < 0 || ft > MAX_DAY_ALTITUDE_FT) return null;
  return ft;
}

/** Compute the day's altitude in metres (exact typed metres when stored in `m`). */
export function computeDayAltitudeM(day: Pick<ItineraryDayDraft, 'altitudeText' | 'altitudeUnit'>): number | null {
  const text = day.altitudeText.trim();
  if (text === '') return null;
  const raw = Number(text);
  if (!Number.isFinite(raw) || raw < 0) return null;
  const unit = day.altitudeUnit ?? 'ft';
  if (unit === 'm') {
    const ft = metresToExactFeet(raw);
    if (ft > MAX_DAY_ALTITUDE_FT) return null;
    return Math.round(raw);
  }
  if (!Number.isInteger(raw) || raw > MAX_DAY_ALTITUDE_FT) return null;
  return feetToMetres(raw);
}

/** Value shown in the altitude input for a given display unit (without mutating stored text/unit). */
export function formatAltitudeInputValue(
  day: Pick<ItineraryDayDraft, 'altitudeText' | 'altitudeUnit'>,
  displayUnit: AltitudeUnit,
): string {
  const text = day.altitudeText.trim();
  if (text === '') return day.altitudeText;
  const storedUnit = day.altitudeUnit ?? 'ft';
  if (storedUnit === displayUnit) return day.altitudeText;
  const raw = Number(text);
  if (!Number.isFinite(raw) || raw < 0) return day.altitudeText;
  return displayUnit === 'm' ? String(feetToMetres(raw)) : String(metresToExactFeet(raw));
}

/** Equivalent altitude label in the opposite unit, shown beside the input. */
export function otherUnitAltitudeLabel(
  day: Pick<ItineraryDayDraft, 'altitudeText' | 'altitudeUnit'>,
  displayUnit: AltitudeUnit,
): string | null {
  const text = day.altitudeText.trim();
  if (text === '') return null;
  const raw = Number(text);
  if (!Number.isFinite(raw) || raw < 0) return null;
  const storedUnit = day.altitudeUnit ?? 'ft';
  if (displayUnit === 'ft') {
    const metres = storedUnit === 'm' ? Math.round(raw) : feetToMetres(raw);
    return `${metres.toLocaleString('en-IN')} m`;
  }
  const feet = storedUnit === 'ft' ? Math.round(raw) : metresToExactFeet(raw);
  return `${feet.toLocaleString('en-IN')} ft`;
}

/** Highest confirmed day altitude in metres (preserving exact typed metres when entered in `m`). */
export function highestConfirmedDayM(days: ItineraryDayDraft[]): number | null {
  let bestFt = -1;
  let bestM: number | null = null;
  for (const day of days) {
    const ft = computeDayAltitudeFt(day);
    if (ft === null) continue;
    const m = computeDayAltitudeM(day);
    if (ft > bestFt && m !== null) {
      bestFt = ft;
      bestM = m;
    }
  }
  return bestM;
}

/** True when a waypoint's elevation (in metres) exceeds the day's confirmed altitude. */
export function waypointExceedsDayAltitude(
  day: Pick<ItineraryDayDraft, 'altitudeText' | 'altitudeUnit'>,
  waypointElevationText: string,
): boolean {
  const wpText = waypointElevationText.trim();
  if (wpText === '') return false;
  const wpM = Number(wpText);
  if (!Number.isFinite(wpM)) return false;
  const dayText = day.altitudeText.trim();
  if (dayText === '') return false;
  const raw = Number(dayText);
  if (!Number.isFinite(raw) || raw < 0) return false;
  const unit = day.altitudeUnit ?? 'ft';
  if (unit === 'm') {
    return wpM > raw;
  }
  return wpM > raw / FEET_PER_METRE;
}

/** Check whether a day draft has a "No meals" choice alongside other meals. */
export function hasMealsConflict(meals: string[]): boolean {
  if (meals.length < 2) return false;
  return meals.some((meal) => /^no\s+meals?$/i.test(meal.trim()));
}

/** Create a brand new empty day draft with a unique stable `draftId`. */
export function createEmptyItineraryDay(): ItineraryDayDraft {
  return {
    draftId: createDayDraftId('day'),
    title: '',
    description: '',
    altitudeText: '',
    altitudeUnit: 'ft',
    distanceText: '',
    stay: '',
    meals: [],
  };
}

/** Deep-copy a day draft with new stable IDs for the day and its waypoints. */
export function duplicateDayDraft(source: ItineraryDayDraft): ItineraryDayDraft {
  return {
    ...source,
    draftId: createDayDraftId('day'),
    meals: [...source.meals],
    start: source.start ? { ...source.start } : source.start,
    end: source.end ? { ...source.end } : source.end,
    highestPoint: source.highestPoint ? { ...source.highestPoint } : source.highestPoint,
    waypoints: source.waypoints
      ? source.waypoints.map((wp) => ({ ...wp, draftId: createDayDraftId('wp') }))
      : undefined,
    terrain: source.terrain ? [...source.terrain] : undefined,
    transport: source.transport ? [...source.transport] : undefined,
    presentKeys: source.presentKeys ? [...source.presentKeys] : undefined,
    extra: source.extra ? { ...source.extra } : undefined,
  };
}

export function toItineraryDrafts(days: ItineraryDay[]): ItineraryDayDraft[] {
  return days.map((d) => {
    const rawObj = d as unknown as Record<string, unknown>;
    const presentKeys: OptionalNewDayKey[] = [];
    for (const key of OPTIONAL_NEW_DAY_KEYS) {
      if (Object.prototype.hasOwnProperty.call(rawObj, key)) {
        presentKeys.push(key);
      }
    }
    const extra: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawObj)) {
      if (!KNOWN_DAY_KEYS.has(k)) {
        extra[k] = v;
      }
    }
    const draft: ItineraryDayDraft = {
      draftId: createDayDraftId('day'),
      title: d.title,
      description: d.description,
      altitudeText: d.altitudeFt != null ? String(d.altitudeFt) : '',
      altitudeUnit: 'ft',
      ...(d.routePin ? { routeCoordinates: `${d.routePin.latitude}, ${d.routePin.longitude}` } : {}),
      distanceText: d.distanceKm != null ? String(d.distanceKm) : '',
      stay: d.stay ?? '',
      meals: d.meals ? [...d.meals] : [],
      ...(presentKeys.length > 0 ? { presentKeys } : {}),
      ...(Object.keys(extra).length > 0 ? { extra } : {}),
    };
    if (d.start !== undefined) draft.start = toDayPlaceDraft(d.start);
    if (d.end !== undefined) draft.end = toDayPlaceDraft(d.end);
    if (d.highestPoint !== undefined) draft.highestPoint = toDayPlaceDraft(d.highestPoint);
    if (d.waypoints !== undefined) {
      draft.waypoints = (d.waypoints ?? []).map((wp) => toDayPlaceDraft(wp, true)!);
    }
    if (d.durationHours !== undefined) {
      draft.durationText = d.durationHours != null ? String(d.durationHours) : '';
    }
    if (d.terrain !== undefined) draft.terrain = [...(d.terrain ?? [])];
    if (d.transport !== undefined) draft.transport = [...(d.transport ?? [])];
    if (d.notes !== undefined) draft.notes = d.notes ?? '';
    return draft;
  });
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

function parseDayPlace(
  draft: DayPlaceDraft | null | undefined,
  dayNum: number,
  label: string,
): { ok: true; value: DayPlace | null } | { ok: false; error: string } {
  if (!draft) return { ok: true, value: null };
  const name = draft.name.trim();
  if (!name) return { ok: true, value: null };
  if (name.length > 150) {
    return { ok: false, error: `Day ${dayNum} ${label} name must be 150 characters or fewer.` };
  }
  const elevText = draft.elevationText.trim();
  let elevationM: number | null = null;
  if (elevText !== '') {
    const parsed = Number(elevText);
    if (
      !Number.isInteger(parsed) ||
      parsed < MIN_DAY_ELEVATION_M ||
      parsed > MAX_DAY_ELEVATION_M
    ) {
      return {
        ok: false,
        error: `Day ${dayNum} ${label} elevation must be a whole number of metres from ${MIN_DAY_ELEVATION_M} to ${MAX_DAY_ELEVATION_M.toLocaleString('en-IN')}.`,
      };
    }
    elevationM = parsed;
  }
  const place: DayPlace = { name };
  if (elevationM !== null) place.elevationM = elevationM;
  if (draft.locationId) place.locationId = draft.locationId;
  return { ok: true, value: place };
}

/**
 * Turn the admin rows into the API payload. Rows with no title, description or
 * altitude are dropped; days are renumbered in order. Blank figures are sent as null.
 * Old days without new optional fields do not gain empty keys, and unknown keys are preserved.
 */
export function parseItineraryDrafts(drafts: ItineraryDayDraft[]): ParseResult {
  const kept = drafts.filter((d) => !isDayEmpty(d));
  const value: ItineraryDay[] = [];
  for (const [index, d] of kept.entries()) {
    const day = index + 1;
    const altitudeText = d.altitudeText.trim();
    const distanceText = d.distanceText.trim();
    const unit = d.altitudeUnit ?? 'ft';
    let altitudeFt: number | null = null;
    if (altitudeText !== '') {
      const rawAlt = Number(altitudeText);
      if (unit === 'ft') {
        if (!Number.isInteger(rawAlt) || rawAlt < 0 || rawAlt > MAX_DAY_ALTITUDE_FT) {
          return {
            ok: false,
            error: `Day ${day} altitude must be a whole number of feet from 0 to ${MAX_DAY_ALTITUDE_FT.toLocaleString('en-IN')}.`,
          };
        }
        altitudeFt = rawAlt;
      } else {
        if (!Number.isFinite(rawAlt) || rawAlt < 0) {
          return {
            ok: false,
            error: `Day ${day} altitude must be a valid height in metres from 0 to ${MAX_DAY_ALTITUDE_M.toLocaleString('en-IN')}.`,
          };
        }
        const converted = metresToExactFeet(rawAlt);
        if (converted < 0 || converted > MAX_DAY_ALTITUDE_FT) {
          return {
            ok: false,
            error: `Day ${day} altitude must be a valid height in metres from 0 to ${MAX_DAY_ALTITUDE_M.toLocaleString('en-IN')}.`,
          };
        }
        altitudeFt = converted;
      }
    }
    const distanceKm = distanceText === '' ? null : Number(distanceText);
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
    const mealsRes = cleanMealsList(d.meals);
    if (!mealsRes.ok) {
      return { ok: false, error: `Day ${day}: ${mealsRes.error}` };
    }

    const present = new Set(d.presentKeys ?? []);
    const payload: Record<string, unknown> = {
      ...(d.extra ?? {}),
      day,
      title: d.title.trim() || `Day ${day}`,
      description: d.description.trim(),
      altitudeFt,
      distanceKm,
      stay: stay || null,
      meals: mealsRes.value,
    };

    const startRes = parseDayPlace(d.start, day, 'start');
    if (!startRes.ok) return startRes;
    if (present.has('start') || startRes.value !== null) {
      payload.start = startRes.value;
    }

    const endRes = parseDayPlace(d.end, day, 'end');
    if (!endRes.ok) return endRes;
    if (present.has('end') || endRes.value !== null) {
      payload.end = endRes.value;
    }

    const highRes = parseDayPlace(d.highestPoint, day, 'highest point');
    if (!highRes.ok) return highRes;
    if (present.has('highestPoint') || highRes.value !== null) {
      payload.highestPoint = highRes.value;
    }

    const rawWaypoints = d.waypoints ?? [];
    const parsedWaypoints: DayPlace[] = [];
    for (const wp of rawWaypoints) {
      const wpRes = parseDayPlace(wp, day, 'waypoint');
      if (!wpRes.ok) return wpRes;
      if (wpRes.value !== null) parsedWaypoints.push(wpRes.value);
    }
    if (parsedWaypoints.length > MAX_DAY_WAYPOINTS) {
      return { ok: false, error: `Day ${day} may have at most ${MAX_DAY_WAYPOINTS} waypoints.` };
    }
    if (present.has('waypoints') || parsedWaypoints.length > 0) {
      payload.waypoints = parsedWaypoints;
    }

    const durationText = (d.durationText ?? '').trim();
    if (durationText !== '') {
      const hours = Number(durationText);
      if (!Number.isFinite(hours) || hours < 0 || hours > MAX_DAY_DURATION_HOURS) {
        return {
          ok: false,
          error: `Day ${day} duration must be from 0 to ${MAX_DAY_DURATION_HOURS} hours.`,
        };
      }
      payload.durationHours = hours;
    } else if (present.has('durationHours')) {
      payload.durationHours = null;
    }

    const terrainRes = cleanTagList(d.terrain ?? [], MAX_DAY_TERRAIN, 'terrain');
    if (!terrainRes.ok) {
      return { ok: false, error: `Day ${day}: ${terrainRes.error}` };
    }
    if (present.has('terrain') || terrainRes.value.length > 0) {
      payload.terrain = terrainRes.value;
    }

    const transportRes = cleanTagList(d.transport ?? [], MAX_DAY_TRANSPORT, 'transport');
    if (!transportRes.ok) {
      return { ok: false, error: `Day ${day}: ${transportRes.error}` };
    }
    if (present.has('transport') || transportRes.value.length > 0) {
      payload.transport = transportRes.value;
    }

    const notesText = (d.notes ?? '').trim().replace(/\s+/g, ' ');
    if (notesText.length > MAX_DAY_NOTES_LENGTH) {
      return {
        ok: false,
        error: `Day ${day} notes must be at most ${MAX_DAY_NOTES_LENGTH} characters.`,
      };
    }
    if (present.has('notes') || notesText !== '') {
      payload.notes = notesText || null;
    }

    if (d.routeCoordinates?.trim()) {
      const parts = d.routeCoordinates.split(',').map(s => s.trim());
      const [latitude, longitude] = parts.map(Number);
      if (parts.length !== 2 || !parts.every(s => /^-?\d+(?:\.\d+)?$/.test(s)) ||
          Math.abs(latitude) > 90 || Math.abs(longitude) > 180) {
        return { ok: false, error: `Day ${day} needs valid latitude, longitude or a blank route pin.` };
      }
      payload.routePin = { latitude, longitude };
    }
    value.push(payload as unknown as ItineraryDay);
  }
  return { ok: true, value };
}

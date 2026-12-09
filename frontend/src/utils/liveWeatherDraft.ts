import type { LiveWeather, TrailCondition } from '../types/landing';

type TextField = 'heading' | 'currentLabel' | 'forecastLabel' | 'trailLabel' | 'unavailableMessage';

/** Each label with its admin description and maximum length; none may be blank. */
export const LIVE_WEATHER_TEXT_FIELDS: [TextField, string, number][] = [
  ['heading', 'Card heading', 60],
  ['currentLabel', 'Current weather label', 40],
  ['forecastLabel', 'Forecast label', 40],
  ['trailLabel', 'Trail status label', 40],
  ['unavailableMessage', 'Message when weather is unavailable', 200],
];

/** Trail conditions in admin order, with how each is described in the editor. */
export const TRAIL_CONDITIONS: [TrailCondition, string][] = [
  ['CLEAR', 'Clear'],
  ['SNOW_COVERED', 'Snow covered'],
  ['MONSOON_LUSH', 'Monsoon lush'],
  ['PERMIT_LIMITED', 'Permit limited'],
];

export const MAX_CONDITION_LABEL_LENGTH = 40;

const collapse = (text: string) => text.split(/\s+/).filter(Boolean).join(' ');

type Result = { value: LiveWeather | null; error: null } | { value: null; error: string };

/** Trim the card text and check it against the API limits; `null` keeps the defaults. */
export function normalizeLiveWeather(value: LiveWeather | null | undefined): Result {
  if (!value) return { value: null, error: null };
  const next: LiveWeather = { ...value, conditionLabels: { ...value.conditionLabels } };
  for (const [field, description, max] of LIVE_WEATHER_TEXT_FIELDS) {
    const text = collapse(value[field]);
    if (!text) return { value: null, error: `${description} cannot be blank.` };
    if (text.length > max) {
      return { value: null, error: `${description} must be ${max} characters or fewer.` };
    }
    next[field] = text;
  }
  for (const [condition, description] of TRAIL_CONDITIONS) {
    const text = collapse(value.conditionLabels[condition] ?? '');
    if (!text) return { value: null, error: `The "${description}" label cannot be blank.` };
    if (text.length > MAX_CONDITION_LABEL_LENGTH) {
      return {
        value: null,
        error: `The "${description}" label must be ${MAX_CONDITION_LABEL_LENGTH} characters or fewer.`,
      };
    }
    next.conditionLabels[condition] = text;
  }
  return { value: next, error: null };
}

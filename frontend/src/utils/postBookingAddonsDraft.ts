import type { PostBookingAddons } from '../types/landing';

type TextField = 'heading' | 'payLabel' | 'successMessage' | 'description';

/** Each text field with its admin description, maximum length and whether it may be blank. */
export const ADDON_TEXT_FIELDS: [TextField, string, number, boolean][] = [
  ['heading', 'Panel heading', 60, false],
  ['description', 'Panel description', 300, true],
  ['payLabel', 'Pay button label', 40, false],
  ['successMessage', 'Message after the gear is added', 160, false],
];

type Result = { value: PostBookingAddons | null; error: null } | { value: null; error: string };

/** Trim the text and check it against the API limits; `null` keeps the defaults. */
export function normalizePostBookingAddons(value: PostBookingAddons | null | undefined): Result {
  if (!value) return { value: null, error: null };
  const next = { ...value };
  for (const [field, description, max, optional] of ADDON_TEXT_FIELDS) {
    const text =
      field === 'description'
        ? value[field].trim()
        : value[field].split(/\s+/).filter(Boolean).join(' ');
    if (!text && !optional) return { value: null, error: `${description} cannot be blank.` };
    if (text.length > max) {
      return { value: null, error: `${description} must be ${max} characters or fewer.` };
    }
    next[field] = text;
  }
  return { value: next, error: null };
}

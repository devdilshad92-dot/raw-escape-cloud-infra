import type { DepartureHub } from '../types/landing';

type TextField = Exclude<keyof DepartureHub, 'enabled'>;

/** Each text field with its admin description, maximum length and whether it may be blank. */
export const DEPARTURE_HUB_TEXT_FIELDS: [TextField, string, number, boolean][] = [
  ['countdownHeading', 'Countdown heading', 60, false],
  ['departedMessage', 'Message once the trek has started', 160, false],
  ['readinessHeading', 'Readiness heading', 60, false],
  ['paymentStepLabel', 'Payment step', 60, false],
  ['contactsStepLabel', 'Emergency contacts step', 60, false],
  ['packingStepLabel', 'Packing step', 60, false],
  ['calendarHeading', 'Calendar heading', 60, false],
  ['googleCalendarLabel', 'Google Calendar button', 40, false],
  ['icsLabel', 'Calendar file button', 40, false],
  ['contactsHeading', 'Emergency contacts heading', 60, false],
  ['contactsIntro', 'Emergency contacts introduction', 300, true],
  ['contactsSaveLabel', 'Save contacts button', 40, false],
  ['contactsSavedMessage', 'Message after saving contacts', 120, false],
];

type Result = { value: DepartureHub | null; error: null } | { value: null; error: string };

/** Trim the hub text and check it against the API limits; `null` keeps the defaults. */
export function normalizeDepartureHub(value: DepartureHub | null | undefined): Result {
  if (!value) return { value: null, error: null };
  const next: DepartureHub = { ...value };
  for (const [field, description, max, optional] of DEPARTURE_HUB_TEXT_FIELDS) {
    const text = optional ? value[field].trim() : value[field].split(/\s+/).filter(Boolean).join(' ');
    if (!text && !optional) return { value: null, error: `${description} cannot be blank.` };
    if (text.length > max) {
      return { value: null, error: `${description} must be ${max} characters or fewer.` };
    }
    next[field] = text;
  }
  return { value: next, error: null };
}

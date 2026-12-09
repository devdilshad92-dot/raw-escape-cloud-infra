import type { ComparisonField, ComparisonFieldKey, TrekComparison } from '../types/landing';

/** Every row the comparison table can show, with the admin-facing description. */
export const COMPARISON_FIELD_OPTIONS: [ComparisonFieldKey, string][] = [
  ['price', 'Price from'],
  ['duration', 'Duration'],
  ['difficulty', 'Difficulty'],
  ['region', 'Region'],
  ['location', 'Location'],
  ['max_altitude', 'Max altitude'],
  ['next_departure', 'Next departure'],
  ['upcoming_batches', 'Open batches'],
  ['vibe_badges', 'Vibe badges'],
];

export const MAX_COMPARE_LABEL_LENGTH = 30;
export const MAX_OPEN_LABEL_LENGTH = 40;
export const MAX_FIELD_LABEL_LENGTH = 40;

export function moveComparisonField(
  fields: ComparisonField[],
  index: number,
  delta: -1 | 1,
): ComparisonField[] {
  const target = index + delta;
  if (target < 0 || target >= fields.length) return fields;
  const next = [...fields];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

const clean = (label: string) => label.split(/\s+/).filter(Boolean).join(' ');

type Result = { value: TrekComparison | null; error: null } | { value: null; error: string };

/** Trim labels and check them against the API limits; `null` keeps the defaults. */
export function normalizeTrekComparison(value: TrekComparison | null | undefined): Result {
  if (!value) return { value: null, error: null };
  const compareLabel = clean(value.compareLabel);
  const openLabel = clean(value.openLabel);
  if (!compareLabel) return { value: null, error: 'The Compare button label cannot be blank.' };
  if (compareLabel.length > MAX_COMPARE_LABEL_LENGTH) {
    return {
      value: null,
      error: `The Compare button label must be ${MAX_COMPARE_LABEL_LENGTH} characters or fewer.`,
    };
  }
  if (!openLabel) return { value: null, error: 'The open-comparison label cannot be blank.' };
  if (openLabel.length > MAX_OPEN_LABEL_LENGTH) {
    return {
      value: null,
      error: `The open-comparison label must be ${MAX_OPEN_LABEL_LENGTH} characters or fewer.`,
    };
  }
  if (value.fields.length === 0) {
    return { value: null, error: 'The comparison table needs at least one row.' };
  }
  const fields: ComparisonField[] = [];
  for (const [index, field] of value.fields.entries()) {
    const label = clean(field.label);
    if (!label) return { value: null, error: `Comparison row ${index + 1} needs a label.` };
    if (label.length > MAX_FIELD_LABEL_LENGTH) {
      return {
        value: null,
        error: `Comparison row ${index + 1} label must be ${MAX_FIELD_LABEL_LENGTH} characters or fewer.`,
      };
    }
    fields.push({ key: field.key, label });
  }
  return {
    value: { ...value, compareLabel, openLabel, maxTrips: value.maxTrips >= 3 ? 3 : 2, fields },
    error: null,
  };
}

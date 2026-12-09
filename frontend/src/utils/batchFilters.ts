import type { TripBatchCardData } from '../types/landing';

export interface BatchFilters {
  /** `YYYY-MM`, or '' for any month. */
  month: string;
  region: string;
  difficulty: string;
}

export const NO_BATCH_FILTERS: BatchFilters = { month: '', region: '', difficulty: '' };

export interface FilterOption {
  value: string;
  label: string;
}

const MONTH_FORMAT = new Intl.DateTimeFormat('en-IN', {
  month: 'short',
  year: 'numeric',
  timeZone: 'UTC',
});
const DAY_FORMAT = new Intl.DateTimeFormat('en-IN', {
  day: 'numeric',
  month: 'short',
  timeZone: 'UTC',
});

const monthOf = (isoDate: string | null | undefined) => (isoDate ? isoDate.slice(0, 7) : '');

/** Months with at least one departure, in date order, e.g. `{2026-12, "Dec 2026"}`. */
export function monthOptions(batches: TripBatchCardData[]): FilterOption[] {
  const months = [...new Set(batches.map((b) => monthOf(b.startDate)).filter(Boolean))].sort();
  return months.map((value) => ({
    value,
    label: MONTH_FORMAT.format(new Date(`${value}-01T00:00:00Z`)),
  }));
}

/** Distinct non-empty values of a text field, alphabetically. */
export function valueOptions(
  batches: TripBatchCardData[],
  field: 'region' | 'difficulty',
): FilterOption[] {
  const values = [...new Set(batches.map((b) => b[field]?.trim()).filter(Boolean) as string[])];
  return values.sort((a, b) => a.localeCompare(b)).map((value) => ({ value, label: value }));
}

export function applyBatchFilters(
  batches: TripBatchCardData[],
  { month, region, difficulty }: BatchFilters,
): TripBatchCardData[] {
  return batches.filter(
    (b) =>
      (!month || monthOf(b.startDate) === month) &&
      (!region || b.region?.trim() === region) &&
      (!difficulty || b.difficulty?.trim() === difficulty),
  );
}

/** Short day label for date pills and badges, e.g. "14 Dec". */
export function formatDay(isoDate: string): string {
  const parsed = new Date(isoDate.length === 10 ? `${isoDate}T00:00:00Z` : isoDate);
  return Number.isNaN(parsed.getTime()) ? isoDate : DAY_FORMAT.format(parsed);
}

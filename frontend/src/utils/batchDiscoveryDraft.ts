import type { BatchDiscovery } from '../types/landing';

type Toggle = Extract<
  keyof BatchDiscovery,
  | 'showMonthFilter'
  | 'showRegionFilter'
  | 'showDifficultyFilter'
  | 'showCategoryPills'
  | 'showFreshnessBadge'
  | 'whatsappCtaEnabled'
>;
type LabelField = Extract<
  keyof BatchDiscovery,
  | 'monthFilterLabel'
  | 'regionFilterLabel'
  | 'difficultyFilterLabel'
  | 'anyOptionLabel'
  | 'freshnessLabel'
  | 'primaryCtaLabel'
  | 'whatsappCtaLabel'
>;

/** Each label field with its admin description and maximum length (mirrors the API). */
export const DISCOVERY_LABELS: [LabelField, string, number][] = [
  ['monthFilterLabel', 'Month filter label', 40],
  ['regionFilterLabel', 'Region filter label', 40],
  ['difficultyFilterLabel', 'Difficulty filter label', 40],
  ['anyOptionLabel', '"Any" option label', 40],
  ['freshnessLabel', 'Freshness badge text (the date follows it)', 60],
  ['primaryCtaLabel', 'Card main button label', 40],
  ['whatsappCtaLabel', 'Card WhatsApp button label', 40],
];

export const DISCOVERY_TOGGLES: [Toggle, string][] = [
  ['showMonthFilter', 'Month filter'],
  ['showRegionFilter', 'Region filter (uses each trip’s Region)'],
  ['showDifficultyFilter', 'Difficulty filter'],
  ['showCategoryPills', 'Category pills in the hero'],
  ['showFreshnessBadge', '"Batches updated" badge'],
  ['whatsappCtaEnabled', 'WhatsApp button on batch cards'],
];

export function normalizeBatchDiscovery(
  value: BatchDiscovery | null | undefined,
): { value: BatchDiscovery | null; error: string | null } {
  if (!value) return { value: null, error: null };
  const next = { ...value };
  for (const [field, description, max] of DISCOVERY_LABELS) {
    const label = value[field].split(/\s+/).filter(Boolean).join(' ');
    if (!label) return { value: null, error: `${description} cannot be blank.` };
    if (label.length > max) {
      return { value: null, error: `${description} must be ${max} characters or fewer.` };
    }
    next[field] = label;
  }
  if (value.fillingFastLabel !== undefined) {
    const label = value.fillingFastLabel.split(/\s+/).filter(Boolean).join(' ');
    if (!label) return { value: null, error: 'Scarcity badge text cannot be blank.' };
    if (label.length > 30) {
      return { value: null, error: 'Scarcity badge text must be 30 characters or fewer.' };
    }
    next.fillingFastLabel = label;
  }
  return { value: next, error: null };
}

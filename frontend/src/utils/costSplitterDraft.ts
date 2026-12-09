import type { CostSplitter } from '../types/landing';

type TextField = Exclude<keyof CostSplitter, 'enabled'>;

/** Each text field with its admin description, maximum length and whether it may be blank. */
export const COST_SPLITTER_TEXT_FIELDS: [TextField, string, number, boolean][] = [
  ['openLabel', 'Trek-page button label', 40, false],
  ['heading', 'Drawer heading', 60, false],
  ['intro', 'Introduction', 300, true],
  ['perPersonLabel', 'Per-person label', 40, false],
  ['copyLabel', 'Copy link button label', 40, false],
  ['copiedMessage', 'Message after copying', 120, false],
  ['whatsappLabel', 'WhatsApp button label', 40, false],
  ['shareIntro', 'WhatsApp message opening', 120, false],
  ['bookLabel', 'Book button label', 40, false],
  ['note', 'Note under the price', 200, true],
];

type Result = { value: CostSplitter | null; error: null } | { value: null; error: string };

/** Trim the drawer text and check it against the API limits; `null` keeps the defaults. */
export function normalizeCostSplitter(value: CostSplitter | null | undefined): Result {
  if (!value) return { value: null, error: null };
  const next: CostSplitter = { ...value };
  for (const [field, description, max, optional] of COST_SPLITTER_TEXT_FIELDS) {
    const text = optional ? value[field].trim() : value[field].split(/\s+/).filter(Boolean).join(' ');
    if (!text && !optional) return { value: null, error: `${description} cannot be blank.` };
    if (text.length > max) {
      return { value: null, error: `${description} must be ${max} characters or fewer.` };
    }
    next[field] = text;
  }
  return { value: next, error: null };
}

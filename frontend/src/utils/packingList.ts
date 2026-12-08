import type { PackingCategory } from '../types/landing';

/** Limits mirror `PackingCategorySchema` in `backend/app/schemas/public.py`. */
export const MAX_PACKING_GROUPS = 12;
export const MAX_PACKING_ITEMS = 40;
export const MAX_PACKING_ITEM_LENGTH = 120;
export const MAX_PACKING_CATEGORY_LENGTH = 60;

export type PackingListResult =
  | { ok: true; value: PackingCategory[] }
  | { ok: false; error: string };

/**
 * Admin text format: a line starting with `#` opens a category, other lines are its items.
 *
 *     # Clothing
 *     Fleece jacket
 *     # Documents
 *     Government ID
 */
export function parsePackingListText(text: string): PackingListResult {
  const groups: PackingCategory[] = [];
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    if (line.startsWith('#')) {
      const category = line.replace(/^#+/, '').trim();
      if (!category) return { ok: false, error: 'Each "#" line needs a category name.' };
      if (category.length > MAX_PACKING_CATEGORY_LENGTH) {
        return {
          ok: false,
          error: `Packing categories must be ${MAX_PACKING_CATEGORY_LENGTH} characters or fewer.`,
        };
      }
      groups.push({ category, items: [] });
      continue;
    }
    const current = groups[groups.length - 1];
    if (!current) {
      return { ok: false, error: 'Start the packing list with a "# Category" line.' };
    }
    if (line.length > MAX_PACKING_ITEM_LENGTH) {
      return {
        ok: false,
        error: `Packing items must be ${MAX_PACKING_ITEM_LENGTH} characters or fewer.`,
      };
    }
    current.items.push(line);
  }

  if (groups.length > MAX_PACKING_GROUPS) {
    return { ok: false, error: `Use at most ${MAX_PACKING_GROUPS} packing categories.` };
  }
  for (const group of groups) {
    if (group.items.length === 0) {
      return { ok: false, error: `Add at least one item under "${group.category}".` };
    }
    if (group.items.length > MAX_PACKING_ITEMS) {
      return {
        ok: false,
        error: `"${group.category}" has more than ${MAX_PACKING_ITEMS} items.`,
      };
    }
  }
  return { ok: true, value: groups };
}

export function packingListToText(groups: PackingCategory[] | undefined): string {
  return (groups ?? []).map((g) => [`# ${g.category}`, ...g.items].join('\n')).join('\n');
}

/** Stable key for an item's checked state, unique within one checklist. */
export function packingItemKey(category: string, item: string): string {
  return `${category}::${item}`;
}

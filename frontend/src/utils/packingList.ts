import type { PackingCategory } from '../types/landing';

/** Limits mirror `PackingCategorySchema` in `backend/app/schemas/public.py`. */
export const MAX_PACKING_GROUPS = 12;
export const MAX_PACKING_ITEMS = 40;
export const MAX_PACKING_ITEM_LENGTH = 120;
export const MAX_PACKING_CATEGORY_LENGTH = 60;

/** Mirrors `DEFAULT_PACKING_CATEGORY` in `backend/app/schemas/public.py`. */
export const DEFAULT_PACKING_CATEGORY = 'Essentials';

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
 *
 * Items before the first heading (including a plain list with no headings at all, the
 * older flat format) go into an "Essentials" group. A heading that repeats an earlier
 * category (case-insensitive) adds to that group instead of starting a second one.
 */
function sameCategory(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase();
}

/** Returns the existing group named `category`, or appends a new one. */
function openGroup(groups: PackingCategory[], category: string): PackingCategory {
  const existing = groups.find((g) => sameCategory(g.category, category));
  if (existing) return existing;
  const group = { category, items: [] as string[] };
  groups.push(group);
  return group;
}

export function parsePackingListText(text: string): PackingListResult {
  const groups: PackingCategory[] = [];
  let current: PackingCategory | undefined;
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
      current = openGroup(groups, category);
      continue;
    }
    if (!current) current = openGroup(groups, DEFAULT_PACKING_CATEGORY);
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

/**
 * Defensive read of a packing list from an API payload: plain strings (the older flat
 * format) are gathered into a leading "Essentials" group; malformed groups are dropped.
 */
export function normalizePackingList(raw: unknown): PackingCategory[] {
  if (!Array.isArray(raw)) return [];
  const loose = raw
    .filter((v): v is string => typeof v === 'string')
    .map((v) => v.trim())
    .filter(Boolean);
  const groups: PackingCategory[] = [];
  for (const value of raw) {
    if (typeof value !== 'object' || value === null) continue;
    const { category, items } = value as Partial<PackingCategory>;
    if (typeof category !== 'string' || !category.trim() || !Array.isArray(items)) continue;
    const clean = items
      .filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim())
      .filter(Boolean);
    if (clean.length === 0) continue;
    // Stored lists may repeat a category; show one group so keys and counts stay right.
    openGroup(groups, category.trim()).items.push(...clean);
  }
  if (loose.length === 0) return groups;
  const essentials = groups.find((g) => sameCategory(g.category, DEFAULT_PACKING_CATEGORY));
  if (essentials) {
    essentials.items = [...loose, ...essentials.items];
    return groups;
  }
  return [{ category: DEFAULT_PACKING_CATEGORY, items: loose }, ...groups];
}

/** Standard Trek Essentials groups offered as a one-click starting point in the admin. */
export const TREK_ESSENTIALS_CATEGORIES = ['Clothing', 'Footwear', 'Accessories', 'Documents'] as const;

/** Append a `# Category` heading for each Trek Essentials group the text does not have yet. */
export function addTrekEssentialsHeadings(text: string): string {
  const present = text
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.startsWith('#'))
    .map((line) => line.replace(/^#+/, '').trim().toLowerCase());
  const missing = TREK_ESSENTIALS_CATEGORIES.filter((c) => !present.includes(c.toLowerCase()));
  if (missing.length === 0) return text;
  const prefix = text.trim() ? `${text.replace(/\s+$/, '')}\n` : '';
  return prefix + missing.map((c) => `# ${c}`).join('\n') + '\n';
}

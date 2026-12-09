import type { GearItemInput } from '../types/admin';
import type { GearItem } from '../types/landing';

/** Mirrors `MAX_GEAR_ITEMS` and `GearItemInputSchema` in `backend/app/schemas/public.py`. */
export const MAX_GEAR_ITEMS = 20;

/** Editable rate-card row; amounts stay strings until saved. */
export interface GearDraft {
  /** Existing item id, kept so past bookings still match; absent for new rows. */
  id?: string;
  name: string;
  rentPriceInr: string;
  buyPriceInr: string;
  notes: string;
}

export const EMPTY_GEAR_DRAFT: GearDraft = { name: '', rentPriceInr: '', buyPriceInr: '', notes: '' };

export function toGearDrafts(items: GearItem[] | null | undefined): GearDraft[] {
  return (items ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    rentPriceInr: item.rentPriceInr != null ? String(item.rentPriceInr) : '',
    buyPriceInr: item.buyPriceInr != null ? String(item.buyPriceInr) : '',
    notes: item.notes ?? '',
  }));
}

type ParseResult = { ok: true; value: GearItemInput[] } | { ok: false; error: string };

/** Blank → null; otherwise a whole rupee amount of at least 1, or `undefined` if invalid. */
function optionalAmount(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed) || Number(trimmed) < 1) return undefined;
  return Number(trimmed);
}

/** Validate rate-card rows for saving; rows left completely blank are dropped. */
export function parseGearDrafts(drafts: GearDraft[]): ParseResult {
  const rows = drafts.filter((d) => [d.name, d.rentPriceInr, d.buyPriceInr, d.notes].some((f) => f.trim()));
  if (rows.length > MAX_GEAR_ITEMS) {
    return { ok: false, error: `A trip can list at most ${MAX_GEAR_ITEMS} gear items.` };
  }
  const value: GearItemInput[] = [];
  for (const [index, row] of rows.entries()) {
    const label = `Gear item ${index + 1}`;
    const name = row.name.trim();
    if (!name) return { ok: false, error: `${label} needs a name.` };
    if (name.length > 80) return { ok: false, error: `${label} name must be at most 80 characters.` };
    const rent = optionalAmount(row.rentPriceInr);
    const buy = optionalAmount(row.buyPriceInr);
    if (rent === undefined || buy === undefined) {
      return { ok: false, error: `${label} prices must be whole rupees of at least ₹1.` };
    }
    if (rent === null && buy === null) {
      return { ok: false, error: `${label} needs a rent price, a buy price, or both.` };
    }
    const notes = row.notes.trim();
    if (notes.length > 200) return { ok: false, error: `${label} notes must be at most 200 characters.` };
    value.push({
      ...(row.id ? { id: row.id } : {}),
      name,
      rentPriceInr: rent,
      buyPriceInr: buy,
      notes: notes || null,
    });
  }
  return { ok: true, value };
}

import type { TripPackageInput } from '../types/admin';
import type { TripPackage } from '../types/landing';

/** Mirrors `MAX_TRIP_PACKAGES` and `TripPackageInputSchema` in `backend/app/schemas/public.py`. */
export const MAX_TRIP_PACKAGES = 8;

/** Editable form row for one trip package; amounts stay strings until saved. */
export interface PackageDraft {
  /** Existing package id, kept so past bookings still match; absent for new rows. */
  id?: string;
  name: string;
  pickupLocation: string;
  priceInr: string;
  originalPriceInr: string;
  advanceAmountInr: string;
  notes: string;
}

export const EMPTY_PACKAGE_DRAFT: PackageDraft = {
  name: '',
  pickupLocation: '',
  priceInr: '',
  originalPriceInr: '',
  advanceAmountInr: '',
  notes: '',
};

export function toPackageDrafts(packages: TripPackage[] | null | undefined): PackageDraft[] {
  return (packages ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    pickupLocation: item.pickupLocation ?? '',
    priceInr: String(item.priceInr),
    originalPriceInr: item.originalPriceInr != null ? String(item.originalPriceInr) : '',
    advanceAmountInr: item.advanceAmountInr != null ? String(item.advanceAmountInr) : '',
    notes: item.notes ?? '',
  }));
}

type ParseResult = { ok: true; value: TripPackageInput[] } | { ok: false; error: string };

function wholeRupees(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  return Number(trimmed);
}

/** Validate package rows for saving; rows left completely blank are dropped. */
export function parsePackageDrafts(drafts: PackageDraft[]): ParseResult {
  const rows = drafts.filter((d) =>
    [d.name, d.pickupLocation, d.priceInr, d.originalPriceInr, d.advanceAmountInr, d.notes].some(
      (field) => field.trim(),
    ),
  );
  if (rows.length > MAX_TRIP_PACKAGES) {
    return { ok: false, error: `A trip can have at most ${MAX_TRIP_PACKAGES} packages.` };
  }
  const value: TripPackageInput[] = [];
  for (const [index, row] of rows.entries()) {
    const label = `Package ${index + 1}`;
    const name = row.name.trim();
    if (!name) return { ok: false, error: `${label} needs a name.` };
    if (name.length > 80) return { ok: false, error: `${label} name must be at most 80 characters.` };
    const price = wholeRupees(row.priceInr);
    if (price === null || price < 1) {
      return { ok: false, error: `${label} needs a per-seat price of at least ₹1 (whole rupees).` };
    }
    let original: number | null = null;
    if (row.originalPriceInr.trim()) {
      original = wholeRupees(row.originalPriceInr);
      if (original === null || original <= price) {
        return { ok: false, error: `${label} reference price must be more than its price.` };
      }
    }
    let advance: number | null = null;
    if (row.advanceAmountInr.trim()) {
      advance = wholeRupees(row.advanceAmountInr);
      if (advance === null || advance < 1 || advance >= price) {
        return { ok: false, error: `${label} advance must be at least ₹1 and less than its price.` };
      }
    }
    const pickup = row.pickupLocation.trim();
    const notes = row.notes.trim();
    if (pickup.length > 150) {
      return { ok: false, error: `${label} pickup location must be at most 150 characters.` };
    }
    if (notes.length > 300) return { ok: false, error: `${label} notes must be at most 300 characters.` };
    value.push({
      ...(row.id ? { id: row.id } : {}),
      name,
      pickupLocation: pickup || null,
      priceInr: price,
      originalPriceInr: original,
      advanceAmountInr: advance,
      notes: notes || null,
    });
  }
  return { ok: true, value };
}

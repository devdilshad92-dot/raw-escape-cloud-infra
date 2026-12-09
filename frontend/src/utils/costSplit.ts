import type { GearItem, GearMode } from '../types/landing';
import { MAX_GEAR_QUANTITY, gearKey, gearUnitPrice, type GearQuantities } from './gear';

/** Mirrors the largest group the trek page and checkout allow. */
export const MAX_SPLIT_TRAVELLERS = 20;

/** Group size from a share link, clamped to 1–20; null when absent or not a number. */
export function parseTravellersParam(raw: string | null): number | null {
  if (!raw || !/^\d+$/.test(raw.trim())) return null;
  return Math.min(MAX_SPLIT_TRAVELLERS, Math.max(1, Number(raw.trim())));
}

/**
 * Gear quantities from a `gear=itemId:RENT:2,itemId:BUY:1` link parameter. Lines for items
 * or modes the rate card does not offer, and malformed lines, are dropped.
 */
export function parseGearParam(
  raw: string | null,
  items: GearItem[] | null | undefined,
): GearQuantities {
  const quantities: GearQuantities = {};
  if (!raw) return quantities;
  const byId = new Map((items ?? []).map((item) => [item.id, item]));
  for (const part of raw.split(',')) {
    const [itemId, mode, qty] = part.split(':');
    const item = byId.get(itemId ?? '');
    if (!item || (mode !== 'RENT' && mode !== 'BUY') || !/^\d+$/.test(qty ?? '')) continue;
    if (gearUnitPrice(item, mode as GearMode) === null) continue;
    const quantity = Math.min(MAX_GEAR_QUANTITY, Number(qty));
    if (quantity > 0) quantities[gearKey(itemId, mode as GearMode)] = quantity;
  }
  return quantities;
}

/** The `gear` link parameter for the chosen quantities, or null when nothing is chosen. */
export function gearParam(quantities: GearQuantities): string | null {
  const parts = Object.entries(quantities)
    .filter(([, quantity]) => quantity > 0)
    .map(([key, quantity]) => `${key}:${quantity}`);
  return parts.length > 0 ? parts.join(',') : null;
}

export interface QuoteLinkParams {
  batchId?: string | null;
  packageId?: string | null;
  travellers: number;
  gear: GearQuantities;
}

/** Query string shared by the quote link and the checkout link (without the leading "?"). */
export function quoteQuery({ batchId, packageId, travellers, gear }: QuoteLinkParams): URLSearchParams {
  const params = new URLSearchParams();
  if (batchId) params.set('batch', batchId);
  if (packageId) params.set('package', packageId);
  params.set('travellers', String(travellers));
  const gearValue = gearParam(gear);
  if (gearValue) params.set('gear', gearValue);
  return params;
}

/** Absolute trek-page link that reopens the splitter with the same choices. */
export function shareQuoteUrl(origin: string, slug: string, params: QuoteLinkParams): string {
  const query = quoteQuery(params);
  query.set('split', '1');
  return `${origin}/destinations/${encodeURIComponent(slug)}?${query.toString()}`;
}

/** Checkout link carrying the group size, package and gear. */
export function groupCheckoutPath(batchId: string, params: Omit<QuoteLinkParams, 'batchId'>): string {
  const query = new URLSearchParams();
  if (params.packageId) query.set('package', params.packageId);
  if (params.travellers > 1) query.set('seats', String(params.travellers));
  const gearValue = gearParam(params.gear);
  if (gearValue) query.set('gear', gearValue);
  const text = query.toString();
  return text ? `/book/${batchId}?${text}` : `/book/${batchId}`;
}

/**
 * Split a whole-rupee total between people. `each` is the lower share; `extraCount` people
 * pay ₹1 more so the shares add up exactly to the total.
 */
export function splitAmount(totalInr: number, people: number): { each: number; extraCount: number } {
  const count = Math.max(1, Math.floor(people));
  const each = Math.floor(totalInr / count);
  return { each, extraCount: totalInr - each * count };
}

import type { GearAddon, GearSelection } from '../types/booking';
import type { GearItem, GearMode } from '../types/landing';

/** Mirrors `MAX_GEAR_QUANTITY` in `backend/app/schemas/public.py`. */
export const MAX_GEAR_QUANTITY = 20;

/** Quantities chosen at checkout, keyed by `gearKey(itemId, mode)`. */
export type GearQuantities = Record<string, number>;

export function gearKey(itemId: string, mode: GearMode): string {
  return `${itemId}:${mode}`;
}

export function gearModeLabel(mode: GearMode): string {
  return mode === 'RENT' ? 'Rent' : 'Buy';
}

export function gearUnitPrice(item: GearItem, mode: GearMode): number | null {
  return (mode === 'RENT' ? item.rentPriceInr : item.buyPriceInr) ?? null;
}

/** Request lines for the chosen quantities, in rate-card order; items not offered are skipped. */
export function gearSelections(items: GearItem[] | null | undefined, quantities: GearQuantities): GearSelection[] {
  const selections: GearSelection[] = [];
  for (const item of items ?? []) {
    for (const mode of ['RENT', 'BUY'] as const) {
      const quantity = quantities[gearKey(item.id, mode)] ?? 0;
      if (quantity > 0 && gearUnitPrice(item, mode) !== null) {
        selections.push({ itemId: item.id, mode, quantity });
      }
    }
  }
  return selections;
}

/** Local estimate of add-on lines, shown until the server quote arrives. */
export function estimateGearAddons(
  items: GearItem[] | null | undefined,
  selections: GearSelection[],
): GearAddon[] {
  const byId = new Map((items ?? []).map((item) => [item.id, item]));
  return selections.flatMap((selection) => {
    const item = byId.get(selection.itemId);
    const unit = item ? gearUnitPrice(item, selection.mode) : null;
    if (!item || unit === null) return [];
    return [{ ...selection, name: item.name, unitPriceInr: unit, lineTotalInr: unit * selection.quantity }];
  });
}

export function addonsTotal(lines: GearAddon[]): number {
  return lines.reduce((sum, line) => sum + line.lineTotalInr, 0);
}

/** e.g. "Rent 2 × Trekking poles". */
export function describeGearLine(line: Pick<GearAddon, 'mode' | 'quantity' | 'name'>): string {
  return `${gearModeLabel(line.mode)} ${line.quantity} × ${line.name}`;
}

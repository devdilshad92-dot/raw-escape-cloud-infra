import type { BatchAvailability, TripPackage, TripSummary } from '../types/landing';
import { formatInr } from './tripPackages';

/**
 * Per-seat advance for a booking choice, mirroring `resolve_seat_pricing` in
 * `backend/app/services/pricing.py`: the package's deposit, else the batch's, else the
 * trip-wide default. `null` when none is set or it is not below the per-seat price.
 */
export function effectiveAdvanceInr(
  {
    pkg,
    batch,
    trip,
  }: {
    pkg?: Pick<TripPackage, 'advanceAmountInr'> | null;
    batch?: Pick<BatchAvailability, 'advanceAmountInr'> | null;
    trip?: Pick<TripSummary, 'advanceAmountInr'> | null;
  },
  unitPriceInr: number,
): number | null {
  const advance = pkg?.advanceAmountInr || batch?.advanceAmountInr || trip?.advanceAmountInr || null;
  return advance && advance > 0 && advance < unitPriceInr ? advance : null;
}

/** e.g. "Reserve with ₹999 advance • Balance at camp". */
export function advancePillLabel(advanceInr: number): string {
  return `Reserve with ${formatInr(advanceInr)} advance • Balance at camp`;
}

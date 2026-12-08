export type GroupDiscountResult =
  | { ok: true; minSeats: number | null; percent: number | null }
  | { ok: false; error: string };

/**
 * Parse the admin trip form's optional group discount. Both blank clears it; otherwise
 * both are required (2–20 seats, 1–50%), mirroring `check_group_discount_pair` on the server.
 */
export function parseGroupDiscount(minSeatsRaw: string, percentRaw: string): GroupDiscountResult {
  const seats = minSeatsRaw.trim();
  const percent = percentRaw.trim();
  if (!seats && !percent) return { ok: true, minSeats: null, percent: null };
  if (!seats || !percent) {
    return {
      ok: false,
      error: 'Group discount needs both a minimum group size and a percentage, or neither.',
    };
  }
  const seatsValue = Number(seats);
  const percentValue = Number(percent);
  if (!Number.isInteger(seatsValue) || seatsValue < 2 || seatsValue > 20) {
    return { ok: false, error: 'Group discount minimum group size must be 2–20 seats.' };
  }
  if (!Number.isInteger(percentValue) || percentValue < 1 || percentValue > 50) {
    return { ok: false, error: 'Group discount must be a whole percentage from 1 to 50.' };
  }
  return { ok: true, minSeats: seatsValue, percent: percentValue };
}

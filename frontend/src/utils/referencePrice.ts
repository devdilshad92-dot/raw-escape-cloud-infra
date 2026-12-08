export type ReferencePriceResult = { ok: true; value: number | null } | { ok: false; error: string };

/**
 * Parse the optional admin "reference (was) price" field.
 * Blank clears it; otherwise it must be a whole rupee amount above the active price,
 * mirroring the backend rule so admins get feedback before the request.
 */
export function parseReferencePrice(raw: string, activePriceInr: number): ReferencePriceResult {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };

  const value = Number(trimmed);
  if (!Number.isInteger(value) || value <= 0) {
    return { ok: false, error: 'Reference price must be a whole rupee amount above zero.' };
  }
  if (value <= activePriceInr) {
    return {
      ok: false,
      error: 'Reference price must be higher than the selling price, or left blank.',
    };
  }
  return { ok: true, value };
}

/**
 * Parse the optional per-seat advance deposit. Blank means no deposit; otherwise it must be
 * a whole rupee amount above zero and below the selling price (mirrors the backend rule).
 */
export function parseAdvanceDeposit(raw: string, activePriceInr: number): ReferencePriceResult {
  const trimmed = raw.trim();
  if (trimmed === '') return { ok: true, value: null };

  const value = Number(trimmed);
  if (!Number.isInteger(value) || value <= 0) {
    return { ok: false, error: 'Advance deposit must be a whole rupee amount above zero.' };
  }
  if (value >= activePriceInr) {
    return {
      ok: false,
      error: 'Advance deposit must be lower than the selling price, or left blank.',
    };
  }
  return { ok: true, value };
}

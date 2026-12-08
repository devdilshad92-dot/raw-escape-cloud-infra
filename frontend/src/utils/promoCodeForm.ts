import type {
  AdminPromoCode,
  AdminPromoCodeCreateInput,
  PromoDiscountType,
} from '../types/admin';

/** Mirrors `AdminPromoCodeCreateRequest` in `backend/app/schemas/promo_code.py`. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9][A-Z0-9_-]{2,31}$/;
export const MAX_PROMO_PERCENT = 90;

export interface PromoDraft {
  editingId: string | null;
  code: string;
  description: string;
  discountType: PromoDiscountType;
  discountValue: string;
  maxDiscountInr: string;
  minSeats: string;
  minSubtotalInr: string;
  /** `datetime-local` values in the admin's local time zone. */
  startsAt: string;
  endsAt: string;
  maxUses: string;
  maxUsesPerEmail: string;
  isActive: boolean;
  tripIds: string[];
}

export const EMPTY_PROMO_DRAFT: PromoDraft = {
  editingId: null,
  code: '',
  description: '',
  discountType: 'PERCENT',
  discountValue: '10',
  maxDiscountInr: '',
  minSeats: '1',
  minSubtotalInr: '',
  startsAt: '',
  endsAt: '',
  maxUses: '',
  maxUsesPerEmail: '',
  isActive: true,
  tripIds: [],
};

/** ISO timestamp → `datetime-local` value in the browser's time zone. */
export function isoToLocalInput(iso: string | null): string {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const offsetMs = date.getTimezoneOffset() * 60_000;
  return new Date(date.getTime() - offsetMs).toISOString().slice(0, 16);
}

/** `datetime-local` value (local time) → ISO timestamp in UTC. */
export function localInputToIso(value: string): string | null {
  if (!value) return null;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function draftFromPromo(promo: AdminPromoCode): PromoDraft {
  const text = (value: number | null) => (value == null ? '' : String(value));
  return {
    editingId: promo.id,
    code: promo.code,
    description: promo.description ?? '',
    discountType: promo.discountType,
    discountValue: String(promo.discountValue),
    maxDiscountInr: text(promo.maxDiscountInr),
    minSeats: String(promo.minSeats),
    minSubtotalInr: text(promo.minSubtotalInr),
    startsAt: isoToLocalInput(promo.startsAt),
    endsAt: isoToLocalInput(promo.endsAt),
    maxUses: text(promo.maxUses),
    maxUsesPerEmail: text(promo.maxUsesPerEmail),
    isActive: promo.isActive,
    tripIds: promo.tripIds,
  };
}

export type PromoDraftResult =
  | { ok: true; payload: AdminPromoCodeCreateInput }
  | { ok: false; error: string };

function optionalWhole(raw: string, label: string, min: number): number | null | string {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const value = Number(trimmed);
  if (!Number.isInteger(value) || value < min) return `${label} must be a whole number of ${min} or more.`;
  return value;
}

/** Validate the admin form and build the request body (the backend re-validates). */
export function buildPromoPayload(draft: PromoDraft): PromoDraftResult {
  const code = draft.code.trim().toUpperCase();
  if (!PROMO_CODE_PATTERN.test(code)) {
    return {
      ok: false,
      error: 'Code must be 3–32 letters, digits, hyphens or underscores, starting with a letter or digit.',
    };
  }

  const value = Number(draft.discountValue.trim());
  if (!Number.isInteger(value) || value < 1) {
    return { ok: false, error: 'Discount must be a whole number above zero.' };
  }
  if (draft.discountType === 'PERCENT' && value > MAX_PROMO_PERCENT) {
    return { ok: false, error: `Percentage discounts can be at most ${MAX_PROMO_PERCENT}%.` };
  }

  const fields = {
    maxDiscountInr: optionalWhole(draft.maxDiscountInr, 'Maximum discount', 1),
    minSubtotalInr: optionalWhole(draft.minSubtotalInr, 'Minimum booking amount', 0),
    maxUses: optionalWhole(draft.maxUses, 'Total uses', 1),
    maxUsesPerEmail: optionalWhole(draft.maxUsesPerEmail, 'Uses per email', 1),
  };
  for (const result of Object.values(fields)) {
    if (typeof result === 'string') return { ok: false, error: result };
  }
  if (draft.discountType === 'FLAT' && fields.maxDiscountInr !== null) {
    return { ok: false, error: 'A maximum discount only applies to percentage codes.' };
  }

  const minSeats = Number(draft.minSeats.trim() || '1');
  if (!Number.isInteger(minSeats) || minSeats < 1 || minSeats > 20) {
    return { ok: false, error: 'Minimum travellers must be 1–20.' };
  }

  const startsAt = localInputToIso(draft.startsAt);
  const endsAt = localInputToIso(draft.endsAt);
  if (startsAt && endsAt && endsAt <= startsAt) {
    return { ok: false, error: 'The end time must be after the start time.' };
  }

  return {
    ok: true,
    payload: {
      code,
      description: draft.description.trim() || null,
      discountType: draft.discountType,
      discountValue: value,
      maxDiscountInr: fields.maxDiscountInr as number | null,
      minSeats,
      minSubtotalInr: fields.minSubtotalInr as number | null,
      startsAt,
      endsAt,
      maxUses: fields.maxUses as number | null,
      maxUsesPerEmail: fields.maxUsesPerEmail as number | null,
      isActive: draft.isActive,
      tripIds: draft.tripIds,
    },
  };
}

export function describePromoDiscount(promo: Pick<AdminPromoCode, 'discountType' | 'discountValue' | 'maxDiscountInr'>): string {
  if (promo.discountType === 'FLAT') return `₹${promo.discountValue.toLocaleString('en-IN')} off`;
  const cap = promo.maxDiscountInr ? ` (max ₹${promo.maxDiscountInr.toLocaleString('en-IN')})` : '';
  return `${promo.discountValue}% off${cap}`;
}

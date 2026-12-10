import type {
  AdminBrochureRequest,
  BrochureSectionToggle,
  BrochureTemplateKey,
} from '../types/brochure';
import type { AdminTrip } from '../types/admin';
import { themeTemplateKey } from '../types/brochure';

/** Limits mirror `AdminBrochureRequest` in `backend/app/schemas/brochure.py`. */
export const BROCHURE_LIMITS = {
  maxPriceInr: 10_000_000,
  maxGroupSize: 500,
  maxPreparedFor: 120,
  maxNote: 1500,
  maxBatchDates: 12,
  maxBatchLabel: 60,
  maxCoverUrl: 500,
} as const;

export interface BrochureBatchDraft {
  key: number;
  startDate: string;
  endDate: string;
  label: string;
}

export interface BrochureFormState {
  template: BrochureTemplateKey;
  accentColorHex: string;
  coverImageUrl: string;
  preparedFor: string;
  customPriceInr: string;
  customOriginalPriceInr: string;
  groupSize: string;
  customNote: string;
  batchDates: BrochureBatchDraft[];
  toggles: Record<BrochureSectionToggle, boolean>;
}

export const BROCHURE_SECTION_TOGGLES: { key: BrochureSectionToggle; label: string }[] = [
  { key: 'showHighlights', label: 'Highlights ribbon' },
  { key: 'showItinerary', label: 'Day-by-day itinerary' },
  { key: 'showHotels', label: 'Hotels & stays' },
  { key: 'showInclusions', label: 'Inclusions & exclusions' },
  { key: 'showPricing', label: 'Price summary' },
  { key: 'showTerms', label: 'Terms & cancellation' },
  { key: 'showPickupPoints', label: 'Pickup points' },
  { key: 'showPackingList', label: 'Packing list' },
  { key: 'showBatches', label: 'Departure dates' },
  { key: 'showReviews', label: 'Traveller reviews' },
  { key: 'showTrustBadges', label: 'Trust badges' },
  { key: 'showBookingQr', label: 'Booking QR code' },
];

/** Start the studio from the trip's saved theme and brochure sections. */
export function initialBrochureForm(trip?: Pick<AdminTrip, 'brochureTheme' | 'brochureSections'>): BrochureFormState {
  const saved = trip?.brochureSections;
  return {
    template: themeTemplateKey(trip?.brochureTheme),
    accentColorHex: '',
    coverImageUrl: '',
    preparedFor: '',
    customPriceInr: '',
    customOriginalPriceInr: '',
    groupSize: '',
    customNote: '',
    batchDates: [],
    toggles: {
      showHighlights: saved?.highlights ?? true,
      showItinerary: saved?.itinerary ?? true,
      showHotels: saved?.hotels ?? true,
      showInclusions: saved?.inclusionsExclusions ?? true,
      showPricing: saved?.pricingAndQr ?? true,
      showTerms: saved?.termsAndCancellation ?? true,
      showPickupPoints: true,
      showPackingList: saved?.packingList ?? false,
      showBatches: true,
      showReviews: true,
      showTrustBadges: true,
      showBookingQr: saved?.pricingAndQr ?? true,
    },
  };
}

export type BrochureFormResult =
  | { ok: true; request: AdminBrochureRequest }
  | { ok: false; errors: Partial<Record<string, string>> };

function parseWholeNumber(value: string): number | null | 'invalid' {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (!/^\d+$/.test(trimmed)) return 'invalid';
  return Number(trimmed);
}

/**
 * Validate the studio form and build the request body. The backend re-validates everything;
 * this only gives admins immediate feedback and avoids pointless preview requests.
 */
export function buildBrochureRequest(form: BrochureFormState): BrochureFormResult {
  const errors: Partial<Record<string, string>> = {};
  const request: AdminBrochureRequest = { template: form.template, ...form.toggles };

  const accent = form.accentColorHex.trim();
  if (accent) {
    if (/^#[0-9A-Fa-f]{6}$/.test(accent)) request.accentColorHex = accent.toUpperCase();
    else errors.accentColorHex = 'Use a hex colour such as #B8935A.';
  }

  const cover = form.coverImageUrl.trim();
  if (cover) {
    if (!/^https:\/\/[^\s/]+\/?\S*$/i.test(cover)) errors.coverImageUrl = 'Use an https:// image URL.';
    else if (cover.length > BROCHURE_LIMITS.maxCoverUrl) errors.coverImageUrl = 'URL is too long.';
    else request.coverImageUrl = cover;
  }

  const preparedFor = form.preparedFor.trim();
  if (preparedFor) {
    if (preparedFor.length > BROCHURE_LIMITS.maxPreparedFor) {
      errors.preparedFor = `Keep it under ${BROCHURE_LIMITS.maxPreparedFor} characters.`;
    } else request.preparedFor = preparedFor;
  }

  const price = parseWholeNumber(form.customPriceInr);
  const original = parseWholeNumber(form.customOriginalPriceInr);
  if (price === 'invalid' || (typeof price === 'number' && price > BROCHURE_LIMITS.maxPriceInr)) {
    errors.customPriceInr = 'Enter a whole rupee amount.';
  } else if (price !== null) request.customPriceInr = price;

  if (original === 'invalid' || (typeof original === 'number' && original > BROCHURE_LIMITS.maxPriceInr)) {
    errors.customOriginalPriceInr = 'Enter a whole rupee amount.';
  } else if (original !== null) {
    if (typeof price !== 'number') errors.customOriginalPriceInr = 'Set a quoted price first.';
    else if (original <= price) errors.customOriginalPriceInr = 'Must be higher than the quoted price.';
    else request.customOriginalPriceInr = original;
  }

  const group = parseWholeNumber(form.groupSize);
  if (group === 'invalid' || group === 0 || (typeof group === 'number' && group > BROCHURE_LIMITS.maxGroupSize)) {
    errors.groupSize = `Enter 1–${BROCHURE_LIMITS.maxGroupSize} travellers.`;
  } else if (group !== null) request.groupSize = group;

  const note = form.customNote.trim();
  if (note) {
    if (note.length > BROCHURE_LIMITS.maxNote) errors.customNote = `Keep it under ${BROCHURE_LIMITS.maxNote} characters.`;
    else request.customNote = note;
  }

  const dates = form.batchDates.filter((d) => d.startDate || d.endDate || d.label.trim());
  if (dates.length > 0) {
    const invalid = dates.find((d) => !d.startDate || !d.endDate || d.endDate < d.startDate);
    if (invalid) errors.batchDates = 'Each departure needs a start date and an end date on or after it.';
    else if (dates.length > BROCHURE_LIMITS.maxBatchDates) errors.batchDates = 'Too many departures.';
    else {
      request.customBatchDates = dates.map((d) => ({
        startDate: d.startDate,
        endDate: d.endDate,
        ...(d.label.trim() ? { label: d.label.trim().slice(0, BROCHURE_LIMITS.maxBatchLabel) } : {}),
      }));
    }
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, request };
}

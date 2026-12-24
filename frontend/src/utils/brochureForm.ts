import type {
  AdminBrochureRequest,
  BrochureAudience,
  BrochureCoverLayout,
  BrochureExportProfile,
  BrochureSectionKey,
  BrochureSectionToggle,
  BrochureTemplateKey,
  FocalPoint,
  ItineraryDensity,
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
  maxCoverCopy: 200,
  maxWatermarkOpacity: 0.3,
} as const;

export interface BrochureBatchDraft {
  key: number;
  startDate: string;
  endDate: string;
  label: string;
}

export interface BrochurePriceTierDraft {
  key: number;
  minPeople: string;
  priceInr: string;
}

export const MAX_PRICE_TIERS = 6;

export const BROCHURE_AUDIENCES: { value: BrochureAudience; label: string }[] = [
  { value: 'retail', label: 'Individual travellers' },
  { value: 'college', label: 'College' },
  { value: 'corporate', label: 'Company' },
  { value: 'private', label: 'Private group' },
];

/** A group's brochure starts without public dates, whose seats and prices are not theirs. */
export function withAudience(
  form: BrochureFormState,
  audience: BrochureAudience,
): BrochureFormState {
  const wasGroup = form.audience !== 'retail';
  const isGroup = audience !== 'retail';
  return {
    ...form,
    audience,
    toggles: wasGroup === isGroup ? form.toggles : { ...form.toggles, showBatches: !isGroup },
  };
}

export interface BrochureFormState {
  template: BrochureTemplateKey;
  coverLayout: BrochureCoverLayout;
  exportProfile: BrochureExportProfile;
  /** Cover copy overrides; blank uses the trip's saved tagline and route. */
  coverTagline: string;
  routeLabel: string;
  showWatermark: boolean;
  /** null uses the site-wide watermark opacity. */
  watermarkOpacity: number | null;
  /** YYYY-MM-DD; printed as "Valid until" on the quotation. */
  quoteValidUntil: string;
  accentColorHex: string;
  coverImageUrl: string;
  /** null uses the focal point saved in the media library. */
  coverFocalPoint: FocalPoint | null;
  itineraryDensity: ItineraryDensity;
  preparedFor: string;
  customPriceInr: string;
  customOriginalPriceInr: string;
  groupSize: string;
  audience: BrochureAudience;
  clientLogoUrl: string;
  priceTiers: BrochurePriceTierDraft[];
  customNote: string;
  batchDates: BrochureBatchDraft[];
  toggles: Record<BrochureSectionToggle, boolean>;
  /** Signature page order; always lists every section. */
  sectionOrder: BrochureSectionKey[];
}

/** The seven saved-section pages first, then studio-only extras. */
export const BROCHURE_SECTION_TOGGLES: { key: BrochureSectionToggle; label: string }[] = [
  { key: 'showHighlights', label: 'Highlights ribbon' },
  { key: 'showItinerary', label: 'Day-by-day itinerary' },
  { key: 'showHotels', label: 'Hotels & stays' },
  { key: 'showInclusions', label: 'Inclusions & exclusions' },
  { key: 'showPackingList', label: 'Packing checklist' },
  { key: 'showPricing', label: 'Pricing card' },
  { key: 'showBookingQr', label: 'Booking QR code' },
  { key: 'showTerms', label: 'Terms & cancellation policy' },
  { key: 'showPickupPoints', label: 'Pickup points' },
  { key: 'showBatches', label: 'Departure dates' },
  { key: 'showReviews', label: 'Traveller reviews' },
  { key: 'showTrustBadges', label: 'Trust badges' },
];

/** Studio-only extras, shown under "More pages" after the seven saved sections. */
export const SAVED_SECTION_TOGGLE_COUNT = 8;

/** Default Signature order, mirrored from `DEFAULT_SECTION_ORDER` in the backend schema. */
export const SIGNATURE_SECTIONS: { key: BrochureSectionKey; label: string }[] = [
  { key: 'moments', label: 'Photo moments' },
  { key: 'itinerary', label: 'Itinerary' },
  { key: 'stays', label: 'Stays' },
  { key: 'inclusions', label: 'Inclusions and exclusions' },
  { key: 'investment', label: 'Price, dates and reviews' },
  { key: 'essentials', label: 'Pickup points and packing' },
  { key: 'terms', label: 'Terms and cancellation' },
];

export function completeSectionOrder(order?: BrochureSectionKey[]): BrochureSectionKey[] {
  const all = SIGNATURE_SECTIONS.map((section) => section.key);
  const chosen = (order ?? []).filter((key) => all.includes(key));
  return [...chosen, ...all.filter((key) => !chosen.includes(key))];
}

const isDefaultOrder = (order: BrochureSectionKey[]): boolean =>
  order.every((key, index) => key === SIGNATURE_SECTIONS[index].key);

/** Start the studio from the trip's saved theme and brochure sections. */
export function initialBrochureForm(
  trip?: Pick<AdminTrip, 'brochureTheme' | 'brochureSections' | 'brochureCoverLayout'>,
): BrochureFormState {
  const saved = trip?.brochureSections;
  return {
    template: themeTemplateKey(trip?.brochureTheme),
    coverLayout: trip?.brochureCoverLayout ?? 'EDITORIAL_COLLAGE',
    exportProfile: 'standard',
    coverTagline: '',
    routeLabel: '',
    showWatermark: true,
    watermarkOpacity: null,
    quoteValidUntil: '',
    accentColorHex: '',
    coverImageUrl: '',
    coverFocalPoint: null,
    itineraryDensity: 'auto',
    preparedFor: '',
    customPriceInr: '',
    customOriginalPriceInr: '',
    groupSize: '',
    audience: 'retail',
    clientLogoUrl: '',
    priceTiers: [],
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
    sectionOrder: completeSectionOrder(),
  };
}

/** Reopen saved work: what the draft names wins, everything else starts as for a new document. */
export function brochureFormFromRequest(
  trip: Parameters<typeof initialBrochureForm>[0],
  config: AdminBrochureRequest,
): BrochureFormState {
  const form = initialBrochureForm(trip);
  const toggles = { ...form.toggles };
  for (const { key } of BROCHURE_SECTION_TOGGLES) toggles[key] = config[key] ?? toggles[key];
  const text = (value: number | undefined): string => (value === undefined ? '' : String(value));
  return {
    ...form,
    template: config.template ?? form.template,
    coverLayout: config.coverLayout ?? form.coverLayout,
    exportProfile: config.exportProfile ?? form.exportProfile,
    coverTagline: config.coverTagline ?? '',
    routeLabel: config.routeLabel ?? '',
    showWatermark: config.showWatermark ?? true,
    watermarkOpacity: config.watermarkOpacity ?? null,
    quoteValidUntil: config.quoteValidUntil ?? '',
    accentColorHex: config.accentColorHex ?? '',
    coverImageUrl: config.coverImageUrl ?? '',
    coverFocalPoint: config.coverFocalPoint ?? null,
    itineraryDensity: config.itineraryDensity ?? 'auto',
    preparedFor: config.preparedFor ?? '',
    customPriceInr: text(config.customPriceInr),
    customOriginalPriceInr: text(config.customOriginalPriceInr),
    groupSize: text(config.groupSize),
    audience: config.audience ?? 'retail',
    clientLogoUrl: config.clientLogoUrl ?? '',
    priceTiers: (config.priceTiers ?? []).map((tier, index) => ({
      key: -1 - index,
      minPeople: String(tier.minPeople),
      priceInr: String(tier.priceInr),
    })),
    customNote: config.customNote ?? '',
    batchDates: (config.customBatchDates ?? []).map((row, index) => ({
      // Negative keys never meet the studio's own counter for added rows.
      key: -1 - index,
      startDate: row.startDate,
      endDate: row.endDate,
      label: row.label ?? '',
    })),
    toggles,
    sectionOrder: completeSectionOrder(config.sectionOrder),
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
  const request: AdminBrochureRequest = {
    template: form.template,
    coverLayout: form.coverLayout,
    exportProfile: form.exportProfile || 'standard',
    showWatermark: form.showWatermark,
    ...form.toggles,
  };
  if (form.coverFocalPoint) request.coverFocalPoint = form.coverFocalPoint;
  if (form.itineraryDensity && form.itineraryDensity !== 'auto') {
    request.itineraryDensity = form.itineraryDensity;
  }

  if (form.template === 'signature_editorial' && !isDefaultOrder(form.sectionOrder)) {
    request.sectionOrder = form.sectionOrder;
  }

  for (const field of ['coverTagline', 'routeLabel'] as const) {
    const text = form[field].replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (text.length > BROCHURE_LIMITS.maxCoverCopy) {
      errors[field] = `Keep it under ${BROCHURE_LIMITS.maxCoverCopy} characters.`;
    } else request[field] = text;
  }

  if (form.watermarkOpacity !== null) {
    const opacity = form.watermarkOpacity;
    if (!Number.isFinite(opacity) || opacity < 0 || opacity > BROCHURE_LIMITS.maxWatermarkOpacity) {
      errors.watermarkOpacity = 'Watermark opacity must be between 0% and 30%.';
    } else request.watermarkOpacity = Math.round(opacity * 100) / 100;
  }

  if (form.quoteValidUntil) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(form.quoteValidUntil)) {
      errors.quoteValidUntil = 'Pick a valid date.';
    } else request.quoteValidUntil = form.quoteValidUntil;
  }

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

  if (form.audience !== 'retail') request.audience = form.audience;

  const logo = form.clientLogoUrl.trim();
  if (logo) {
    if (!/^https:\/\/[^\s/]+\/?\S*$/i.test(logo)) {
      errors.clientLogoUrl = 'Use an https:// image URL.';
    } else if (logo.length > BROCHURE_LIMITS.maxCoverUrl) errors.clientLogoUrl = 'URL is too long.';
    else request.clientLogoUrl = logo;
  }

  const tierRows = form.priceTiers.filter((tier) => tier.minPeople.trim() || tier.priceInr.trim());
  if (tierRows.length > 0) {
    const tiers = tierRows.map((tier) => ({
      minPeople: parseWholeNumber(tier.minPeople),
      priceInr: parseWholeNumber(tier.priceInr),
    }));
    const valid = tiers.every(
      (tier) =>
        typeof tier.minPeople === 'number' &&
        tier.minPeople >= 1 &&
        tier.minPeople <= BROCHURE_LIMITS.maxGroupSize &&
        typeof tier.priceInr === 'number' &&
        tier.priceInr >= 1 &&
        tier.priceInr <= BROCHURE_LIMITS.maxPriceInr,
    );
    const sizes = tiers.map((tier) => Number(tier.minPeople));
    if (!valid) errors.priceTiers = 'Each group price needs a group size and a whole rupee amount.';
    else if (sizes.some((size, index) => index > 0 && size <= sizes[index - 1])) {
      errors.priceTiers = 'List group sizes from smallest to largest.';
    } else if (price !== null) {
      errors.priceTiers = 'Use either one quoted price or group prices, not both.';
    } else if (typeof group === 'number' && group < sizes[0]) {
      errors.priceTiers = 'The group is smaller than the first group price.';
    } else {
      request.priceTiers = tiers.map((tier) => ({
        minPeople: Number(tier.minPeople),
        priceInr: Number(tier.priceInr),
      }));
    }
  }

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

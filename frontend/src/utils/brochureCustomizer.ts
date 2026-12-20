import type { AdminTrip } from '../types/admin';
import type {
  AdminBrochureRequest,
  BrochureCoverLayout,
  BrochureSections,
  BrochureTheme,
  HighlightIcon,
  HotelDetail,
  HotelDisclosure,
  TripHighlight,
} from '../types/brochure';
import { BROCHURE_LIMITS } from './brochureForm';

/** Limits mirror `app/schemas/brochure.py`. */
export const CUSTOMIZER_LIMITS = {
  maxHighlights: 6,
  maxHighlightLabel: 40,
  maxHighlightValue: 60,
  maxHotels: 12,
  maxHotelNights: 30,
  maxHotelCity: 80,
  maxHotelName: 120,
  maxRoomBasis: 80,
  maxHotelCategory: 60,
  maxMealPlan: 60,
  maxAmenities: 8,
  maxAmenity: 40,
  maxHotelDescription: 300,
  maxHotelTime: 20,
  maxRouteLabel: 200,
  maxTagline: 200,
} as const;

export const DEFAULT_BROCHURE_SECTIONS: BrochureSections = {
  highlights: true,
  itinerary: true,
  hotels: true,
  inclusionsExclusions: true,
  packingList: false,
  pricingAndQr: true,
  termsAndCancellation: true,
};

export const BROCHURE_SECTION_LABELS: { key: keyof BrochureSections; label: string }[] = [
  { key: 'highlights', label: 'Highlights ribbon' },
  { key: 'itinerary', label: 'Day-by-day itinerary' },
  { key: 'hotels', label: 'Hotels & stays' },
  { key: 'inclusionsExclusions', label: 'Inclusions & exclusions' },
  { key: 'packingList', label: 'Packing checklist' },
  { key: 'pricingAndQr', label: 'Pricing & booking QR' },
  { key: 'termsAndCancellation', label: 'Terms & cancellation policy' },
];

export interface HighlightDraft {
  icon: HighlightIcon;
  label: string;
  value: string;
}

export interface HotelDraft {
  city: string;
  nightsText: string;
  propertyName: string;
  roomBasis: string;
  disclosure: HotelDisclosure;
  displayName: string;
  propertyCategory: string;
  mealPlan: string;
  /** Comma separated while editing. */
  amenitiesText: string;
  description: string;
  imageUrl: string;
  checkIn: string;
  checkOut: string;
}

export const HOTEL_DISCLOSURES: { value: HotelDisclosure; label: string }[] = [
  { value: 'CATEGORY_ONLY', label: 'Category only (no name)' },
  { value: 'INDICATIVE', label: 'Name it as indicative' },
  { value: 'CONFIRMED', label: 'Confirmed stay' },
];

export interface BrochureCustomizerDraft {
  theme: BrochureTheme;
  coverLayout: BrochureCoverLayout;
  routeLabel: string;
  tagline: string;
  highlights: HighlightDraft[];
  hotels: HotelDraft[];
  sections: BrochureSections;
}

export const EMPTY_HIGHLIGHT: HighlightDraft = { icon: 'mountain', label: '', value: '' };
export const EMPTY_HOTEL: HotelDraft = {
  city: '',
  nightsText: '1',
  propertyName: '',
  roomBasis: '',
  disclosure: 'CATEGORY_ONLY',
  displayName: '',
  propertyCategory: '',
  mealPlan: '',
  amenitiesText: '',
  description: '',
  imageUrl: '',
  checkIn: '',
  checkOut: '',
};

export const EMPTY_BROCHURE_DRAFT: BrochureCustomizerDraft = {
  theme: 'EMERALD_EXPEDITION',
  coverLayout: 'EDITORIAL_COLLAGE',
  routeLabel: '',
  tagline: '',
  highlights: [],
  hotels: [],
  sections: { ...DEFAULT_BROCHURE_SECTIONS },
};

export function toBrochureDraft(trip: AdminTrip): BrochureCustomizerDraft {
  return {
    theme: trip.brochureTheme ?? 'EMERALD_EXPEDITION',
    coverLayout: trip.brochureCoverLayout ?? 'EDITORIAL_COLLAGE',
    routeLabel: trip.routeLabel ?? '',
    tagline: trip.brochureTagline ?? '',
    highlights: (trip.tripHighlights ?? []).map((h) => ({ ...h })),
    hotels: (trip.hotelDetails ?? []).map((h) => ({
      city: h.city,
      nightsText: String(h.nights),
      propertyName: h.propertyName,
      roomBasis: h.roomBasis ?? '',
      disclosure: h.disclosure ?? 'CATEGORY_ONLY',
      displayName: h.displayName ?? '',
      propertyCategory: h.propertyCategory ?? '',
      mealPlan: h.mealPlan ?? '',
      amenitiesText: (h.amenities ?? []).join(', '),
      description: h.description ?? '',
      imageUrl: h.imageUrl ?? '',
      checkIn: h.checkIn ?? '',
      checkOut: h.checkOut ?? '',
    })),
    sections: { ...DEFAULT_BROCHURE_SECTIONS, ...(trip.brochureSections ?? {}) },
  };
}

export interface BrochurePayload {
  brochureTheme: BrochureTheme;
  brochureCoverLayout: BrochureCoverLayout;
  routeLabel: string | null;
  brochureTagline: string | null;
  tripHighlights: TripHighlight[];
  hotelDetails: HotelDetail[];
  brochureSections: BrochureSections;
}

type Result<T> = { ok: true; value: T } | { ok: false; error: string };

/** Validate the customizer and build the trip payload; fully blank rows are dropped. */
export function parseBrochureDraft(draft: BrochureCustomizerDraft): Result<BrochurePayload> {
  const L = CUSTOMIZER_LIMITS;
  const routeLabel = draft.routeLabel.trim();
  const tagline = draft.tagline.trim();
  if (routeLabel.length > L.maxRouteLabel) {
    return { ok: false, error: `The route label must be at most ${L.maxRouteLabel} characters.` };
  }
  if (tagline.length > L.maxTagline) {
    return { ok: false, error: `The brochure tagline must be at most ${L.maxTagline} characters.` };
  }

  const highlights: TripHighlight[] = [];
  for (const [index, row] of draft.highlights.entries()) {
    const label = row.label.trim();
    const value = row.value.trim();
    if (!label && !value) continue;
    if (!label || !value) {
      return { ok: false, error: `Highlight ${index + 1} needs both a label and a value.` };
    }
    if (label.length > L.maxHighlightLabel || value.length > L.maxHighlightValue) {
      return {
        ok: false,
        error: `Highlight ${index + 1}: keep the label under ${L.maxHighlightLabel} and the value under ${L.maxHighlightValue} characters.`,
      };
    }
    highlights.push({ icon: row.icon, label, value });
  }
  if (highlights.length > L.maxHighlights) {
    return { ok: false, error: `Add at most ${L.maxHighlights} highlights.` };
  }

  const hotels: HotelDetail[] = [];
  for (const [index, row] of draft.hotels.entries()) {
    const city = row.city.trim();
    const propertyName = row.propertyName.trim();
    const roomBasis = row.roomBasis.trim();
    const displayName = row.displayName.trim();
    const propertyCategory = row.propertyCategory.trim();
    const isBlank = !city && !propertyName && !roomBasis && !displayName && !propertyCategory;
    if (isBlank) continue;
    if (!city) return { ok: false, error: `Hotel ${index + 1} needs a city.` };
    if (row.disclosure !== 'CATEGORY_ONLY' && !displayName) {
      return {
        ok: false,
        error: `Hotel ${index + 1}: add the name customers may see, or choose category only.`,
      };
    }
    const amenities = row.amenitiesText
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean);
    if (amenities.length > L.maxAmenities || amenities.some((a) => a.length > L.maxAmenity)) {
      return {
        ok: false,
        error: `Hotel ${index + 1}: add at most ${L.maxAmenities} amenities of up to ${L.maxAmenity} characters.`,
      };
    }
    const imageUrl = row.imageUrl.trim();
    if (imageUrl && !/^(https:\/\/|\/(?!\/))\S+$/i.test(imageUrl)) {
      return { ok: false, error: `Hotel ${index + 1}: the photo must be an https:// address.` };
    }
    const nights = Number(row.nightsText.trim() || '0');
    if (!Number.isInteger(nights) || nights < 0 || nights > L.maxHotelNights) {
      return { ok: false, error: `Hotel ${index + 1}: nights must be a whole number from 0 to ${L.maxHotelNights}.` };
    }
    if (city.length > L.maxHotelCity || propertyName.length > L.maxHotelName || roomBasis.length > L.maxRoomBasis) {
      return { ok: false, error: `Hotel ${index + 1}: one of the fields is too long.` };
    }
    hotels.push({
      city,
      nights,
      propertyName,
      roomBasis,
      disclosure: row.disclosure,
      displayName,
      propertyCategory,
      mealPlan: row.mealPlan.trim(),
      amenities,
      description: row.description.trim(),
      imageUrl: imageUrl || null,
      checkIn: row.checkIn.trim(),
      checkOut: row.checkOut.trim(),
    });
  }
  if (hotels.length > L.maxHotels) {
    return { ok: false, error: `Add at most ${L.maxHotels} hotels.` };
  }

  return {
    ok: true,
    value: {
      brochureTheme: draft.theme,
      brochureCoverLayout: draft.coverLayout,
      routeLabel: routeLabel || null,
      brochureTagline: tagline || null,
      tripHighlights: highlights,
      hotelDetails: hotels,
      brochureSections: { ...draft.sections },
    },
  };
}

export interface ClientQuoteDraft {
  clientName: string;
  groupSize: string;
  customPriceInr: string;
  validUntil: string;
}

export const EMPTY_CLIENT_QUOTE: ClientQuoteDraft = {
  clientName: '',
  groupSize: '',
  customPriceInr: '',
  validUntil: '',
};

/** Validate the personalised quote form; the client name is required. */
export function buildClientQuoteRequest(
  draft: ClientQuoteDraft,
  today: string,
): Result<AdminBrochureRequest> {
  const clientName = draft.clientName.trim();
  if (!clientName) return { ok: false, error: 'Enter the client name for the quote.' };
  if (clientName.length > BROCHURE_LIMITS.maxPreparedFor) {
    return { ok: false, error: `Keep the client name under ${BROCHURE_LIMITS.maxPreparedFor} characters.` };
  }
  const request: AdminBrochureRequest = { preparedFor: clientName };

  const group = draft.groupSize.trim();
  if (group) {
    const n = Number(group);
    if (!/^\d+$/.test(group) || n < 1 || n > BROCHURE_LIMITS.maxGroupSize) {
      return { ok: false, error: `Group size must be 1–${BROCHURE_LIMITS.maxGroupSize} travellers.` };
    }
    request.groupSize = n;
  }

  const price = draft.customPriceInr.trim();
  if (price) {
    const n = Number(price);
    if (!/^\d+$/.test(price) || n > BROCHURE_LIMITS.maxPriceInr) {
      return { ok: false, error: 'The custom price must be a whole rupee amount.' };
    }
    request.customPriceInr = n;
  }

  const validUntil = draft.validUntil.trim();
  if (validUntil) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(validUntil)) {
      return { ok: false, error: 'Pick a valid date for the quote validity.' };
    }
    if (validUntil < today) return { ok: false, error: 'The validity date cannot be in the past.' };
    request.quoteValidUntil = validUntil;
  }
  return { ok: true, value: request };
}

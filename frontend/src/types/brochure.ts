/** Template keys accepted by the brochure endpoints (`app/schemas/brochure.py`). */
export type BrochureTemplateKey =
  | 'emerald_expedition'
  | 'desert_royal'
  | 'alpine_snow'
  | 'editorial_heritage'
  | 'alpine_minimal'
  | 'midnight_expedition'
  | 'coastal_monsoon'
  | 'himalayan_sunrise'
  | 'misty_highlands'
  | 'nomad_journal'
  | 'signature_editorial';

export interface BrochureTemplateOption {
  key: BrochureTemplateKey;
  label: string;
  description: string;
  /** Swatch colours for the picker card: paper, ink, accent. Mirrors the template CSS. */
  swatch: [string, string, string];
  defaultAccent: string;
  /** Magazine layout (cover layouts, cover copy and watermark apply); false = classic. */
  magazine: boolean;
  /** Signature layout: cover layouts and copy apply, the watermark does not. */
  signature?: boolean;
}

/** Design-system presets (layout and typography), not business content. */
export const BROCHURE_TEMPLATES: BrochureTemplateOption[] = [
  {
    key: 'emerald_expedition',
    label: 'Emerald Expedition',
    description: 'Obsidian pine and alabaster with terracotta gold.',
    swatch: ['#F7F5F0', '#143326', '#C67D3B'],
    defaultAccent: '#C67D3B',
    magazine: true,
  },
  {
    key: 'desert_royal',
    label: 'Desert Royal',
    description: 'Palace maroon and sandstone with burnished gold.',
    swatch: ['#FBF4E8', '#5A2318', '#B8862F'],
    defaultAccent: '#B8862F',
    magazine: true,
  },
  {
    key: 'alpine_snow',
    label: 'Alpine Snow',
    description: 'Glacier navy and snow white with ice platinum.',
    swatch: ['#F6F9FC', '#1D3557', '#2F6F9F'],
    defaultAccent: '#2F6F9F',
    magazine: true,
  },
  {
    key: 'editorial_heritage',
    label: 'Editorial Heritage',
    description: 'Forest green and ivory with a classic serif and brass.',
    swatch: ['#F8F7F4', '#1B3B2B', '#B8935A'],
    defaultAccent: '#B8935A',
    magazine: false,
  },
  {
    key: 'alpine_minimal',
    label: 'Alpine Minimal',
    description: 'Crisp white gallery grid with bold editorial sans.',
    swatch: ['#FFFFFF', '#0F1411', '#234B36'],
    defaultAccent: '#234B36',
    magazine: false,
  },
  {
    key: 'midnight_expedition',
    label: 'Midnight Expedition',
    description: 'Obsidian slate and charcoal with emerald and gold foil.',
    swatch: ['#111517', '#ECEAE3', '#C9A45C'],
    defaultAccent: '#C9A45C',
    magazine: false,
  },
  {
    key: 'coastal_monsoon',
    label: 'Coastal Monsoon',
    description: 'Deep Arabian teal and driftwood sand with coral gold.',
    swatch: ['#F8F1E6', '#0E4A4F', '#D98A55'],
    defaultAccent: '#D98A55',
    magazine: true,
  },
  {
    key: 'himalayan_sunrise',
    label: 'Himalayan Sunrise',
    description: 'Twilight indigo and saffron mist with champagne gold.',
    swatch: ['#FBF3E6', '#2A2856', '#C9A46A'],
    defaultAccent: '#C9A46A',
    magazine: true,
  },
  {
    key: 'misty_highlands',
    label: 'Misty Highlands',
    description: 'Munnar moss and morning fog grey with copper leaf.',
    swatch: ['#F1F2EE', '#33503A', '#B06A3B'],
    defaultAccent: '#B06A3B',
    magazine: true,
  },
  {
    key: 'nomad_journal',
    label: 'Nomad Journal',
    description: 'Espresso leather and raw parchment with antique ochre.',
    swatch: ['#F4ECDC', '#3B2A20', '#B5832E'],
    defaultAccent: '#B5832E',
    magazine: true,
  },
  {
    key: 'signature_editorial',
    label: 'Raw Escape Signature',
    description: 'Travel magazine pages in deep forest and ivory with large photography.',
    swatch: ['#F8F5EE', '#163C35', '#C4A36B'],
    defaultAccent: '#C4A36B',
    magazine: false,
    signature: true,
  },
];

/** Restrained accent presets for the studio colour picker (design tokens, not content). */
export const LUXURY_ACCENT_PRESETS: { label: string; hex: string }[] = [
  { label: 'Terracotta gold', hex: '#C67D3B' },
  { label: 'Champagne gold', hex: '#B8894A' },
  { label: 'Burnished gold', hex: '#B8862F' },
  { label: 'Copper leaf', hex: '#B06A3B' },
  { label: 'Coral gold', hex: '#D98A55' },
  { label: 'Antique ochre', hex: '#B5832E' },
  { label: 'Ice platinum', hex: '#2F6F9F' },
  { label: 'Emerald foil', hex: '#2E8B6A' },
];

export const DEFAULT_BROCHURE_TEMPLATE: BrochureTemplateKey = 'emerald_expedition';

const TEMPLATE_KEYS = new Set<string>(BROCHURE_TEMPLATES.map((t) => t.key));

/** Template key for a saved trip theme, e.g. DESERT_ROYAL -> desert_royal. */
export function themeTemplateKey(theme: string | undefined | null): BrochureTemplateKey {
  const key = theme?.toLowerCase();
  return key && TEMPLATE_KEYS.has(key) ? (key as BrochureTemplateKey) : DEFAULT_BROCHURE_TEMPLATE;
}

/** Saved theme value for a template key, e.g. desert_royal -> DESERT_ROYAL. */
export function templateTheme(key: BrochureTemplateKey): BrochureTheme {
  return key.toUpperCase() as BrochureTheme;
}

/** Fallback badge label when the CMS value has not loaded yet. */
export const DEFAULT_FEATURED_BADGE_LABEL = 'Top Pick';

export interface BrochureBatchDateInput {
  startDate: string;
  endDate: string;
  label?: string;
}

/**
 * Body of `POST /api/admin/trips/{tripId}/brochure.pdf`, `/brochure/preview` and
 * `/api/admin/trips/{slug}/custom-brochure.pdf`. Omitted template, layout and magazine
 * section toggles fall back to the trip's saved brochure settings.
 */
export interface AdminBrochureRequest {
  template?: BrochureTemplateKey;
  coverLayout?: BrochureCoverLayout;
  exportProfile?: BrochureExportProfile;
  /** YYYY-MM-DD, printed as "Valid until" on quotes. */
  quoteValidUntil?: string;
  /** Cover copy for this render only (magazine templates). */
  coverTagline?: string;
  routeLabel?: string;
  /** false drops the logo watermark; watermarkOpacity (0–0.3) overrides the site default. */
  showWatermark?: boolean;
  watermarkOpacity?: number;
  showHighlights?: boolean;
  showHotels?: boolean;
  showPricing?: boolean;
  showTerms?: boolean;
  accentColorHex?: string;
  coverImageUrl?: string;
  /** For this document only; omit to use the point saved in the media library. */
  coverFocalPoint?: FocalPoint;
  itineraryDensity?: ItineraryDensity;
  preparedFor?: string;
  customPriceInr?: number;
  customOriginalPriceInr?: number;
  customBatchDates?: BrochureBatchDateInput[];
  groupSize?: number;
  /** Prints the client type on the cover and leaves out the public booking button. */
  audience?: BrochureAudience;
  clientLogoUrl?: string;
  /** Prices by group size, smallest first. Cannot be combined with customPriceInr. */
  priceTiers?: BrochurePriceTier[];
  customNote?: string;
  showItinerary?: boolean;
  showInclusions?: boolean;
  showPickupPoints?: boolean;
  showPackingList?: boolean;
  showBatches?: boolean;
  showReviews?: boolean;
  showTrustBadges?: boolean;
  showBookingQr?: boolean;
  /** Signature only. Sections left out follow in their usual order. */
  sectionOrder?: BrochureSectionKey[];
}

export type BrochureAudience = 'retail' | 'college' | 'corporate' | 'private';

export interface BrochurePriceTier {
  minPeople: number;
  priceInr: number;
}

/** Signature pages staff can reorder; cover, journey and closing page are fixed. */
export type BrochureSectionKey =
  | 'moments'
  | 'itinerary'
  | 'stays'
  | 'inclusions'
  | 'investment'
  | 'essentials'
  | 'terms';

/** Saved studio work for one trip. Staff only: it may hold a customer's name and price. */
export interface BrochureDraft {
  history?: Array<{ version: number; savedAt: string; config: AdminBrochureRequest }>;
  id: string;
  name: string;
  config: AdminBrochureRequest;
  version: number;
  updatedByName: string | null;
  updatedAt: string;
}

export type BrochureSectionToggle =
  | 'showHighlights'
  | 'showHotels'
  | 'showPricing'
  | 'showTerms'
  | 'showItinerary'
  | 'showInclusions'
  | 'showPickupPoints'
  | 'showPackingList'
  | 'showBatches'
  | 'showReviews'
  | 'showTrustBadges'
  | 'showBookingQr';

/** Saved per-trip brochure theme (`Trip.brochure_theme`). */
export type BrochureTheme =
  | 'EMERALD_EXPEDITION'
  | 'DESERT_ROYAL'
  | 'ALPINE_SNOW'
  | 'EDITORIAL_HERITAGE'
  | 'ALPINE_MINIMAL'
  | 'MIDNIGHT_EXPEDITION'
  | 'COASTAL_MONSOON'
  | 'HIMALAYAN_SUNRISE'
  | 'MISTY_HIGHLANDS'
  | 'NOMAD_JOURNAL'
  | 'SIGNATURE_EDITORIAL';
export type BrochureCoverLayout = 'FULL_BLEED' | 'EDITORIAL_COLLAGE';
export type BrochureExportProfile = 'whatsapp' | 'standard' | 'print';
/** Fractions from the top left of the photo. */
export interface FocalPoint {
  x: number;
  y: number;
}
export type ItineraryDensity = 'auto' | 'editorial' | 'compact';
export type ImageQualityRating = 'excellent' | 'good' | 'acceptable' | 'limited' | 'low';

export interface BrochureImageQuality {
  placement: string;
  url: string;
  width: number | null;
  height: number | null;
  /** null when the photo is not in the media library. */
  effectiveDpi: number | null;
  rating: ImageQualityRating | null;
}

export type BrochureIssueSeverity = 'blocking' | 'warning' | 'suggestion';

export interface BrochureIssue {
  code: string;
  severity: BrochureIssueSeverity;
  message: string;
  section: string;
}

export interface BrochureCheckResponse {
  issues: BrochureIssue[];
  canExport: boolean;
  images?: BrochureImageQuality[];
}

/** Vector icons the PDF template can draw beside a highlight (`HighlightIcon`). */
export const HIGHLIGHT_ICONS = [
  'mountain',
  'users',
  'calendar',
  'bed',
  'clock',
  'route',
  'sun',
  'snowflake',
  'compass',
  'tent',
  'camera',
  'utensils',
] as const;
export type HighlightIcon = (typeof HIGHLIGHT_ICONS)[number];

export interface TripHighlight {
  icon: HighlightIcon;
  label: string;
  value: string;
}

/** How much of a stay customers see. The internal property name is never printed. */
export type HotelDisclosure = 'CATEGORY_ONLY' | 'INDICATIVE' | 'CONFIRMED';

export interface HotelDetail {
  city: string;
  nights: number;
  /** Staff reference only. */
  propertyName: string;
  roomBasis: string;
  disclosure?: HotelDisclosure;
  displayName?: string;
  propertyCategory?: string;
  mealPlan?: string;
  amenities?: string[];
  description?: string;
  imageUrl?: string | null;
  checkIn?: string;
  checkOut?: string;
}

/** Headings and closing lines of the Signature brochure (`BrochureCopySchema`). */
export interface BrochureCopy {
  collectionLabel: string;
  introHeading: string;
  momentsHeading: string;
  itineraryHeading: string;
  staysHeading: string;
  inclusionsHeading: string;
  investmentHeading: string;
  essentialsHeading: string;
  termsHeading: string;
  closingHeading: string;
  closingText: string;
  similarPropertyNote: string;
  collegeLabel: string;
  corporateLabel: string;
  privateLabel: string;
  priceTiersHeading: string;
}

export interface HandbookContact {
  label: string;
  phone: string;
}

/** Wording of the travel handbook (`HandbookCopySchema`). */
export interface HandbookCopy {
  title: string;
  intro: string;
  overviewHeading: string;
  travellersHeading: string;
  reachHeading: string;
  safetyHeading: string;
  safetyNotes: string[];
  emergencyContacts: HandbookContact[];
}

/** Which magazine brochure blocks a trip prints. */
export interface BrochureSections {
  highlights: boolean;
  itinerary: boolean;
  hotels: boolean;
  inclusionsExclusions: boolean;
  packingList: boolean;
  pricingAndQr: boolean;
  termsAndCancellation: boolean;
}

export interface BrochureCancellationPolicy {
  intro: string;
  items: string[];
}

/** A private link to one finished brochure PDF. */
export interface BrochureLink {
  id: string;
  preparedFor: string | null;
  state: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
  expiresAt: string;
  createdAt: string;
  createdByName: string | null;
  hasEnquiry: boolean;
  openCount: number;
  downloadCount: number;
  lastOpenedAt: string | null;
}

/** The path carries the token and is returned only once. */
export interface CreatedBrochureLink extends BrochureLink {
  path: string;
}

export interface PublicBrochureLink {
  tripTitle: string;
  preparedFor: string | null;
  expiresAt: string;
  sizeBytes: number;
}

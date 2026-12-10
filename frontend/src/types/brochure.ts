/** Template keys accepted by the brochure endpoints (`app/schemas/brochure.py`). */
export type BrochureTemplateKey = 'editorial_heritage' | 'alpine_minimal' | 'midnight_expedition';

export interface BrochureTemplateOption {
  key: BrochureTemplateKey;
  label: string;
  description: string;
  /** Swatch colours for the picker card: paper, ink, accent. Mirrors the template CSS. */
  swatch: [string, string, string];
  defaultAccent: string;
}

/** Design-system presets (layout and typography), not business content. */
export const BROCHURE_TEMPLATES: BrochureTemplateOption[] = [
  {
    key: 'editorial_heritage',
    label: 'Editorial Heritage',
    description: 'Forest green and ivory with gold accents and a classic serif.',
    swatch: ['#F8F7F4', '#1B3B2B', '#B8935A'],
    defaultAccent: '#B8935A',
  },
  {
    key: 'alpine_minimal',
    label: 'Alpine Minimal',
    description: 'Crisp white magazine grid with bold sans-serif type.',
    swatch: ['#FFFFFF', '#0F1411', '#234B36'],
    defaultAccent: '#234B36',
  },
  {
    key: 'midnight_expedition',
    label: 'Midnight Expedition',
    description: 'Obsidian and slate with emerald and gold highlights.',
    swatch: ['#111517', '#ECEAE3', '#C9A45C'],
    defaultAccent: '#C9A45C',
  },
];

export const DEFAULT_BROCHURE_TEMPLATE: BrochureTemplateKey = 'editorial_heritage';

export interface BrochureBatchDateInput {
  startDate: string;
  endDate: string;
  label?: string;
}

/** Body of `POST /api/admin/trips/{tripId}/brochure.pdf` and `/brochure/preview`. */
export interface AdminBrochureRequest {
  template: BrochureTemplateKey;
  accentColorHex?: string;
  coverImageUrl?: string;
  preparedFor?: string;
  customPriceInr?: number;
  customOriginalPriceInr?: number;
  customBatchDates?: BrochureBatchDateInput[];
  groupSize?: number;
  customNote?: string;
  showItinerary: boolean;
  showInclusions: boolean;
  showPickupPoints: boolean;
  showPackingList: boolean;
  showBatches: boolean;
  showReviews: boolean;
  showTrustBadges: boolean;
  showBookingQr: boolean;
}

export type BrochureSectionToggle =
  | 'showItinerary'
  | 'showInclusions'
  | 'showPickupPoints'
  | 'showPackingList'
  | 'showBatches'
  | 'showReviews'
  | 'showTrustBadges'
  | 'showBookingQr';

/** Saved per-trip brochure theme (`Trip.brochure_theme`). */
export type BrochureTheme = 'EMERALD_EXPEDITION' | 'DESERT_ROYAL' | 'ALPINE_SNOW';
export type BrochureCoverLayout = 'FULL_BLEED' | 'EDITORIAL_COLLAGE';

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

export interface HotelDetail {
  city: string;
  nights: number;
  propertyName: string;
  roomBasis: string;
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


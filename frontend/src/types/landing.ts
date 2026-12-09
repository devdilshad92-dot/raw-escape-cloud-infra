/**
 * Domain contracts for the CMS-managed Home / Landing Page.
 * All business-managed fields originate from PostgreSQL via backend APIs.
 */

export interface SocialLink {
  id: string;
  platform: 'instagram' | 'facebook' | 'youtube' | 'x' | 'website';
  label: string;
  url: string;
}

export type TrailCondition = 'CLEAR' | 'SNOW_COVERED' | 'MONSOON_LUSH' | 'PERMIT_LIMITED';

export interface LiveWeatherConfig {
  enabled: boolean;
  heading: string;
  currentLabel: string;
  forecastLabel: string;
  trailLabel: string;
  unavailableMessage: string;
  conditionLabels: Record<TrailCondition, string>;
}

export interface CostSplitterConfig {
  enabled: boolean;
  openLabel: string;
  heading: string;
  intro: string;
  perPersonLabel: string;
  copyLabel: string;
  copiedMessage: string;
  whatsappLabel: string;
  shareIntro: string;
  bookLabel: string;
  note: string;
}

export interface DepartureHubConfig {
  enabled: boolean;
  countdownHeading: string;
  departedMessage: string;
  readinessHeading: string;
  paymentStepLabel: string;
  contactsStepLabel: string;
  packingStepLabel: string;
  calendarHeading: string;
  googleCalendarLabel: string;
  icsLabel: string;
  contactsHeading: string;
  contactsIntro: string;
  contactsSaveLabel: string;
  contactsSavedMessage: string;
}

export interface AltitudeLandmark {
  name: string;
  altitudeM: number;
}

export interface AltitudeScaleConfig {
  enabled: boolean;
  heading: string;
  subtitle: string;
  landmarks: AltitudeLandmark[];
}

export interface TripWeatherNow {
  temperatureC: number;
  weatherCode: number;
  windKph: number | null;
}

export interface TripWeatherDay {
  date: string;
  weatherCode: number;
  maxC: number;
  minC: number;
  precipitationChance: number | null;
}

export interface TripWeather {
  available: boolean;
  current: TripWeatherNow | null;
  daily: TripWeatherDay[];
  fetchedAt: string | null;
}

export interface TripQuestionPublic {
  id: string;
  askerName: string;
  questionText: string;
  answerText: string;
  answeredAt: string | null;
  createdAt: string;
}

export interface TripQuestionSubmitInput {
  askerName: string;
  askerEmail?: string;
  questionText: string;
  /** Honeypot: always sent empty by the real form. */
  website?: string;
}

export interface TripQuestionSubmitResult {
  message: string;
}

export interface WhatsAppTemplatesConfig {
  bookingConfirmed: string;
  balanceReminder: string;
  pickupDetails: string;
  certificateReady: string;
}

export interface SiteSettings {
  siteTitle: string;
  tagline: string;
  logoUrl?: string | null;
  footerSummary: string;
  whatsappUrl: string | null;
  socialLinks: SocialLink[];
  /** CMS-managed trust labels; older API responses may omit it. */
  trustBadges?: string[];
  liveWeather?: LiveWeatherConfig | null;
  costSplitter?: CostSplitterConfig | null;
  departureHub?: DepartureHubConfig | null;
  altitudeScale?: AltitudeScaleConfig | null;
  enableSquadReferrals?: boolean;
  referralDiscountInr?: number;
  whatsappTemplates?: WhatsAppTemplatesConfig | null;
}

export interface AnnouncementBanner {
  id: string;
  message: string;
  ctaLabel: string;
  ctaHref: string;
  isVisible: boolean;
}

export interface HeroContent {
  headline: string;
  subheadline: string;
  imageUrl: string;
  imageAlt: string;
  ctaLabel: string;
  ctaHref: string;
}

export interface CategoryFilter {
  id: string;
  slug: string;
  label: string;
}

export interface TripBatchCardData {
  id: string;
  tripSlug: string;
  batchCode: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  priceFormatted: string;
  /** Struck-through reference price; present only when it exceeds the active price. */
  originalPriceFormatted?: string | null;
  seatsLeft: number;
  seatsFilled: number;
  totalSeats: number;
  imageUrl: string;
  imageAlt: string;
  categorySlugs: string[];
}

export interface SocialMoment {
  id: string;
  caption: string;
  imageUrl: string;
  imageAlt: string;
  postUrl: string;
}

/** Gallery section copy, stored in site settings and edited with the settings form. */
export interface SocialGalleryHeader {
  heading: string;
  subtitle: string;
  ctaLabel: string;
  ctaUrl: string;
}

/** Landing payload: section copy plus active photos from `social_gallery_items`. */
export interface SocialGalleryConfig extends SocialGalleryHeader {
  moments: SocialMoment[];
}

export type LandingSectionKey =
  | 'hero'
  | 'upcoming_batches'
  | 'social_gallery'
  | 'reviews'
  | 'beginner_guide'
  | 'faqs';

/** Public FAQ (`FaqSchema`). */
export interface Faq {
  id: string;
  question: string;
  answer: string;
  category: string;
}

export interface BeginnerGuideStep {
  title: string;
  description: string;
}

/** CMS-managed "New to trekking?" guide (1–3 steps). */
export interface BeginnerGuide {
  heading: string;
  subtitle: string;
  steps: BeginnerGuideStep[];
}

/** Public traveller review (`ReviewSchema`). */
export interface Review {
  id: string;
  authorName: string;
  tripTitle: string;
  rating: number;
  comment: string;
  isVerified: boolean;
}

/** Public "Share Your Story" submission (`ReviewSubmitRequest`). */
export interface ReviewSubmitInput {
  authorName: string;
  tripTitle?: string;
  rating: number;
  comment: string;
  email?: string;
  /** Honeypot: always sent empty by the real form. */
  website?: string;
}

export interface ReviewSubmitResult {
  status: 'PENDING_APPROVAL';
  message: string;
}

export interface LandingSectionConfig {
  key: LandingSectionKey;
  visible: boolean;
  order: number;
}

export interface LandingPageData {
  siteSettings: SiteSettings;
  announcement: AnnouncementBanner | null;
  hero: HeroContent | null;
  categories: CategoryFilter[];
  upcomingBatches: TripBatchCardData[];
  socialGallery: SocialGalleryConfig | null;
  /** Active reviews in admin order; older API responses may omit it. */
  reviews?: Review[];
  beginnerGuide?: BeginnerGuide | null;
  faqs?: Faq[];
  sections: LandingSectionConfig[];
}

export type ServiceAvailabilityState = 'checking' | 'operational' | 'degraded' | 'unavailable';

/**
 * Public-safe service status summary (AGENTS.md Section 7).
 * Detailed cluster, latency, and database metrics remain restricted to admins.
 */
export interface PublicServiceStatus {
  state: ServiceAvailabilityState;
  summary: string;
  lastCheckedAt: string | null;
}

export interface CategoryDetail extends CategoryFilter {
  description: string | null;
  displayOrder: number;
}

export interface BatchAvailability {
  id: string;
  tripId: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  priceInr: number;
  priceFormatted: string;
  originalPriceInr?: number | null;
  originalPriceFormatted?: string | null;
  /** Optional per-seat advance deposit payable at checkout instead of the full price. */
  advanceAmountInr?: number | null;
  totalSeats: number;
  bookedSeats: number;
  reservedSeats: number;
  seatsFilled: number;
  seatsLeft: number;
  status: string;
}

export interface TripSummary {
  id: string;
  slug: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  difficulty: string;
  shortDescription: string | null;
  basePriceInr: number;
  priceFormatted: string;
  originalPriceInr?: number | null;
  originalPriceFormatted?: string | null;
  coverImageUrl: string;
  coverImageAlt: string;
  isFeatured: boolean;
  categories: CategoryFilter[];
  upcomingBatchesCount: number;
  nextBatchDate: string | null;
}

export interface GalleryImage {
  url: string;
  alt: string;
  caption?: string | null;
}

export interface ItineraryDay {
  day: number;
  title: string;
  description: string;
}

/** One group of a trip's packing checklist, e.g. "Clothing" with its items. */
export type TravelMode = 'bus' | 'train' | 'air' | 'road';

export type HowToReach = Partial<Record<TravelMode, string | null>>;

export interface PackingCategory {
  category: string;
  items: string[];
}

export interface PickupPoint {
  name: string;
  time: string;
  location?: string | null;
  latitude?: number | null;
  longitude?: number | null;
}

/** One price tier of a trip (e.g. a pickup city); when a trip has any, bookings pick one. */
export interface TripPackage {
  id: string;
  name: string;
  pickupLocation?: string | null;
  priceInr: number;
  /** Genuine pre-discount reference price, shown struck through. */
  originalPriceInr?: number | null;
  /** Per-seat deposit for this tier; falls back to the batch deposit when absent. */
  advanceAmountInr?: number | null;
  notes?: string | null;
}

/** One gear rate-card row; at least one of the two prices is set (per unit, whole trip). */
export interface GearItem {
  id: string;
  name: string;
  rentPriceInr?: number | null;
  buyPriceInr?: number | null;
  notes?: string | null;
}

export type GearMode = 'RENT' | 'BUY';

export interface TripDetail extends TripSummary {
  description: string | null;
  maxAltitudeM?: number | null;
  showElevationProfile?: boolean;
  trailCondition?: TrailCondition | null;
  trailStatusNote?: string | null;
  hasWeatherLocation?: boolean;
  /** Travel notes per mode; modes without a note are null. */
  howToReach?: HowToReach | null;
  cancellationPolicy?: string | null;
  /** Automatic discount for bookings with at least this many seats, when configured. */
  groupDiscountMinSeats?: number | null;
  groupDiscountPercent?: number | null;
  galleryImages: GalleryImage[];
  itinerary: ItineraryDay[];
  inclusions: string[];
  exclusions: string[];
  pickupPoints: PickupPoint[];
  packingList?: PackingCategory[];
  /** Price tiers; when non-empty the package price replaces the batch price. */
  packages?: TripPackage[];
  /** Gear to rent or buy as optional checkout add-ons. */
  gearItems?: GearItem[];
  batches: BatchAvailability[];
}


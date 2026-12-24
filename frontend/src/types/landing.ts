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

export interface SiteSettings {
  siteTitle: string;
  tagline: string;
  logoUrl?: string | null;
  footerSummary: string;
  whatsappUrl: string | null;
  socialLinks: SocialLink[];
  /** CMS-managed trust labels; older API responses may omit it. */
  trustBadges?: string[];
  /** CMS-managed header menu; older API responses may omit it. */
  navigation?: NavigationConfig | null;
  /** Visible homepage section keys in display order. */
  homepageSections?: LandingSectionKey[];
  /** CMS-managed trek comparison on the Destinations page. */
  trekComparison?: TrekComparison | null;
  /** Gear added and paid for on the booking pass after confirmation. */
  postBookingAddons?: PostBookingAddons | null;
  /** "Check Your Trek Readiness" quiz on the trek page. */
  readinessCheck?: ReadinessCheck | null;
  /** Trek-page "Trail Conditions & Mountain Weather" card. */
  liveWeather?: LiveWeather | null;
  /** Trek-page "Split Cost with Friends" drawer. */
  costSplitter?: CostSplitter | null;
  /** Booking-pass countdown, readiness, calendar and emergency contacts. */
  departureHub?: DepartureHub | null;
  /** Trek-page altitude comparison against well-known landmarks. */
  altitudeScale?: AltitudeScaleConfig | null;
  /** "Bring Your Squad" referral codes on confirmed passes. */
  enableSquadReferrals?: boolean;
  /** Flat discount a friend gets with a squad code. */
  referralDiscountInr?: number;
  /** Site-wide motion level; older API responses may omit it. */
  animationPreset?: AnimationPreset;
  /** Traveller stories (reviews) layout. */
  storiesLayout?: SectionLayout;
  /** Social gallery layout. */
  galleryLayout?: SectionLayout;
  /** Brochure theme highlighted as the recommended edition, e.g. "EMERALD_EXPEDITION". */
  featuredBrochureTemplate?: string;
  featuredBrochureBadgeLabel?: string;
  /** Trip page "Trip Brochure" section toggle, picker list, and resolved copy. */
  brochureSectionEnabled?: boolean;
  brochurePickerTemplates?: string[] | null;
  brochureSectionCopy?: BrochureSectionCopy | null;
  brochurePresentation?: BrochurePresentation | null;
  /** Lead concierge popup (shown after a delay, once per browser). */
  leadPopupEnabled?: boolean;
  leadPopupDelaySeconds?: number;
  leadPopupBadge?: string;
  leadPopupTitle?: string;
  leadPopupSubtitle?: string;
  leadPopupCtaLabel?: string;
  /** Copy for the /enquire qualification page. */
  enquiryPage?: EnquiryPageCopy | null;
  /** Stories, trek Q&A and category pill labels. */
  sectionCopy?: SectionCopy | null;
  /** Temporary kill-switch for new online bookings (missing = enabled; only false pauses). */
  onlineBookingEnabled?: boolean;
  onlineBookingPausedMessage?: string | null;
  /** Missing = enabled; false means no new online payment can be started. */
  onlinePaymentsEnabled?: boolean;
  promoCodesEnabled?: boolean;
}

export type BrochureDisplayMode = 'ALL' | 'RECOMMENDED_PLUS_ALTERNATIVES' | 'SINGLE';

export interface BrochurePresentation {
  displayMode: BrochureDisplayMode;
  alternativesCount: number;
  showEditionDescriptions: boolean;
}

export interface BrochureSectionCopy {
  heading: string;
  description: string;
  downloadLabel: string;
  tripDesignLabel: string;
  eyebrow: string;
  alternativesLabel: string;
  viewAllLabel: string;
  notice: string;
}

export interface EnquiryPageCopy {
  heading: string;
  subtitle: string;
  submitLabel: string;
  successHeading: string;
  successMessage: string;
  brochureCtaLabel: string;
  whatsappCtaLabel: string;
  /** Pre-filled WhatsApp text; {name} and {trip} are replaced. */
  whatsappMessage: string;
}

export interface SectionCopy {
  storiesHeading: string;
  shareStoryLabel: string;
  questionsHeading: string;
  /** {trip} is replaced with the trek title. */
  questionsSubtitle: string;
  allTripsLabel: string;
}

export type TripAvailabilityStatus = 'ACTIVE' | 'SEASONALLY_CLOSED' | 'HIDDEN';

export type LeadSourceChannel = 'WEBSITE_POPUP' | 'ENQUIRE_LINK' | 'SEASON_NOTIFY';
export type LeadGroupSize = '1' | '2-3' | '4-6' | '7+';

/** Body for `POST /api/public/leads`. */
export interface LeadSubmitInput {
  fullName: string;
  phone: string;
  interestedTripSlug?: string | null;
  preferredMonth?: number | null;
  groupSize?: LeadGroupSize | null;
  organization?: string | null;
  organizationType?: 'COLLEGE' | 'COMPANY' | null;
  headcount?: number | null;
  sourceChannel: LeadSourceChannel;
  campaignSource?: 'instagram' | 'whatsapp' | 'meta_ad' | null;
  sourcePage?: string | null;
}

export type AnimationPreset = 'NONE' | 'SUBTLE' | 'CINEMATIC';
export type SectionLayout = 'CAROUSEL' | 'GRID';

/** One homepage hero slide; each CTA has both a label and a link, or neither. */
export interface HeroSlide {
  id: string;
  imageUrl: string;
  imageAlt: string;
  badgeText: string;
  headline: string;
  subheadline: string;
  primaryCtaLabel: string;
  primaryCtaHref: string;
  secondaryCtaLabel: string;
  secondaryCtaHref: string;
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

export interface DepartureHub {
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

export interface CostSplitter {
  enabled: boolean;
  openLabel: string;
  heading: string;
  intro: string;
  perPersonLabel: string;
  copyLabel: string;
  copiedMessage: string;
  whatsappLabel: string;
  /** Opens the WhatsApp message; the trip, split and link follow it. */
  shareIntro: string;
  bookLabel: string;
  note: string;
}

export type TrailCondition = 'CLEAR' | 'SNOW_COVERED' | 'MONSOON_LUSH' | 'PERMIT_LIMITED';

export interface LiveWeather {
  enabled: boolean;
  heading: string;
  currentLabel: string;
  forecastLabel: string;
  trailLabel: string;
  unavailableMessage: string;
  /** Public badge text for each trail condition. */
  conditionLabels: Record<TrailCondition, string>;
}

export interface WeatherNow {
  temperatureC: number;
  /** WMO weather code. */
  weatherCode: number;
  windKph: number | null;
}

export interface WeatherDay {
  date: string;
  weatherCode: number;
  maxC: number;
  minC: number;
  precipitationChance: number | null;
  precipitationMm?: number | null;
}

export interface TripWeather {
  available: boolean;
  current: WeatherNow | null;
  daily: WeatherDay[];
  fetchedAt: string | null;
  updatedAt?: string | null;
  locationName?: string | null;
  locationElevationM?: number | null;
  sourceName?: string | null;
  sourceUrl?: string | null;
  licenseName?: string | null;
  licenseUrl?: string | null;
}

export interface ReadinessOption {
  label: string;
  /** Points this answer adds (0–10); higher means better prepared. */
  weight: number;
}

export interface ReadinessQuestion {
  question: string;
  options: ReadinessOption[];
}

/** Result thresholds and messages for one trip difficulty; `null` = every other trip. */
export interface ReadinessAdvice {
  difficulty: string | null;
  readyMinPercent: number;
  borderlineMinPercent: number;
  readyMessage: string;
  borderlineMessage: string;
  notReadyMessage: string;
}

export interface ReadinessCheck {
  enabled: boolean;
  heading: string;
  intro: string;
  submitLabel: string;
  retakeLabel: string;
  readyTitle: string;
  borderlineTitle: string;
  notReadyTitle: string;
  questions: ReadinessQuestion[];
  advice: ReadinessAdvice[];
}

export interface PostBookingAddons {
  enabled: boolean;
  heading: string;
  description: string;
  payLabel: string;
  successMessage: string;
}

/** Which trip value a comparison row shows; the label comes from the CMS. */
export type ComparisonFieldKey =
  | 'price'
  | 'duration'
  | 'difficulty'
  | 'region'
  | 'location'
  | 'max_altitude'
  | 'next_departure'
  | 'upcoming_batches'
  | 'vibe_badges';

export interface ComparisonField {
  key: ComparisonFieldKey;
  label: string;
}

export interface TrekComparison {
  enabled: boolean;
  /** Button on each trip card. */
  compareLabel: string;
  /** Tray button that opens the side-by-side view. */
  openLabel: string;
  /** 2 or 3. */
  maxTrips: number;
  fields: ComparisonField[];
}

/** Where a header link points; the label and placement come from the CMS. */
export type NavLinkKey =
  | 'home'
  | 'upcoming_treks'
  | 'destinations'
  | 'beginner_guide'
  | 'traveller_stories'
  | 'faqs'
  | 'verify_certificate';

export interface NavLink {
  key: NavLinkKey;
  label: string;
  showOnDesktop: boolean;
  showOnMobile: boolean;
}

export interface NavCta {
  enabled: boolean;
  label: string;
}

export interface NavigationConfig {
  links: NavLink[];
  desktopCta: NavCta;
  whatsappCta: NavCta;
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
  bookingClosed?: boolean;
  imageUrl: string;
  imageAlt: string;
  categorySlugs: string[];
  /** ISO dates; older API responses may omit them. */
  startDate?: string | null;
  endDate?: string | null;
  difficulty?: string | null;
  region?: string | null;
  /** Highest point of the trip in metres. */
  maxAltitudeM?: number | null;
  /** The trip's next departures (this one included), earliest first. */
  datePills?: BatchDatePill[];
  /** This departure's vibe badges, then the trip's (at most 4). */
  vibeBadges?: string[];
}

export interface BatchDatePill {
  id: string;
  startDate: string;
  endDate: string;
  seatsLeft: number;
  bookingClosed?: boolean;
}

/** CMS controls for the homepage Upcoming Batches section. */
export interface BatchDiscovery {
  showMonthFilter: boolean;
  showRegionFilter: boolean;
  showDifficultyFilter: boolean;
  showCategoryPills: boolean;
  showFreshnessBadge: boolean;
  monthFilterLabel: string;
  regionFilterLabel: string;
  difficultyFilterLabel: string;
  anyOptionLabel: string;
  freshnessLabel: string;
  datePillLimit: number;
  primaryCtaLabel: string;
  whatsappCtaEnabled: boolean;
  whatsappCtaLabel: string;
  /** Scarcity badge on cards with this many seats left or fewer; 0 hides it. */
  fillingFastSeats?: number;
  fillingFastLabel?: string;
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
  /** Hero carousel slides; the API falls back to one slide built from `hero`. */
  heroSlides?: HeroSlide[];
  /** Milliseconds per slide; 0 = no autoplay. */
  heroAutoplayMs?: number;
  categories: CategoryFilter[];
  upcomingBatches: TripBatchCardData[];
  socialGallery: SocialGalleryConfig | null;
  /** Active reviews in admin order; older API responses may omit it. */
  reviews?: Review[];
  beginnerGuide?: BeginnerGuide | null;
  faqs?: Faq[];
  sections: LandingSectionConfig[];
  /** Upcoming Batches controls; older API responses may omit it. */
  batchDiscovery?: BatchDiscovery | null;
  /** Latest change to any listed batch, for the freshness badge. */
  batchesUpdatedAt?: string | null;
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
  bookingClosed?: boolean;
  status: string;
  /** Tags for this departure only, e.g. "Full Moon Batch". */
  vibeBadges?: string[];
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
  /** Trip-wide default per-seat advance; a package or batch deposit takes precedence. */
  advanceAmountInr?: number | null;
  /** Display-only badge copy such as "Group Discount Available". */
  groupDiscountLabel?: string | null;
  coverImageUrl: string;
  coverImageAlt: string;
  isFeatured: boolean;
  categories: CategoryFilter[];
  upcomingBatchesCount: number;
  nextBatchDate: string | null;
  /** Broad area such as "Western Ghats", when set. */
  region?: string | null;
  /** Highest point in metres, when set. */
  maxAltitudeM?: number | null;
  /** Short "vibe" tags such as "Sunrise Summit". */
  vibeBadges?: string[];
  /** SEASONALLY_CLOSED trips are browsable but not bookable. */
  availabilityStatus?: TripAvailabilityStatus;
  reopensLabel?: string | null;
  seasonalNotice?: string | null;
}

export interface GalleryImage {
  url: string;
  alt: string;
  caption?: string | null;
}

export interface PublicDayPlace {
  name: string;
  elevationM?: number | null;
}

export interface DayPlace extends PublicDayPlace {
  locationId?: string | null;
}

export interface ItineraryDay {
  routePin?: { latitude: number; longitude: number } | null;
  day: number;
  title: string;
  description: string;
  /** Highest point reached that day, in feet; drives the Elevation & Distance Profile. */
  altitudeFt?: number | null;
  /** Distance walked that day, in km. */
  distanceKm?: number | null;
  /** Overnight stay printed on the brochure day card, e.g. "Houseboat". */
  stay?: string | null;
  /** Meals included that day, printed as "Breakfast • Dinner". */
  meals?: ItineraryMeal[];
  start?: DayPlace | null;
  end?: DayPlace | null;
  highestPoint?: DayPlace | null;
  waypoints?: DayPlace[];
  durationHours?: number | null;
  terrain?: string[];
  transport?: string[];
  notes?: string | null;
}

export type StandardItineraryMeal = 'Breakfast' | 'Lunch' | 'Snacks' | 'Dinner';
export type ItineraryMeal = StandardItineraryMeal | (string & {});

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
  /** Optional meeting-point coordinates; both or neither. */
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
  /** Changes whenever this trek's public seats or prices change. */
  availabilityVersion?: string | null;
  description: string | null;
  maxAltitudeM?: number | null;
  /** Travel notes per mode; modes without a note are null. */
  howToReach?: HowToReach | null;
  cancellationPolicy?: string | null;
  /** Automatic discount for bookings with at least this many seats, when configured. */
  groupDiscountMinSeats?: number | null;
  groupDiscountPercent?: number | null;
  galleryImages: GalleryImage[];
  itinerary: ItineraryDay[];
  /** Admin toggle: draw the Elevation & Distance Profile from the itinerary figures. */
  showElevationProfile?: boolean;
  trailCondition?: TrailCondition | null;
  trailStatusNote?: string | null;
  /** True when base-camp coordinates are set, so a forecast can be requested. */
  hasWeatherLocation?: boolean;
  inclusions: string[];
  exclusions: string[];
  dietOptions?: string[];
  bestSeasons?: string[];
  pickupPoints: PickupPoint[];
  /** e.g. "6:30 AM at Prince Chowk, near Dehradun Railway Station". */
  reportingTimeLabel?: string | null;
  /** Malayalam itinerary & inclusions summary for the bilingual WhatsApp share. */
  malayalamSummary?: string | null;
  packingList?: PackingCategory[];
  /** Price tiers; when non-empty the package price replaces the batch price. */
  packages?: TripPackage[];
  /** Gear to rent or buy as optional checkout add-ons. */
  gearItems?: GearItem[];
  batches: BatchAvailability[];
}


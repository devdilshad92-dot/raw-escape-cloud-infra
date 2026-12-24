import type {
  BrochureCancellationPolicy,
  BrochureCoverLayout,
  BrochureSections,
  BrochureTheme,
  HotelDetail,
  TripHighlight,
  BrochureCopy,
  HandbookCopy,
} from './brochure';
import type {
  BatchDiscovery,
  BeginnerGuide,
  BrochurePresentation,
  GalleryImage,
  HowToReach,
  ItineraryDay,
  LandingSectionConfig,
  NavigationConfig,
  PostBookingAddons,
  ReadinessCheck,
  LiveWeather,
  CostSplitter,
  DepartureHub,
  TrailCondition,
  TrekComparison,
  AltitudeScaleConfig,
  AnimationPreset,
  HeroSlide,
  SectionLayout,
  WhatsAppTemplatesConfig,
  PackingCategory,
  PickupPoint,
  SocialGalleryHeader,
  SocialLink,
  GearItem,
  TripPackage,
  EnquiryPageCopy,
  SectionCopy,
  TripAvailabilityStatus,
} from './landing';
import type { GearAddon, GearSelection, IdProofType, TravelerInput } from './booking';

/** Admin input for a gear rate-card row; omit `id` for a new row. */
export type GearItemInput = Omit<GearItem, 'id'> & { id?: string };

/** Admin input for a trip package; omit `id` for a new tier. */
export type TripPackageInput = Omit<TripPackage, 'id'> & { id?: string };

/**
 * Administrator authentication and role-based access control contracts
 * aligned with FastAPI `AdminProfileSchema`, `AdminTokenResponse`, and CMS schemas.
 */

export type AdminRoleSlug =
  | 'super_admin'
  | 'operations_manager'
  | 'finance_manager'
  | 'content_manager'
  | 'trek_leader';

export interface AdminProfile {
  id: string;
  email: string;
  fullName: string;
  role: string;
  permissions: string[];
  isActive?: boolean;
  /** Per-user capability overrides set in Team & Roles (`can_view_id_photos`: true/false). */
  permissionOverrides?: Partial<Record<StaffCapability, boolean>>;
  /** True only for the hidden platform admin; unlocks the restricted DevOps telemetry view. */
  canViewDevops?: boolean;
  lastLoginAt: string | null;
}

export interface AdminTokenPayload {
  accessToken: string;
  tokenType: 'bearer';
  expiresIn: number;
  admin: AdminProfile;
}

export interface AdminTwoFactorChallengePayload {
  twoFactorRequired: true;
  challengeToken: string;
}

export type AdminLoginResponse = AdminTokenPayload | AdminTwoFactorChallengePayload;

export interface AdminTwoFactorStatus {
  enabled: boolean;
  pendingSetup: boolean;
  confirmedAt: string | null;
  recoveryCodesRemaining: number;
}

export interface AdminTwoFactorSetupPayload {
  otpauthUri: string;
  secret: string;
}

export interface AdminTwoFactorRecoveryCodesPayload {
  recoveryCodes: string[];
}

export interface AdminSettingsPayload {
  siteTitle: string;
  tagline: string;
  logoUrl: string | null;
  footerSummary: string;
  whatsappUrl: string | null;
  contactEmail: string | null;
  contactPhone: string | null;
  socialLinks: SocialLink[];
  announcementMessage: string | null;
  announcementCtaLabel: string | null;
  announcementCtaHref: string | null;
  announcementVisible: boolean;
  heroHeadline: string | null;
  heroSubheadline: string | null;
  heroImageUrl: string | null;
  heroImageAlt: string | null;
  heroCtaLabel: string | null;
  heroCtaHref: string | null;
  sectionsConfig: LandingSectionConfig[];
  /** Section copy only; photos are managed through `/api/admin/social-gallery`. */
  socialGallery: SocialGalleryHeader | null;
  /** Ordered trust labels; the PUT replaces the whole list. */
  trustBadges: string[];
  /** "New to trekking?" guide; `null` hides it. Omitting it from the PUT also clears it. */
  beginnerGuide?: BeginnerGuide | null;
  /** Header menu; `null` keeps the default menu. */
  navigation?: NavigationConfig | null;
  /** Homepage Upcoming Batches controls; `null` keeps the defaults. */
  batchDiscovery?: BatchDiscovery | null;
  /** Destinations-page trek comparison; `null` keeps the defaults. */
  trekComparison?: TrekComparison | null;
  /** Booking-pass gear panel; `null` keeps the defaults (switched off). */
  postBookingAddons?: PostBookingAddons | null;
  /** Trek-page readiness quiz; `null` keeps the defaults. */
  readinessCheck?: ReadinessCheck | null;
  /** Trek-page weather card; `null` keeps the defaults. */
  liveWeather?: LiveWeather | null;
  /** Trek-page cost splitter; `null` keeps the defaults. */
  costSplitter?: CostSplitter | null;
  /** Booking-pass hub; `null` keeps the defaults. */
  departureHub?: DepartureHub | null;
  /** Trek-page altitude landmark scale; `null` keeps the defaults. */
  altitudeScale?: AltitudeScaleConfig | null;
  enableSquadReferrals?: boolean;
  referralDiscountInr?: number;
  /** Admin quick-message WhatsApp templates; `null` keeps the defaults. */
  whatsappTemplates?: WhatsAppTemplatesConfig | null;
  animationPreset?: AnimationPreset;
  /** Hero carousel slides in display order; empty keeps the single hero. */
  heroSlides?: HeroSlide[];
  /** Milliseconds per slide; 0 = no autoplay, otherwise 2000–20000. */
  heroAutoplayMs?: number;
  storiesLayout?: SectionLayout;
  galleryLayout?: SectionLayout;
  leadPopupEnabled?: boolean;
  leadPopupDelaySeconds?: number;
  leadPopupBadge?: string;
  leadPopupTitle?: string;
  leadPopupSubtitle?: string;
  leadPopupCtaLabel?: string;
  enquiryPage?: EnquiryPageCopy | null;
  sectionCopy?: SectionCopy | null;
  enableGoogleSheetsSync?: boolean;
  googleSheetsWebhookUrl?: string | null;
  /** Write-only: omit/null keeps the stored secret, "" removes it. */
  socialWebhookSecret?: string | null;
  /** Brochure branding printed on every trip PDF. PUT replaces them, so send them back. */
  brochureTermsAndConditions?: string[];
  brochureCancellationPolicy?: BrochureCancellationPolicy | null;
  brochureCopy?: BrochureCopy | null;
  handbookCopy?: HandbookCopy | null;
  brochurePhones?: string[];
  brochureEmail?: string | null;
  brochureWebsite?: string | null;
  /** 0–0.3; default 0.06. */
  brochureWatermarkOpacity?: number;
  /** Recommended brochure edition ("Top Pick" ribbon) and its badge label. */
  featuredBrochureTemplate?: BrochureTheme;
  featuredBrochureBadgeLabel?: string;
  brochureSectionEnabled?: boolean;
  brochurePickerTemplates?: BrochureTheme[] | null;
  brochureSectionCopy?: BrochureSectionCopyDraft | null;
  brochurePresentation?: BrochurePresentation | null;
}

export interface BrochureSectionCopyDraft {
  heading: string | null;
  description: string | null;
  downloadLabel: string | null;
  tripDesignLabel: string | null;
  eyebrow?: string | null;
  alternativesLabel?: string | null;
  viewAllLabel?: string | null;
  notice?: string | null;
}

export interface AdminSettingsRecord extends AdminSettingsPayload {
  id: number;
  updatedAt: string;
  /** Whether a social webhook secret is stored (the secret itself is never returned). */
  socialWebhookSecretSet?: boolean;
}

/** Temporary pauses saved by `PATCH /api/admin/online-booking/pauses`. */
export interface PauseFlags {
  onlinePaymentsPaused: boolean;
  promoCodesPaused: boolean;
  squadReferralsPaused: boolean;
  groupDiscountsPaused: boolean;
  loyaltyPaused: boolean;
  travelCreditPaused: boolean;
}

/** Temporary kill-switch state for new online bookings (`/api/admin/online-booking`). */
export interface OnlineBookingStatus extends Partial<PauseFlags> {
  enabled: boolean;
  message: string | null;
  /** Whether Razorpay keys are configured on the server (keys themselves are never sent). */
  razorpayConfigured?: boolean;
}

/** Landing page social gallery photo (`AdminSocialGalleryItemResponse`). */
export interface AdminSocialGalleryItem {
  id: string;
  imageUrl: string;
  imageAlt: string;
  caption: string;
  postUrl: string;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `imageUrl` and `postUrl` must be https:// URLs (enforced by the backend). */
export interface AdminSocialGalleryItemCreateInput {
  imageUrl: string;
  imageAlt: string;
  caption?: string;
  postUrl: string;
  displayOrder?: number;
  isActive?: boolean;
}

export type AdminSocialGalleryItemUpdateInput = Partial<AdminSocialGalleryItemCreateInput>;

/** Traveller review (`AdminReviewResponse`). */
export interface AdminReview {
  id: string;
  authorName: string;
  tripTitle: string;
  rating: number;
  comment: string;
  isVerified: boolean;
  isActive: boolean;
  sortOrder: number;
  /** CUSTOMER stories are pending approval until first published (`approvedAt` set). */
  source?: 'ADMIN' | 'CUSTOMER';
  approvedAt?: string | null;
  /** Private submitter email for moderation; never shown publicly. */
  contactEmail?: string | null;
  createdAt: string;
  updatedAt: string;
}

/** `rating` must be 1–5 and `comment` at most 1000 characters (enforced by the backend). */
export interface AdminReviewCreateInput {
  authorName: string;
  tripTitle?: string;
  rating: number;
  comment: string;
  isVerified?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}

export type AdminReviewUpdateInput = Partial<AdminReviewCreateInput>;

export interface AdminFaq {
  id: string;
  question: string;
  answer: string;
  category: string;
  sortOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

/** `question` 3–300, `answer` 1–3000 and `category` 1–60 characters (enforced by the backend). */
export interface AdminFaqCreateInput {
  question: string;
  answer: string;
  category?: string;
  sortOrder?: number;
  isActive?: boolean;
}

export type AdminFaqUpdateInput = Partial<AdminFaqCreateInput>;

export interface AdminCategory {
  id: string;
  slug: string;
  label: string;
  description: string | null;
  displayOrder: number;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCategoryCreateInput {
  slug: string;
  label: string;
  description?: string | null;
  displayOrder?: number;
  isActive?: boolean;
}

export interface AdminCategoryUpdateInput {
  label?: string;
  description?: string | null;
  displayOrder?: number;
  isActive?: boolean;
}

export interface AdminTrip {
  id: string;
  slug: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  difficulty: string;
  /** Broad area for the homepage region filter, e.g. "Western Ghats". */
  region?: string | null;
  maxAltitudeM?: number | null;
  /** Draws the Elevation & Distance Profile on the trek page. */
  showElevationProfile?: boolean;
  /** Forest-permit trek: travellers upload an ID photo from their booking link. */
  requiresPermit?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  trailCondition?: TrailCondition | null;
  trailStatusNote?: string | null;
  howToReach?: HowToReach | null;
  cancellationPolicy?: string | null;
  packages?: TripPackage[];
  gearItems?: GearItem[];
  shortDescription: string | null;
  description: string | null;
  basePriceInr: number;
  originalPriceInr: number | null;
  groupDiscountMinSeats?: number | null;
  groupDiscountPercent?: number | null;
  advanceAmountInr?: number | null;
  groupDiscountLabel?: string | null;
  reportingTimeLabel?: string | null;
  malayalamSummary?: string | null;
  coverImageUrl: string;
  coverImageAlt: string;
  galleryImages?: GalleryImage[];
  itinerary?: ItineraryDay[];
  inclusions?: string[];
  exclusions?: string[];
  dietOptions?: string[];
  bestSeasons?: string[];
  weatherLocationId?: string | null;
  weatherLocationLabel?: string | null;
  pickupPoints?: PickupPoint[];
  packingList?: PackingCategory[];
  /** Plain-text descriptions of missing weather/elevation details; empty when complete. */
  missingTrailDetails?: string[];
  /** Optional link to a place in the reusable location library. */
  locationId?: string | null;
  categoryIds: string[];
  isFeatured: boolean;
  isPublished: boolean;
  publishAt?: string | null;
  unpublishAt?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoImageUrl?: string | null;
  seoNoindex?: boolean;
  availabilityStatus?: TripAvailabilityStatus;
  reopensLabel?: string | null;
  seasonalNotice?: string | null;
  vibeBadges?: string[];
  brochureTheme?: BrochureTheme;
  brochureCoverLayout?: BrochureCoverLayout;
  routeLabel?: string | null;
  brochureTagline?: string | null;
  tripHighlights?: TripHighlight[];
  hotelDetails?: HotelDetail[];
  brochureSections?: BrochureSections;
  createdAt: string;
  updatedAt: string;
}

export interface AdminTripCreateInput {
  slug: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  difficulty: string;
  /** Up to 80 characters; blank or null clears it. */
  region?: string | null;
  /** Highest point in metres (1–9000), printed on completion certificates; null clears. */
  maxAltitudeM?: number | null;
  /** Blank notes are dropped; all blank (or null) clears it. */
  howToReach?: HowToReach | null;
  /** Up to 4000 characters; blank or null clears it. */
  cancellationPolicy?: string | null;
  shortDescription?: string | null;
  description?: string | null;
  basePriceInr: number;
  /** Genuine pre-discount reference price; null clears it on update. */
  originalPriceInr?: number | null;
  /** Set both or neither; null clears them on update. */
  groupDiscountMinSeats?: number | null;
  groupDiscountPercent?: number | null;
  /** Trip-wide default per-seat advance, below basePriceInr; null clears it on update. */
  advanceAmountInr?: number | null;
  /** Badge copy up to 80 characters; blank or null clears it. */
  groupDiscountLabel?: string | null;
  /** Up to 200 characters; blank or null clears it. */
  reportingTimeLabel?: string | null;
  /** Up to 6000 characters; line breaks are kept; blank or null clears it. */
  malayalamSummary?: string | null;
  coverImageUrl: string;
  coverImageAlt: string;
  galleryImages?: GalleryImage[];
  itinerary?: ItineraryDay[];
  /** Draw the Elevation & Distance Profile from the itinerary's altitude/distance figures. */
  showElevationProfile?: boolean;
  requiresPermit?: boolean;
  /** Base-camp coordinates for the weather card; set both or neither (null clears). */
  latitude?: number | null;
  longitude?: number | null;
  /** Null clears the badge. */
  trailCondition?: TrailCondition | null;
  /** Up to 200 characters; blank or null clears it. */
  trailStatusNote?: string | null;
  inclusions?: string[];
  exclusions?: string[];
  dietOptions?: string[];
  bestSeasons?: string[];
  /** Both are omitted when untouched; null clears them. */
  weatherLocationId?: string | null;
  weatherLocationLabel?: string | null;
  pickupPoints?: PickupPoint[];
  packingList?: PackingCategory[];
  /** Replaces the whole list; omit `id` for new tiers and keep ids of existing ones. */
  packages?: TripPackageInput[];
  /** Replaces the whole rate card; omit `id` for new rows. */
  gearItems?: GearItemInput[];
  /** Optional link to a place in the reusable location library (null clears on update). */
  locationId?: string | null;
  categoryIds?: string[];
  isFeatured?: boolean;
  isPublished?: boolean;
  publishAt?: string | null;
  unpublishAt?: string | null;
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoImageUrl?: string | null;
  seoNoindex?: boolean;
  availabilityStatus?: TripAvailabilityStatus;
  reopensLabel?: string | null;
  seasonalNotice?: string | null;
  /** Up to 4 short tags of 24 characters; blanks and repeats are dropped. */
  vibeBadges?: string[];
  /** Brochure & PDF customizer. */
  brochureTheme?: BrochureTheme;
  brochureCoverLayout?: BrochureCoverLayout;
  routeLabel?: string | null;
  brochureTagline?: string | null;
  tripHighlights?: TripHighlight[];
  hotelDetails?: HotelDetail[];
  /** Null restores the default section map. */
  brochureSections?: BrochureSections | null;
}

export type AdminTripUpdateInput = Partial<AdminTripCreateInput>;

export type BatchStatus = 'OPEN' | 'FULL' | 'CLOSED' | 'CANCELLED';

export interface AdminBatch {
  id: string;
  tripId: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  priceInr: number;
  originalPriceInr: number | null;
  advanceAmountInr?: number | null;
  totalSeats: number;
  bookedSeats: number;
  reservedSeats: number;
  blockedSeats?: number;
  blockedSeatsNote?: string | null;
  bookingClosesAt?: string | null;
  bookingClosed?: boolean;
  seatsLeft: number;
  status: string;
  isPublished: boolean;
  vibeBadges?: string[];
  /** Trek leader / operations manager running this departure. */
  coordinatorAdminId?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminCoordinatorOption {
  id: string;
  fullName: string;
  role: string;
}

export interface AdminBatchCoordinatorResult {
  batch: AdminBatch;
  /** Overlapping departures already run by the same coordinator (assignment still saved). */
  warnings: string[];
}

export interface AdminBatchCreateInput {
  tripId: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  priceInr: number;
  originalPriceInr?: number | null;
  /** Per-seat deposit; must be below priceInr. */
  advanceAmountInr?: number | null;
  totalSeats: number;
  blockedSeats?: number;
  blockedSeatsNote?: string | null;
  bookingClosesAt?: string | null;
  status?: BatchStatus;
  isPublished?: boolean;
  /** Departure-only tags, up to 4 of 24 characters. */
  vibeBadges?: string[];
}

export interface AdminBatchUpdateInput {
  startDate?: string;
  endDate?: string;
  priceInr?: number;
  /** Send null to clear the reference price. */
  originalPriceInr?: number | null;
  /** Send null to stop offering a deposit. */
  advanceAmountInr?: number | null;
  totalSeats?: number;
  blockedSeats?: number;
  blockedSeatsNote?: string | null;
  bookingClosesAt?: string | null;
  status?: BatchStatus;
  isPublished?: boolean;
  /** Replaces the list; [] clears it. */
  vibeBadges?: string[];
}

export interface AdminTravelerSummary {
  id: string;
  fullName: string;
  age?: number | null;
  dob?: string | null;
  gender?: string | null;
  phone?: string | null;
  idProofType?: IdProofType | string | null;
  idProofNumber?: string | null;
  forestPermitTaken?: boolean;
  checkedInAt?: string | null;
  noShowAt?: string | null;
  idPhotoUploaded?: boolean;
}

export interface AdminBookingSummary {
  id: string;
  publicReference: string;
  /** Bumped on every traveller-list change; send it back to detect stale saves. */
  rosterRevision?: number;
  batchId: string;
  status: string;
  seatCount: number;
  complimentarySeats?: number;
  subtotalInr?: number;
  groupDiscountInr?: number;
  promoCode?: string | null;
  promoDiscountInr?: number;
  totalAmountInr: number;
  paymentOption?: 'FULL' | 'ADVANCE';
  upfrontAmountInr?: number;
  balanceDueInr?: number;
  balancePaidAt?: string | null;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint: string | null;
  packageId?: string | null;
  packageName?: string | null;
  packagePickupLocation?: string | null;
  gearAddons?: GearAddon[];
  /** Captured gear (ADDONS) payments; refundable even after the booking is cancelled. */
  gearPayments?: AdminGearPayment[];
  /** Most recent captured offline payment id, if any (for attaching payment proof). */
  latestOfflinePaymentId?: string | null;
  latestOfflinePaymentHasProof?: boolean;
  addonsTotalInr?: number;
  manualDiscountInr?: number;
  manualDiscountReason?: string | null;
  amountPaidInr?: number;
  bookingSource?: BookingSource;
  leadReferralSource?: string | null;
  referredByAdminId?: string | null;
  forestPermitTaken?: boolean;
  offlinePaymentNote?: string | null;
  recordedByAdminId?: string | null;
  enquiryLeadId?: string | null;
  quotationId?: string | null;
  quotationReference?: string | null;
  /** College or company the booking is for; null for retail bookings. */
  organizationId?: string | null;
  /** Organizer contact (may not travel); kept apart from the lead traveller. */
  coordinatorName?: string | null;
  coordinatorPhone?: string | null;
  coordinatorEmail?: string | null;
  checkedInAt?: string | null;
  passAccessToken?: string | null;
  travelers?: AdminTravelerSummary[];
  reservedUntil: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

export type BookingSource = 'WEBSITE' | 'WHATSAPP' | 'PHONE' | 'WALK_IN' | 'INSTAGRAM';

export interface AdminBookingStatusUpdateInput {
  /** COMPLETED is accepted only after the batch has ended; it issues certificates. */
  status: 'CONFIRMED' | 'CANCELLED' | 'COMPLETED';
  reason: string;
}

export type BalancePaymentMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER';

export type OfflinePaymentMethod = 'UPI_DIRECT' | 'BANK_TRANSFER' | 'CASH';

export interface AdminOfflineBookingCreateInput {
  batchId: string;
  bookingSource: Exclude<BookingSource, 'WEBSITE'>;
  leadReferralSource?: string | null;
  seatCount: number;
  complimentarySeats?: number;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint?: string | null;
  packageId?: string | null;
  gear?: GearSelection[];
  travelers?: TravelerInput[];
  manualDiscountInr?: number;
  manualDiscountReason?: string | null;
  redeemPoints?: number;
  amountPaidInr: number;
  paymentMethod: OfflinePaymentMethod;
  offlinePaymentNote?: string | null;
  allowOverbook?: boolean;
  notes?: string | null;
  enquiryLeadId?: string | null;
  quotationId?: string | null;
  seatHoldId?: string | null;
  organizationId?: string | null;
  coordinatorName?: string | null;
  coordinatorPhone?: string | null;
  coordinatorEmail?: string | null;
}

export interface AdminRecordPaymentInput {
  method: OfflinePaymentMethod | 'UPI';
  amountInr: number;
  reference?: string | null;
  note?: string | null;
}

export interface BalancePaymentInput {
  method: BalancePaymentMethod;
  /** Must equal the booking's whole balance due. */
  amountInr: number;
  reference?: string | null;
  note?: string | null;
}

export interface AdminForestPermitUpdateInput {
  forestPermitTaken: boolean;
  travelerId?: string | null;
}

export interface AdminTravelerRosterItemInput {
  id?: string | null;
  fullName: string;
  phone?: string | null;
  age?: number | null;
  dob?: string | null;
  idProofType?: IdProofType | null;
  idProofNumber?: string | null;
  forestPermitTaken: boolean;
}

export interface AdminBookingRosterUpdateInput {
  leadReferralSource?: string | null;
  forestPermitTaken?: boolean | null;
  travelers: AdminTravelerRosterItemInput[];
  expectedRosterRevision?: number | null;
}

export type FinanceEntryKind = 'EXPENSE' | 'MARGIN' | 'OVERHEAD';

export interface AdminFinanceEntryCreateInput {
  kind: FinanceEntryKind;
  category: string;
  batchId?: string | null;
  /** Rupees as a decimal string or number (max 2 decimals); the server stores paise. */
  amountInr: string | number;
  entryDate?: string | null;
  note?: string | null;
  receiptObjectKey?: string | null;
  paidByAdminId?: string | null;
}

export interface AdminFinanceEntryUpdateInput {
  category?: string;
  amountInr?: string | number;
  entryDate?: string;
  note?: string | null;
  receiptObjectKey?: string | null;
  paidByAdminId?: string | null;
}

export interface AdminFinanceEntry {
  id: string;
  kind: FinanceEntryKind;
  category: string;
  batchId: string | null;
  amountPaise: number;
  entryDate: string;
  note: string | null;
  hasReceipt?: boolean;
  approvalStatus?: string;
  decidedByAdminId?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  paidByAdminId?: string | null;
  paidByName?: string | null;
  reimbursedAt?: string | null;
  reimbursedByAdminId?: string | null;
  reimbursementMethod?: string | null;
  reimbursementReference?: string | null;
  batchCode?: string | null;
  tripTitle?: string | null;
  createdByName?: string | null;
  createdByAdminId: string | null;
  updatedByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

/** All money fields are integer paise, computed server-side from persisted records. */
export interface AdminBatchPnlRow {
  batchId: string;
  tripId: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  status: string;
  bookedSeats: number;
  totalSeats: number;
  collectedPaise: number;
  refundedPaise: number;
  marginPaise: number;
  expensePaise: number;
  pendingExpensesPaise?: number;
  taxCollectedPaise?: number;
  expenseByCategoryPaise: Record<string, number>;
  /** Payments that followed moved seats; part of the profit. */
  movedPaise?: number;
  /** Shown only, not part of the profit. */
  creditUsedPaise?: number;
  creditGivenPaise?: number;
  netProfitPaise: number;
}

export interface AdminBatchFinanceResponse {
  pnl: AdminBatchPnlRow;
  entries: AdminFinanceEntry[];
}

export interface AdminMonthlyPnlSummary {
  month: string;
  collectedPaise: number;
  refundedPaise: number;
  marginPaise: number;
  expensePaise: number;
  overheadPaise: number;
  taxCollectedPaise?: number;
  overheadByCategoryPaise: Record<string, number>;
  netProfitPaise: number;
  hasActivity: boolean;
}

export interface AdminFinancePnlResponse {
  month: string;
  summary: AdminMonthlyPnlSummary;
  previous: AdminMonthlyPnlSummary;
  batches: AdminBatchPnlRow[];
  overheads: AdminFinanceEntry[];
}

export interface RefundCreateInput {
  amountPaise?: number | null;
  reason: string;
  /** Set to a gear payment id to refund that payment; omit for the booking payment. */
  paymentId?: string | null;
  cancellationId?: string | null;
  keepSeats?: boolean;
}

export interface AdminGearPayment {
  id: string;
  amountPaise: number;
  status: string;
  /** Already refunded or pending refund. */
  refundedPaise: number;
  createdAt: string;
}

export interface AdminRefundResponse {
  id: string;
  bookingId: string;
  paymentId: string;
  providerRefundId: string | null;
  amountPaise: number;
  status: string;
  reason: string | null;
  processedAt: string | null;
}

export type UploadCategory =
  | 'site_logo'
  | 'hero_banner'
  | 'trip_cover'
  | 'trip_gallery'
  | 'social_moment'
  | 'expense_receipt'
  | 'payment_proof'
  | 'invoice'
  | 'customer_document';

export interface PresignedUploadInput {
  category: UploadCategory;
  filename: string;
  contentType: string;
  fileSize: number;
}

export interface PresignedUploadResponse {
  uploadUrl: string;
  objectKey: string;
  expiresInSeconds: number;
  visibility: 'public' | 'private';
  publicUrl: string | null;
}

export interface AdminTelemetry {
  appEnv: string;
  version: string;
  uptimeSeconds: number;
  databaseStatus: 'connected' | 'unavailable';
  dbLatencyMs: number | null;
  s3PublicConfigured: boolean;
  s3PrivateConfigured: boolean;
  pdfRendererStatus?: 'ok' | 'fonts_missing' | 'libraries_missing' | 'render_failed';
  activeReservationsCount: number;
  confirmedBookingsCount: number;
  collectedRevenueInr?: number;
  pendingBalanceDueInr?: number;
  checkedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorAdminId: string | null;
  /** Acting admin's name and role slug; null for system or deleted actors. */
  actorName?: string | null;
  actorRole?: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  details: Record<string, unknown>;
  createdAt: string;
}

export type PromoDiscountType = 'PERCENT' | 'FLAT';

export interface AdminPromoCode {
  id: string;
  code: string;
  description: string | null;
  discountType: PromoDiscountType;
  discountValue: number;
  maxDiscountInr: number | null;
  minSeats: number;
  minSubtotalInr: number | null;
  startsAt: string | null;
  endsAt: string | null;
  maxUses: number | null;
  maxUsesPerEmail: number | null;
  isActive: boolean;
  /** Empty means every trip. */
  tripIds: string[];
  /** Live holds plus confirmed bookings using this code. */
  uses: number;
  createdAt: string;
  updatedAt: string;
}

export interface AdminPromoCodeCreateInput {
  code: string;
  description?: string | null;
  discountType: PromoDiscountType;
  discountValue: number;
  maxDiscountInr?: number | null;
  minSeats?: number;
  minSubtotalInr?: number | null;
  startsAt?: string | null;
  endsAt?: string | null;
  maxUses?: number | null;
  maxUsesPerEmail?: number | null;
  isActive?: boolean;
  tripIds?: string[];
}

export type AdminPromoCodeUpdateInput = Partial<Omit<AdminPromoCodeCreateInput, 'code'>>;

export type WaitlistOfferStatus = 'WAITING' | 'OFFERED' | 'ACCEPTED' | 'DECLINED' | 'EXPIRED';

/** Sold-out batch waitlist entry (`GET /api/admin/waitlist`). */
export interface AdminWaitlistEntry {
  id: string;
  batchId: string;
  batchCode: string;
  tripTitle: string;
  startDate: string;
  seatsLeft: number;
  name: string;
  email: string;
  phone: string;
  seatsRequested: number;
  whatsappOptIn: boolean;
  /** Set when seats reopened and a notification was attempted. */
  notifiedAt: string | null;
  /** `pending`, `sent:<channel>`, `skipped:<reason>`, or `failed`. */
  notificationStatus: string | null;
  offerStatus?: WaitlistOfferStatus;
  offeredAt?: string | null;
  offerExpiresAt?: string | null;
  offerBookingReference?: string | null;
  createdAt: string;
}

export interface AdminWaitlistOfferLinkResponse {
  entry: AdminWaitlistEntry;
  offerUrl: string;
}

export type TripQuestionStatus = 'PENDING' | 'APPROVED' | 'REJECTED';

export interface AdminTripQuestion {
  id: string;
  tripId: string;
  tripSlug: string;
  tripTitle: string;
  askerName: string;
  askerEmail: string | null;
  questionText: string;
  answerText: string | null;
  answeredAt: string | null;
  status: TripQuestionStatus;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminTripQuestionUpdateInput {
  answerText?: string | null;
  status?: TripQuestionStatus;
  isPublished?: boolean;
}

export type LeadScore = 'HOT' | 'WARM' | 'LOW';
export type LeadStatus =
  | 'NEW'
  | 'CONTACTED'
  | 'QUALIFIED'
  | 'QUOTED'
  | 'CONVERTED'
  | 'CLOSED';

export interface AdminLead {
  id: string;
  fullName: string;
  phone: string;
  interestedTripSlug: string | null;
  preferredMonth: number | null;
  groupSize: string | null;
  organization?: string | null;
  organizationType?: 'COLLEGE' | 'COMPANY' | null;
  /** Directory organization staff linked this lead to. */
  organizationId?: string | null;
  headcount?: number | null;
  sourceChannel: string;
  sourcePage: string | null;
  leadScore: LeadScore;
  status: LeadStatus;
  agentNotes: string | null;
  assigneeAdminId?: string | null;
  assigneeName?: string | null;
  followUpOn?: string | null;
  /** What staff will do on the follow-up date. */
  nextAction?: string | null;
  lostReason?: string | null;
  customerId?: string | null;
  googleSheetSyncedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminLeadUpdateInput {
  status?: LeadStatus;
  agentNotes?: string | null;
  assigneeAdminId?: string | null;
  followUpOn?: string | null;
  /** What staff will do on the follow-up date. */
  nextAction?: string | null;
  lostReason?: string | null;
}

/** Response of `POST /api/admin/uploads/carousel-image`. */
export interface CarouselImageUpload {
  url: string;
  width: number;
  height: number;
  sizeBytes: number;
}

export interface AdminLeadFilters {
  sourceChannel?: string;
  score?: LeadScore;
  status?: LeadStatus;
  search?: string;
  assignee?: string;
  followUp?: 'overdue' | 'today' | 'week';
}

/** Team & Roles (super admin only): `/api/admin/team`. */
export type StaffPayType = 'monthly_salary' | 'per_trip_fee' | 'commission_only' | 'hybrid';

export type StaffCapability =
  | 'can_view_id_photos'
  | 'can_manage_expenses'
  | 'can_issue_refunds'
  | 'can_manage_batches'
  | 'can_edit_cms';

export interface AdminStaffMember {
  id: string;
  fullName: string;
  email: string;
  role: AdminRoleSlug;
  roleName: string;
  isActive: boolean;
  createdAt: string;
  lastLoginAt: string | null;
  phone: string | null;
  bloodGroup: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  certificationNote: string | null;
  payType: StaffPayType;
  monthlySalaryPaise: number;
  perTripFeePaise: number;
  referralCommissionPerSeatPaise: number;
  upiId: string | null;
  permissionOverrides: Partial<Record<StaffCapability, boolean>>;
  twoFactorEnabled?: boolean;
}

/** Profile and pay fields shared by create and update; amounts are decimal INR strings. */
export interface AdminStaffProfileInput {
  phone?: string | null;
  bloodGroup?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  certificationNote?: string | null;
  payType?: StaffPayType;
  monthlySalaryInr?: string;
  perTripFeeInr?: string;
  referralCommissionPerSeatInr?: string;
  upiId?: string | null;
}

export interface StaffPayoutRecord {
  id: string;
  totalPaise: number;
  financeEntryId: string | null;
  recordedAt: string;
}

export interface StaffPayrollLine {
  staffId: string;
  fullName: string;
  role: AdminRoleSlug;
  isActive: boolean;
  payType: StaffPayType;
  upiId: string | null;
  baseSalaryPaise: number;
  tripCount: number;
  tripFeesPaise: number;
  referredBookingsCount: number;
  referredSeatsCount: number;
  earnedCommissionPaise: number;
  totalPaise: number;
  payout: StaffPayoutRecord | null;
}

export interface StaffPayrollResponse {
  month: string;
  lines: StaffPayrollLine[];
  totalDuePaise: number;
  totalPaidPaise: number;
}

export interface AdminRoleOption {
  slug: AdminRoleSlug;
  name: string;
  description: string | null;
}

export interface AdminStaffCreateInput extends AdminStaffProfileInput {
  fullName: string;
  email: string;
  role: AdminRoleSlug;
  password: string;
}

export interface AdminStaffUpdateInput extends AdminStaffProfileInput {
  fullName?: string;
  role?: AdminRoleSlug;
  isActive?: boolean;
  password?: string;
  /** Replaces the whole map; omit a capability to use the role default. */
  permissionOverrides?: Partial<Record<StaffCapability, boolean>>;
}

export type InvitationStatus = 'PENDING' | 'COMPLETED' | 'REVOKED' | 'EXPIRED';
export type InvitationCreatedVia = 'STAFF' | 'COORDINATOR';

export interface AdminInvitation {
  id: string;
  label: string | null;
  status: InvitationStatus;
  createdVia: InvitationCreatedVia;
  expiresAt: string;
  completedAt: string | null;
  lastOpenedAt: string | null;
  opened: boolean;
  travelerName: string | null;
}

export interface InvitationCreated {
  id: string;
  label: string | null;
  expiresAt: string;
  urlToken: string;
}

export interface InvitationCreateResponse {
  items: InvitationCreated[];
  openSlotsAfter: number;
}

export interface GroupProgress {
  seats: number;
  named: number;
  invited: number;
  invitationPending: number;
  invitationCompleted: number;
  invitationExpired: number;
  invitationRevoked: number;
  waiversSigned: number;
  emergencyContacts: number;
  idPhotos: number;
  checkedIn: number;
  missingDetails: number;
  totalAmountInr: number;
  paidAmountInr: number;
  balanceDueInr: number;
}

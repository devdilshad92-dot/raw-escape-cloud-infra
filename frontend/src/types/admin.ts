import type {
  AltitudeScaleConfig,
  BeginnerGuide,
  CostSplitterConfig,
  DepartureHubConfig,
  GalleryImage,
  GearItem,
  HowToReach,
  ItineraryDay,
  LandingSectionConfig,
  LiveWeatherConfig,
  PackingCategory,
  PickupPoint,
  SocialGalleryHeader,
  SocialLink,
  TrailCondition,
  TripPackage,
  WhatsAppTemplatesConfig,
} from './landing';
import type { GearAddon, GearSelection, TravelerInput } from './booking';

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
  | 'content_manager';

export interface AdminProfile {
  id: string;
  email: string;
  fullName: string;
  role: string;
  permissions: string[];
  lastLoginAt: string | null;
}

export interface AdminTokenPayload {
  accessToken: string;
  tokenType: 'bearer';
  expiresIn: number;
  admin: AdminProfile;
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
  liveWeather?: LiveWeatherConfig | null;
  costSplitter?: CostSplitterConfig | null;
  departureHub?: DepartureHubConfig | null;
  altitudeScale?: AltitudeScaleConfig | null;
  enableSquadReferrals?: boolean;
  referralDiscountInr?: number;
  whatsappTemplates?: WhatsAppTemplatesConfig | null;
}

export interface AdminSettingsRecord extends AdminSettingsPayload {
  id: number;
  updatedAt: string;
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
  maxAltitudeM?: number | null;
  showElevationProfile?: boolean;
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
  coverImageUrl: string;
  coverImageAlt: string;
  categoryIds: string[];
  isFeatured: boolean;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AdminTripCreateInput {
  slug: string;
  title: string;
  locationSummary: string;
  durationLabel: string;
  difficulty: string;
  /** Highest point in metres (1–9000), printed on completion certificates; null clears. */
  maxAltitudeM?: number | null;
  showElevationProfile?: boolean;
  latitude?: number | null;
  longitude?: number | null;
  trailCondition?: TrailCondition | null;
  trailStatusNote?: string | null;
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
  coverImageUrl: string;
  coverImageAlt: string;
  galleryImages?: GalleryImage[];
  itinerary?: ItineraryDay[];
  inclusions?: string[];
  exclusions?: string[];
  pickupPoints?: PickupPoint[];
  packingList?: PackingCategory[];
  /** Replaces the whole list; omit `id` for new tiers and keep ids of existing ones. */
  packages?: TripPackageInput[];
  /** Replaces the whole rate card; omit `id` for new rows. */
  gearItems?: GearItemInput[];
  categoryIds?: string[];
  isFeatured?: boolean;
  isPublished?: boolean;
}

export type AdminTripUpdateInput = Partial<Omit<AdminTripCreateInput, 'slug'>>;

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
  seatsLeft: number;
  status: string;
  isPublished: boolean;
  createdAt: string;
  updatedAt: string;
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
  status?: BatchStatus;
  isPublished?: boolean;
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
  status?: BatchStatus;
  isPublished?: boolean;
}

export type BookingSource = 'WEBSITE' | 'WHATSAPP' | 'PHONE' | 'WALK_IN' | 'INSTAGRAM';

export interface AdminBookingSummary {
  id: string;
  publicReference: string;
  batchId: string;
  status: string;
  seatCount: number;
  subtotalInr?: number;
  groupDiscountInr?: number;
  promoCode?: string | null;
  promoDiscountInr?: number;
  manualDiscountInr?: number;
  manualDiscountReason?: string | null;
  totalAmountInr: number;
  amountPaidInr?: number;
  paymentOption?: 'FULL' | 'ADVANCE';
  upfrontAmountInr?: number;
  balanceDueInr?: number;
  balancePaidAt?: string | null;
  bookingSource?: BookingSource;
  offlinePaymentNote?: string | null;
  recordedByAdminId?: string | null;
  checkedInAt?: string | null;
  passAccessToken?: string | null;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint: string | null;
  packageId?: string | null;
  packageName?: string | null;
  packagePickupLocation?: string | null;
  gearAddons?: GearAddon[];
  addonsTotalInr?: number;
  reservedUntil: string | null;
  confirmedAt: string | null;
  createdAt: string;
}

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
  seatCount: number;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint?: string | null;
  packageId?: string | null;
  gear?: GearSelection[];
  travelers?: TravelerInput[];
  manualDiscountInr?: number;
  manualDiscountReason?: string | null;
  amountPaidInr: number;
  paymentMethod: OfflinePaymentMethod;
  offlinePaymentNote?: string | null;
  allowOverbook?: boolean;
  notes?: string | null;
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

export interface RefundCreateInput {
  amountPaise?: number | null;
  reason: string;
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
  activeReservationsCount: number;
  confirmedBookingsCount: number;
  collectedRevenueInr?: number;
  pendingBalanceDueInr?: number;
  checkedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorAdminId: string | null;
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
  createdAt: string;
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

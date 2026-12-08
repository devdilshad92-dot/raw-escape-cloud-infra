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

export interface SocialGalleryConfig {
  heading: string;
  subtitle: string;
  ctaLabel: string;
  ctaUrl: string;
  moments: SocialMoment[];
}

export type LandingSectionKey = 'hero' | 'upcoming_batches' | 'social_gallery';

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


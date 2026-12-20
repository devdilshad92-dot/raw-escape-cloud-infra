import type { AdminBrochureRequest } from './brochure';

// ---------------------------------------------------------------------------
// Content Version History
// ---------------------------------------------------------------------------

export type ContentVersionResource = 'SETTINGS' | 'TRIP';

export interface ContentVersionSummary {
  id: string;
  resourceType: ContentVersionResource;
  resourceId: string;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  label: string | null;
}

export interface ContentVersionDetail extends ContentVersionSummary {
  snapshot: Record<string, unknown>;
  /** Fields a restore would change right now. */
  changedFields: string[];
}

export interface ContentVersionRestoreResult {
  resourceType: ContentVersionResource;
  resourceId: string;
  restoredVersionId: string;
}

// ---------------------------------------------------------------------------
// Content Pages (Landing Pages & Journal Articles)
// ---------------------------------------------------------------------------

export type PageKind = 'LANDING' | 'ARTICLE';
export type PageStatus = 'DRAFT' | 'PUBLISHED';

export interface HeadingBlock {
  type: 'heading';
  level: 2 | 3 | 4;
  text: string;
}

export interface ParagraphBlock {
  type: 'paragraph';
  text: string;
}

export interface ListBlock {
  type: 'list';
  ordered: boolean;
  items: string[];
}

export interface ImageBlock {
  type: 'image';
  url: string;
  alt: string;
  caption?: string | null;
}

export interface QuoteBlock {
  type: 'quote';
  text: string;
  author?: string | null;
}

export interface TripCardsBlock {
  type: 'trip_cards';
  heading?: string | null;
  tripSlugs: string[];
}

export interface CtaBlock {
  type: 'cta';
  label: string;
  href: string;
  heading?: string | null;
  body?: string | null;
}

export type PageBlock =
  | HeadingBlock
  | ParagraphBlock
  | ListBlock
  | ImageBlock
  | QuoteBlock
  | TripCardsBlock
  | CtaBlock;

export interface AdminContentPage {
  id: string;
  kind: PageKind;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  coverImageAlt: string | null;
  blocks: PageBlock[];
  seoTitle: string | null;
  seoDescription: string | null;
  seoImageUrl: string | null;
  seoNoindex: boolean;
  status: PageStatus;
  publishAt: string | null;
  authorAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminContentPageCreateInput {
  kind: PageKind;
  slug: string;
  title: string;
  excerpt?: string | null;
  coverImageUrl?: string | null;
  coverImageAlt?: string | null;
  blocks: PageBlock[];
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoImageUrl?: string | null;
  seoNoindex?: boolean;
  status?: PageStatus;
  publishAt?: string | null;
}

export interface AdminContentPageUpdateInput {
  slug?: string;
  title?: string;
  excerpt?: string | null;
  coverImageUrl?: string | null;
  coverImageAlt?: string | null;
  blocks?: PageBlock[];
  seoTitle?: string | null;
  seoDescription?: string | null;
  seoImageUrl?: string | null;
  seoNoindex?: boolean;
  status?: PageStatus;
  publishAt?: string | null;
}

export interface PublicContentPageSummary {
  kind: PageKind;
  slug: string;
  title: string;
  excerpt: string | null;
  coverImageUrl: string | null;
  coverImageAlt: string | null;
  publishAt: string | null;
  updatedAt: string;
}

export interface PublicContentPageDetail extends PublicContentPageSummary {
  blocks: PageBlock[];
  seoTitle: string | null;
  seoDescription: string | null;
  seoImageUrl: string | null;
  seoNoindex: boolean;
}

// ---------------------------------------------------------------------------
// Redirects
// ---------------------------------------------------------------------------

export interface RedirectItem {
  id: string;
  fromPath: string;
  toPath: string;
  permanent: boolean;
  createdBy: string | null;
  createdAt: string;
}

export interface RedirectCreateInput {
  fromPath: string;
  toPath: string;
  permanent?: boolean;
}

export interface RedirectUpdateInput {
  fromPath?: string;
  toPath?: string;
  permanent?: boolean;
}

export interface PublicRedirectResolve {
  fromPath: string;
  toPath: string;
  permanent: boolean;
}

// ---------------------------------------------------------------------------
// Media Library
// ---------------------------------------------------------------------------

export interface MediaAsset {
  id: string;
  objectKey: string;
  url: string;
  contentType: string;
  size: number;
  width: number | null;
  height: number | null;
  focalX?: number | null;
  focalY?: number | null;
  altText: string;
  tags: string[];
  uploadedBy: string | null;
  createdAt: string;
}

export interface MediaAssetUpdateInput {
  altText?: string;
  tags?: string[];
  /** Send both, or null for both to go back to the centre. */
  focalX?: number | null;
  focalY?: number | null;
}

export interface MediaUsageItem {
  resourceType: string;
  resourceId: string;
  label: string;
  field: string;
}

export interface MediaUsageResponse {
  assetId: string;
  url: string;
  usages: MediaUsageItem[];
}

// ---------------------------------------------------------------------------
// Brochure Presets
// ---------------------------------------------------------------------------

export interface BrochurePreset {
  id: string;
  name: string;
  config: AdminBrochureRequest;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface BrochurePresetCreateInput {
  name: string;
  config: AdminBrochureRequest;
}

export interface BrochurePresetUpdateInput {
  name?: string;
  config?: AdminBrochureRequest;
}

// ---------------------------------------------------------------------------
// Customer Portal & Change Requests
// ---------------------------------------------------------------------------

export type ChangeRequestKind = 'DATE_CHANGE' | 'CANCELLATION' | 'DETAILS' | 'OTHER';
export type ChangeRequestStatus = 'OPEN' | 'APPROVED' | 'DECLINED' | 'DONE';
export type ChangeRequestDecision = 'APPROVED' | 'DECLINED' | 'DONE';

export interface PortalSessionRequest {
  publicReference: string;
  email: string;
}

export interface PortalSessionResponse {
  token: string;
  expiresInSeconds: number;
  publicReference: string;
}

export interface ChangeRequestCreateInput {
  kind: ChangeRequestKind;
  message: string;
}

export interface ChangeRequestItem {
  id: string;
  bookingId: string;
  kind: ChangeRequestKind;
  message: string;
  status: ChangeRequestStatus;
  staffNote: string | null;
  handledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AdminChangeRequestItem extends ChangeRequestItem {
  handledBy: string | null;
  publicReference: string;
  tripTitle: string;
  batchCode: string;
  leadName: string;
  startDate: string;
}

export interface AdminChangeRequestUpdateInput {
  status: ChangeRequestDecision;
  staffNote?: string | null;
}

export interface PortalTripSummary {
  bookingId: string;
  publicReference: string;
  status: string;
  tripSlug: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  seatCount: number;
  totalAmountInr: number;
  balanceDueInr: number;
  shareToken: string;
  /** Newest first, answered ones included. */
  changeRequests: ChangeRequestItem[];
}

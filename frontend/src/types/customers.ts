import type { BrochureTemplateKey } from './brochure';
import type { LoyaltyEntry } from './loyaltyMessaging';

export interface CustomerSearchRequest {
  query?: string | null;
  tag?: string | null;
  page?: number;
  pageSize?: number;
}

export interface CustomerListItem {
  id: string;
  phone: string;
  fullName: string;
  email: string | null;
  tags: string[];
  marketingConsent: boolean;
  bookingsCount: number;
  tripsCompleted: number;
  lastTripDate: string | null;
  outstandingBalanceInr: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomerSearchResponse {
  items: CustomerListItem[];
  total: number;
  page: number;
  pageSize: number;
}

export interface CustomerBookingItem {
  id: string;
  publicReference: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  seatCount: number;
  status: string;
  totalAmountInr: number;
  balanceDueInr: number;
}

export interface CustomerLeadItem {
  id: string;
  interestedTripSlug: string | null;
  status: string;
  leadScore: string;
  sourceChannel: string;
  followUpOn: string | null;
  createdAt: string;
}

export interface CustomerQuotationItem {
  id: string;
  reference: string;
  tripId: string;
  tripTitle: string;
  seatCount: number;
  totalInr: number;
  validUntil: string;
  status: QuotationStatus;
  createdAt: string;
}

export interface CustomerMessageItem {
  id: string;
  channel: string;
  status: string;
  templateName: string | null;
  campaignName: string | null;
  sentBy: string | null;
  createdAt: string;
  purpose?: string | null;
  /** Automated sends only: SENT, DELIVERED, READ or FAILED from Meta. */
  deliveryStatus?: string | null;
  deliveryUpdatedAt?: string | null;
}

export interface CustomerDetailResponse {
  id: string;
  phone: string;
  fullName: string;
  email: string | null;
  tags: string[];
  notes: string | null;
  marketingConsent: boolean;
  marketingConsentAt: string | null;
  marketingConsentSource: string | null;
  mergedIntoId: string | null;
  createdAt: string;
  updatedAt: string;
  lifetimeCapturedPaise: number;
  lifetimeRefundedPaise: number;
  lifetimeNetPaise: number;
  lifetimeNetInr: number;
  bookings: CustomerBookingItem[];
  leads: CustomerLeadItem[];
  quotations: CustomerQuotationItem[];
  loyaltyEnabled?: boolean;
  loyaltyBalance?: number;
  loyaltyTier?: string | null;
  loyaltyEntries?: LoyaltyEntry[];
  messages?: CustomerMessageItem[];
}

export interface CustomerUpdateInput {
  fullName?: string | null;
  email?: string | null;
  tags?: string[] | null;
  notes?: string | null;
  marketingConsent?: boolean | null;
}

export interface CustomerMergeCandidate {
  id: string;
  phone: string;
  fullName: string;
  email: string | null;
  matchReason: string;
  createdAt: string;
}

export interface CustomerMergeInput {
  duplicateId: string;
  reason: string;
}

export interface CustomerMergeResponse {
  survivorId: string;
  duplicateId: string;
  bookingsMoved: number;
  leadsMoved: number;
  quotationsMoved: number;
  marketingConsent: boolean;
  tags: string[];
}

export type QuotationStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'DECLINED';

export interface QuotationItem {
  label: string;
  quantity: number;
  unitAmountInr: number;
}

/** SIMPLE is the plain itemised quotation; every other value is a brochure design. */
export type QuotationDesign = 'SIMPLE' | BrochureTemplateKey;

export interface QuotationOptionInput {
  name: string;
  description: string;
  recommended: boolean;
  items: QuotationItem[];
  discountInr: number;
}

export interface QuotationOption extends QuotationOptionInput {
  key: string;
  totalInr: number;
}

export interface QuotationInstalment {
  label: string;
  percent: number;
  dueDate: string | null;
}

/** What the customer did on the link to the current revision. */
export interface QuotationActivity {
  openCount: number;
  lastOpenedAt: string | null;
  downloadCount: number;
  changeRequest: string | null;
  changeRequestedAt: string | null;
}

export interface QuotationVersion {
  revision: number;
  issuedAt: string;
  totalInr: number;
  validUntil: string;
  pdfSizeBytes: number;
}

export interface QuotationShare {
  /** Shown once; the server keeps only a hash of the token. */
  path: string;
  expiresAt: string;
}

/** Quotations first sent in the period, and how far each one got. */
export interface QuotationAnalytics {
  days: number;
  sent: number;
  opened: number;
  downloaded: number;
  changesRequested: number;
  accepted: number;
  acceptedOnline: number;
  declined: number;
  acceptedTotalInr: number;
  medianHoursToOpen: number | null;
  medianHoursToAccept: number | null;
}

export interface QuotationCreateInput {
  leadId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  tripId: string;
  batchId?: string | null;
  seatCount: number;
  complimentarySeats?: number;
  items: QuotationItem[];
  discountInr?: number;
  validUntil: string;
  note?: string | null;
  design?: QuotationDesign;
  options?: QuotationOptionInput[];
  paymentSchedule?: QuotationInstalment[];
}

export interface QuotationUpdateInput {
  customerName?: string | null;
  customerPhone?: string | null;
  tripId?: string | null;
  batchId?: string | null;
  seatCount?: number | null;
  complimentarySeats?: number | null;
  items?: QuotationItem[] | null;
  discountInr?: number | null;
  validUntil?: string | null;
  note?: string | null;
  design?: QuotationDesign;
  options?: QuotationOptionInput[];
  paymentSchedule?: QuotationInstalment[];
}

export interface QuotationResponse {
  id: string;
  reference: string;
  leadId: string | null;
  customerId: string | null;
  customerName: string;
  customerPhone: string | null;
  tripId: string;
  tripTitle: string;
  batchId: string | null;
  batchCode: string | null;
  batchStartDate: string | null;
  batchEndDate: string | null;
  seatCount: number;
  complimentarySeats: number;
  bookingId: string | null;
  bookingReference: string | null;
  items: QuotationItem[];
  discountInr: number;
  totalInr: number;
  validUntil: string;
  status: QuotationStatus;
  expired: boolean;
  note: string | null;
  design: QuotationDesign;
  options: QuotationOption[];
  paymentSchedule: QuotationInstalment[];
  revision: number;
  acceptedOptionKey: string | null;
  acceptedAt: string | null;
  shareExpiresAt: string | null;
  activity: QuotationActivity;
  /** Issued copies, newest first. A sent quotation with none predates kept copies. */
  versions: QuotationVersion[];
  sentAt: string | null;
  createdByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

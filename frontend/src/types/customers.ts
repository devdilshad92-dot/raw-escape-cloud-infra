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

export interface QuotationCreateInput {
  leadId?: string | null;
  customerName: string;
  customerPhone?: string | null;
  tripId: string;
  batchId?: string | null;
  seatCount: number;
  items: QuotationItem[];
  discountInr?: number;
  validUntil: string;
  note?: string | null;
}

export interface QuotationUpdateInput {
  customerName?: string | null;
  customerPhone?: string | null;
  tripId?: string | null;
  batchId?: string | null;
  seatCount?: number | null;
  items?: QuotationItem[] | null;
  discountInr?: number | null;
  validUntil?: string | null;
  note?: string | null;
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
  items: QuotationItem[];
  discountInr: number;
  totalInr: number;
  validUntil: string;
  status: QuotationStatus;
  expired: boolean;
  note: string | null;
  sentAt: string | null;
  createdByAdminId: string | null;
  createdAt: string;
  updatedAt: string;
}

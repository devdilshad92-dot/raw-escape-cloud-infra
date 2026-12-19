export type BillingKind = 'INVOICE' | 'PAYMENT_RECEIPT' | 'REFUND_RECEIPT';
export type BillingState = 'DRAFT' | 'ISSUED' | 'VOID';
export type BillingPaymentStatus =
  | 'UNPAID'
  | 'PARTIALLY_PAID'
  | 'PAID'
  | 'PARTIALLY_REFUNDED'
  | 'REFUNDED';
export type TaxTreatment = 'GST' | 'NON_GST';
export type PricingMethod = 'INCLUSIVE' | 'EXCLUSIVE';

export interface GstConfig {
  enabled: boolean;
  legalName: string | null;
  gstin: string | null;
  registeredAddress: string | null;
  registrationState: string | null;
  effectiveDate: string | null;
  sacCode: string | null;
  rateBps: number | null;
  pricingMethod: PricingMethod | null;
  taxTreatmentConfirmed: boolean;
  taxTreatmentConfirmedNote: string | null;
}

export interface InvoicingConfig {
  businessName: string | null;
  businessAddress: string | null;
  businessEmail: string | null;
  businessPhone: string | null;
  logoUrl: string | null;
  invoicePrefix: string;
  receiptPrefix: string;
  invoiceFooter: string | null;
  terms: string | null;
  paymentInstructions: string | null;
  signatureImageId?: string | null;
  stampImageId?: string | null;
  signatoryName?: string | null;
  signatoryTitle?: string | null;
  gst: GstConfig;
}

export interface BillingImage {
  id: string;
  kind: string;
  dataUri: string;
}

export interface GstStateOption {
  code: string;
  name: string;
  isUtgst: boolean;
}

export interface BillingMetaResponse {
  invoicePrefix: string;
  receiptPrefix: string;
  gstEnabled: boolean;
  gstActive: boolean;
  registrationState: string | null;
  states: GstStateOption[];
}

export interface InvoiceOptions {
  placeOfSupply?: string | null;
  customerGstin?: string | null;
  customerLegalName?: string | null;
  customerAddress?: string | null;
  taxTreatment?: TaxTreatment | null;
  taxNote?: string | null;
}

export interface InvoiceIssueRequest extends InvoiceOptions {
  asDraft?: boolean;
}

export interface DocumentVoidRequest {
  reason: string;
}

export interface DocumentCorrectRequest extends InvoiceOptions {
  reason: string;
}

export interface BillingDocumentSearchRequest {
  q?: string | null;
  kind?: BillingKind | null;
  state?: BillingState | null;
  paymentStatus?: BillingPaymentStatus | null;
  dateFrom?: string | null;
  dateTo?: string | null;
  tripId?: string | null;
  batchId?: string | null;
  bookingId?: string | null;
  page?: number;
  pageSize?: number;
}

export interface BillingDocumentItem {
  id: string;
  kind: BillingKind;
  state: BillingState;
  number: string | null;
  fyStartYear: number | null;
  bookingId: string;
  paymentId: string | null;
  refundId: string | null;
  amountPaise: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  isGst: boolean;
  issueDate: string | null;
  issuedAt: string | null;
  voidReason: string | null;
  voidedAt: string | null;
  replacesDocumentId: string | null;
  replacesNumber: string | null;
  replacedByNumber: string | null;
  isShared: boolean;
  shareExpiresAt: string | null;
  createdAt: string;
  bookingReference: string;
  customerName: string;
  tripTitle: string;
  batchCode: string;
  paymentStatus: BillingPaymentStatus;
  isOutdated: boolean;
}

export interface BillingSearchSummary {
  invoicedPaise: number;
  receivedPaise: number;
  refundedPaise: number;
  taxPaise: number;
}

export interface BillingSearchResponse {
  items: BillingDocumentItem[];
  total: number;
  page: number;
  pageSize: number;
  summary: BillingSearchSummary;
}

export interface BillingPaymentHistoryRow {
  id: string;
  purpose: string;
  method: string;
  reference: string;
  amountPaise: number;
  capturedAt: string | null;
}

export interface BillingRefundHistoryRow {
  id: string;
  paymentId: string;
  reference: string | null;
  reason: string | null;
  amountPaise: number;
  processedAt: string | null;
}

export interface BillingAuditHistoryRow {
  action: string;
  at: string;
  adminName: string | null;
  reason: string | null;
}

/** Snapshot keys are stored in snake_case inside the immutable JSON snapshot. */
export interface BillingDocumentSnapshot {
  schema_version?: number;
  title?: string;
  subtitle?: string | null;
  business?: {
    name?: string | null;
    address?: string | null;
    email?: string | null;
    phone?: string | null;
    logo_url?: string | null;
    footer?: string | null;
    terms?: string | null;
    payment_instructions?: string | null;
  };
  customer?: {
    name?: string | null;
    phone?: string | null;
    email?: string | null;
    gstin?: string | null;
    legal_name?: string | null;
    address?: string | null;
  };
  booking_reference?: string;
  trip?: {
    title?: string;
    batch_code?: string;
    start_date?: string;
    end_date?: string;
    package_name?: string | null;
    seat_count?: number;
  };
  totals?: {
    total_paise?: number;
    paid_paise?: number;
    refunded_paise?: number;
    balance_paise?: number;
    as_on_date?: string;
  };
  tax?: {
    place_of_supply?: string;
    place_of_supply_name?: string;
    sac_code?: string;
    rate_label?: string;
    sgst_label?: string;
    taxable_paise?: number;
    cgst_paise?: number;
    sgst_paise?: number;
    igst_paise?: number;
    total_paise?: number;
    customer_gstin?: string | null;
    customer_legal_name?: string | null;
    customer_address?: string | null;
    tax_treatment_note?: string | null;
  } | null;
  tax_note_line?: string | null;
  replaces_number?: string | null;
  options?: {
    place_of_supply?: string | null;
    customer_gstin?: string | null;
    customer_legal_name?: string | null;
    customer_address?: string | null;
    tax_treatment?: TaxTreatment | null;
    tax_note?: string | null;
  };
}

export interface BillingDocumentDetailResponse {
  item: BillingDocumentItem;
  snapshot: BillingDocumentSnapshot | null;
  payments: BillingPaymentHistoryRow[];
  refunds: BillingRefundHistoryRow[];
  auditHistory: BillingAuditHistoryRow[];
}

export interface BookingEligiblePayment {
  id: string;
  purpose: string;
  method: string;
  reference: string;
  amountPaise: number;
  capturedAt: string | null;
  liveDocumentId: string | null;
}

export interface BookingEligibleRefund {
  id: string;
  paymentId: string;
  reference: string | null;
  reason: string | null;
  amountPaise: number;
  processedAt: string | null;
  liveDocumentId: string | null;
}

export interface BookingDocumentsResponse {
  documents: BillingDocumentItem[];
  payments: BookingEligiblePayment[];
  refunds: BookingEligibleRefund[];
  canInvoice: boolean;
  cannotInvoiceReason: string | null;
}

export interface DocumentShareResponse {
  path: string;
  expiresAt: string;
}

export interface GstReportRequest {
  dateFrom: string;
  dateTo: string;
}

export interface GstReportRow {
  month: string;
  rateBps: number;
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  count: number;
}

export interface GstReportTotals {
  taxablePaise: number;
  cgstPaise: number;
  sgstPaise: number;
  igstPaise: number;
  count: number;
}

export interface GstReportResponse {
  dateFrom: string;
  dateTo: string;
  totals: GstReportTotals;
  rows: GstReportRow[];
}

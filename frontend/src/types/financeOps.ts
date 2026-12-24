/**
 * Types for Task 11/12: vendors, bills, payments, statements,
 * expense approval decisions, receivables aging, and internal payment reconciliation.
 */

export type VendorCategory =
  | 'TRANSPORT'
  | 'STAY'
  | 'FOOD'
  | 'GUIDE'
  | 'GEAR'
  | 'PERMIT'
  | 'OTHER';

export type VendorPaymentMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER';

export interface VendorDirectoryItem {
  id: string;
  name: string;
  category: VendorCategory | string;
  contactName: string | null;
  phone: string | null;
}

export interface VendorSummary {
  id: string;
  name: string;
  category: VendorCategory | string;
  contactName: string | null;
  phone: string | null;
  paymentDetails: string | null;
  notes: string | null;
  isActive: boolean;
  billedPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  overduePaise: number;
  createdAt: string;
  updatedAt: string;
}

export interface VendorCreateInput {
  name: string;
  category: VendorCategory;
  contactName?: string | null;
  phone?: string | null;
  paymentDetails?: string | null;
  notes?: string | null;
}

export interface VendorUpdateInput {
  name?: string;
  category?: VendorCategory;
  contactName?: string | null;
  phone?: string | null;
  paymentDetails?: string | null;
  notes?: string | null;
  isActive?: boolean;
}

export interface VendorPayment {
  id: string;
  billId: string;
  amountPaise: number;
  method: VendorPaymentMethod | string;
  reference: string | null;
  paidOn: string;
  idempotencyKey: string;
  createdByAdminId: string | null;
  createdAt: string;
  voidedAt?: string | null;
  voidedByAdminId?: string | null;
  voidReason?: string | null;
}

export interface VendorPaymentCreateInput {
  amountInr: string;
  method: VendorPaymentMethod;
  reference?: string | null;
  paidOn?: string | null;
}

export interface VendorBill {
  id: string;
  vendorId: string;
  batchId: string | null;
  billNumber: string | null;
  description: string;
  amountPaise: number;
  paidPaise: number;
  outstandingPaise: number;
  billDate: string;
  dueDate: string | null;
  financeEntryId: string | null;
  createdByAdminId: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
  payments: VendorPayment[];
}

export interface VendorBillCreateInput {
  batchId?: string | null;
  billNumber?: string | null;
  description: string;
  amountInr: string;
  billDate?: string | null;
  dueDate?: string | null;
}

export interface VendorBillUpdateInput {
  batchId?: string | null;
  billNumber?: string | null;
  description?: string;
  amountInr?: string;
  billDate?: string;
  dueDate?: string | null;
}

export interface VendorDetail extends VendorSummary {
  bills: VendorBill[];
}

export interface VendorStatementRow {
  entryDate: string;
  entryType: 'BILL' | 'PAYMENT';
  reference: string | null;
  description: string;
  billPaise: number;
  paymentPaise: number;
  runningBalancePaise: number;
}

export interface VendorStatement {
  vendorId: string;
  vendorName: string;
  fromDate: string | null;
  toDate: string;
  openingBalancePaise: number;
  closingBalancePaise: number;
  rows: VendorStatementRow[];
}

export interface FinanceEntryDecisionInput {
  decision: 'APPROVED' | 'REJECTED';
  note?: string | null;
}

export type ReceivableBucketName = 'overdue' | '0-3' | '4-7' | '8-30' | 'later';

export interface ReceivableBucketSummary {
  bucket: ReceivableBucketName;
  count: number;
  totalBalancePaise: number;
}

export interface ReceivableRow {
  bookingId: string;
  reference: string;
  leadName: string;
  phone: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  daysToDeparture: number;
  bucket: ReceivableBucketName;
  totalPaise: number;
  paidPaise: number;
  balancePaise: number;
  /** From the agreed payment schedule, when it is in good order. */
  nextDueOn?: string | null;
  nextDuePaise?: number;
  overduePaise?: number;
}

export interface ReceivablesResponse {
  asOfDate: string;
  totalBalancePaise: number;
  buckets: ReceivableBucketSummary[];
  rows: ReceivableRow[];
}

export type ReconciliationStateFilter = 'open' | 'done' | 'all';

export interface ReconciliationRow {
  paymentId: string;
  bookingId: string;
  bookingReference: string;
  bookingStatus: string;
  provider: string;
  providerOrderId: string;
  providerPaymentId: string | null;
  amountPaise: number;
  capturedAt: string | null;
  reconciledAt: string | null;
  reconciledByAdminId: string | null;
  settlementReference: string | null;
  failureReason: string | null;
  amountMismatch: boolean;
  missingProviderId: boolean;
  bookingNotConfirmed: boolean;
  hasFailureReason: boolean;
}

export interface ReconciliationListResponse {
  providerChecked: boolean;
  rows: ReconciliationRow[];
}

export interface ReconciliationMarkInput {
  paymentIds: string[];
  settlementReference?: string | null;
  reconciled: boolean;
}

export interface ReconciliationMarkResponse {
  updated: number;
  providerChecked: boolean;
}

export interface WebhookEventSummary {
  id: string;
  provider: string;
  eventType: string;
  status: string;
  receivedAt: string;
  eventIdSuffix: string;
}

export interface WebhookHistoryResponse {
  lastReceivedAt: string | null;
  total: number;
  page: number;
  pageSize: number;
  items: WebhookEventSummary[];
}

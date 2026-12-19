import { adminRequest } from './adminCmsApi';
import type { AdminFinanceEntry } from '../types/admin';
import type {
  FinanceEntryDecisionInput,
  ReceivablesResponse,
  ReconciliationListResponse,
  ReconciliationMarkInput,
  ReconciliationMarkResponse,
  ReconciliationStateFilter,
  VendorBill,
  VendorBillCreateInput,
  VendorBillUpdateInput,
  VendorCreateInput,
  VendorDetail,
  VendorDirectoryItem,
  VendorPayment,
  VendorPaymentCreateInput,
  VendorStatement,
  VendorSummary,
  VendorUpdateInput,
  WebhookHistoryResponse,
} from '../types/financeOps';

const XLSX_ACCEPT = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** Generate a fresh Idempotency-Key for a payment form opening. */
export function newIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `vp-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** --- Vendors --- */

export function fetchVendorDirectory(
  token: string,
  category?: string,
  signal?: AbortSignal,
): Promise<VendorDirectoryItem[]> {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  const qs = params.toString();
  return readJson<VendorDirectoryItem[]>(
    `/api/admin/vendors/directory${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load vendor directory.',
  );
}

export function fetchVendors(
  token: string,
  opts: { includeInactive?: boolean; category?: string; search?: string } = {},
  signal?: AbortSignal,
): Promise<VendorSummary[]> {
  const params = new URLSearchParams();
  if (opts.includeInactive) params.set('include_inactive', 'true');
  if (opts.category) params.set('category', opts.category);
  if (opts.search?.trim()) params.set('search', opts.search.trim());
  const qs = params.toString();
  return readJson<VendorSummary[]>(
    `/api/admin/vendors${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load vendors.',
  );
}

export function fetchVendorDetail(
  token: string,
  vendorId: string,
  signal?: AbortSignal,
): Promise<VendorDetail> {
  return readJson<VendorDetail>(
    `/api/admin/vendors/${encodeURIComponent(vendorId)}`,
    token,
    { signal },
    'Unable to load vendor details.',
  );
}

export function createVendor(
  token: string,
  payload: VendorCreateInput,
): Promise<VendorSummary> {
  return readJson<VendorSummary>(
    '/api/admin/vendors',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create vendor.',
  );
}

export function updateVendor(
  token: string,
  vendorId: string,
  payload: VendorUpdateInput,
): Promise<VendorSummary> {
  return readJson<VendorSummary>(
    `/api/admin/vendors/${encodeURIComponent(vendorId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update vendor.',
  );
}

export function createVendorBill(
  token: string,
  vendorId: string,
  payload: VendorBillCreateInput,
): Promise<VendorBill> {
  return readJson<VendorBill>(
    `/api/admin/vendors/${encodeURIComponent(vendorId)}/bills`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create vendor bill.',
  );
}

export function updateVendorBill(
  token: string,
  billId: string,
  payload: VendorBillUpdateInput,
): Promise<VendorBill> {
  return readJson<VendorBill>(
    `/api/admin/vendors/bills/${encodeURIComponent(billId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update vendor bill.',
  );
}

export function cancelVendorBill(
  token: string,
  billId: string,
): Promise<VendorBill> {
  return readJson<VendorBill>(
    `/api/admin/vendors/bills/${encodeURIComponent(billId)}/cancel`,
    token,
    { method: 'POST' },
    'Unable to cancel vendor bill.',
  );
}

export function recordVendorPayment(
  token: string,
  billId: string,
  payload: VendorPaymentCreateInput,
  idempotencyKey: string,
): Promise<VendorPayment> {
  return readJson<VendorPayment>(
    `/api/admin/vendors/bills/${encodeURIComponent(billId)}/payments`,
    token,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    },
    'Unable to record vendor payment.',
  );
}

export function voidVendorPayment(
  token: string,
  paymentId: string,
  reason: string,
): Promise<VendorPayment> {
  return readJson<VendorPayment>(
    `/api/admin/vendors/payments/${encodeURIComponent(paymentId)}/void`,
    token,
    {
      method: 'POST',
      body: JSON.stringify({ reason }),
    },
    'Unable to cancel vendor payment.',
  );
}

export function fetchVendorStatement(
  token: string,
  vendorId: string,
  opts: { from?: string; to?: string } = {},
  signal?: AbortSignal,
): Promise<VendorStatement> {
  const params = new URLSearchParams();
  if (opts.from) params.set('from', opts.from);
  if (opts.to) params.set('to', opts.to);
  const qs = params.toString();
  return readJson<VendorStatement>(
    `/api/admin/vendors/${encodeURIComponent(vendorId)}/statement${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load vendor statement.',
  );
}

export async function downloadVendorStatementXlsx(
  token: string,
  vendorId: string,
  opts: { from?: string; to?: string } = {},
): Promise<Blob> {
  const params = new URLSearchParams();
  if (opts.from) params.set('from', opts.from);
  if (opts.to) params.set('to', opts.to);
  const qs = params.toString();
  const res = await adminRequest(
    `/api/admin/vendors/${encodeURIComponent(vendorId)}/statement.xlsx${qs ? `?${qs}` : ''}`,
    token,
    { headers: { Accept: XLSX_ACCEPT } },
    'Unable to download vendor statement.',
  );
  return res.blob();
}

/** --- Expense approvals --- */

export function fetchPendingApprovals(
  token: string,
  signal?: AbortSignal,
): Promise<AdminFinanceEntry[]> {
  return readJson<AdminFinanceEntry[]>(
    '/api/admin/finance/approvals',
    token,
    { signal },
    'Unable to load pending expense approvals.',
  );
}

export function decideFinanceEntry(
  token: string,
  entryId: string,
  payload: FinanceEntryDecisionInput,
): Promise<AdminFinanceEntry> {
  return readJson<AdminFinanceEntry>(
    `/api/admin/finance/entries/${encodeURIComponent(entryId)}/decision`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save approval decision.',
  );
}

/** --- Receivables aging --- */

export function fetchReceivables(
  token: string,
  signal?: AbortSignal,
): Promise<ReceivablesResponse> {
  return readJson<ReceivablesResponse>(
    '/api/admin/finance/receivables',
    token,
    { signal },
    'Unable to load receivables.',
  );
}

export async function downloadReceivablesXlsx(token: string): Promise<Blob> {
  const res = await adminRequest(
    '/api/admin/finance/receivables.xlsx',
    token,
    { headers: { Accept: XLSX_ACCEPT } },
    'Unable to export receivables.',
  );
  return res.blob();
}

/** --- Internal payment reconciliation --- */

export function fetchReconciliation(
  token: string,
  opts: { from?: string; to?: string; state?: ReconciliationStateFilter } = {},
  signal?: AbortSignal,
): Promise<ReconciliationListResponse> {
  const params = new URLSearchParams();
  if (opts.from) params.set('from', opts.from);
  if (opts.to) params.set('to', opts.to);
  if (opts.state) params.set('state', opts.state);
  const qs = params.toString();
  return readJson<ReconciliationListResponse>(
    `/api/admin/finance/reconciliation${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load reconciliation records.',
  );
}

export function markReconciliation(
  token: string,
  payload: ReconciliationMarkInput,
): Promise<ReconciliationMarkResponse> {
  return readJson<ReconciliationMarkResponse>(
    '/api/admin/finance/reconciliation/mark',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to update reconciliation status.',
  );
}

/** --- Payment webhook history --- */

export function fetchWebhookHistory(
  token: string,
  opts: { status?: string; type?: string; days?: number; page?: number; pageSize?: number } = {},
  signal?: AbortSignal,
): Promise<WebhookHistoryResponse> {
  const params = new URLSearchParams();
  if (opts.status) params.set('status', opts.status);
  if (opts.type) params.set('type', opts.type);
  if (opts.days) params.set('days', String(opts.days));
  if (opts.page) params.set('page', String(opts.page));
  if (opts.pageSize) params.set('pageSize', String(opts.pageSize));
  const qs = params.toString();
  return readJson<WebhookHistoryResponse>(
    `/api/admin/payments/webhooks${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load webhook history.',
  );
}

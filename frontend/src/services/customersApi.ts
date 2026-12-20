import { adminRequest } from './adminCmsApi';
import type {
  CustomerDetailResponse,
  CustomerMergeCandidate,
  CustomerMergeInput,
  CustomerMergeResponse,
  CustomerSearchRequest,
  CustomerSearchResponse,
  CustomerUpdateInput,
  QuotationAnalytics,
  QuotationCreateInput,
  QuotationResponse,
  QuotationShare,
  QuotationStatus,
  QuotationUpdateInput,
} from '../types/customers';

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

/** --- Customers --- */

export function searchCustomers(
  token: string,
  payload: CustomerSearchRequest,
  signal?: AbortSignal,
): Promise<CustomerSearchResponse> {
  return readJson<CustomerSearchResponse>(
    '/api/admin/customers/search',
    token,
    { method: 'POST', body: JSON.stringify(payload), signal },
    'Unable to search customers.',
  );
}

export function fetchCustomerTags(
  token: string,
  signal?: AbortSignal,
): Promise<string[]> {
  return readJson<string[]>(
    '/api/admin/customers/tags',
    token,
    { signal },
    'Unable to load customer tags.',
  );
}

export function fetchCustomerDetail(
  token: string,
  customerId: string,
  signal?: AbortSignal,
): Promise<CustomerDetailResponse> {
  return readJson<CustomerDetailResponse>(
    `/api/admin/customers/${encodeURIComponent(customerId)}`,
    token,
    { signal },
    'Unable to load customer profile.',
  );
}

export function updateCustomer(
  token: string,
  customerId: string,
  payload: CustomerUpdateInput,
): Promise<CustomerDetailResponse> {
  return readJson<CustomerDetailResponse>(
    `/api/admin/customers/${encodeURIComponent(customerId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update customer profile.',
  );
}

export function fetchCustomerMergeCandidates(
  token: string,
  customerId: string,
  signal?: AbortSignal,
): Promise<CustomerMergeCandidate[]> {
  return readJson<CustomerMergeCandidate[]>(
    `/api/admin/customers/${encodeURIComponent(customerId)}/merge-candidates`,
    token,
    { signal },
    'Unable to load duplicate candidates.',
  );
}

export function mergeCustomers(
  token: string,
  survivorId: string,
  payload: CustomerMergeInput,
): Promise<CustomerMergeResponse> {
  return readJson<CustomerMergeResponse>(
    `/api/admin/customers/${encodeURIComponent(survivorId)}/merge`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to merge customers.',
  );
}

/** --- Quotations --- */

export function fetchQuotations(
  token: string,
  filters: { leadId?: string; status?: QuotationStatus } = {},
  signal?: AbortSignal,
): Promise<QuotationResponse[]> {
  const qs = new URLSearchParams();
  if (filters.leadId) qs.set('leadId', filters.leadId);
  if (filters.status) qs.set('status', filters.status);
  const query = qs.toString();
  return readJson<QuotationResponse[]>(
    `/api/admin/quotations${query ? `?${query}` : ''}`,
    token,
    { signal },
    'Unable to load quotations.',
  );
}

export function fetchQuotationAnalytics(
  token: string,
  days: number,
  signal?: AbortSignal,
): Promise<QuotationAnalytics> {
  return readJson<QuotationAnalytics>(
    `/api/admin/quotations/analytics?days=${days}`,
    token,
    { signal },
    'Unable to load proposal numbers.',
  );
}

export function fetchQuotation(
  token: string,
  quotationId: string,
  signal?: AbortSignal,
): Promise<QuotationResponse> {
  return readJson<QuotationResponse>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}`,
    token,
    { signal },
    'Unable to load quotation.',
  );
}

export function createQuotation(
  token: string,
  payload: QuotationCreateInput,
): Promise<QuotationResponse> {
  return readJson<QuotationResponse>(
    '/api/admin/quotations',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create quotation.',
  );
}

export function updateQuotation(
  token: string,
  quotationId: string,
  payload: QuotationUpdateInput,
): Promise<QuotationResponse> {
  return readJson<QuotationResponse>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update quotation.',
  );
}

export function transitionQuotationStatus(
  token: string,
  quotationId: string,
  status: QuotationStatus,
  /** Which package the customer took, when accepting a quotation with options. */
  optionKey?: string,
): Promise<QuotationResponse> {
  return readJson<QuotationResponse>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}/status`,
    token,
    { method: 'POST', body: JSON.stringify(optionKey ? { status, optionKey } : { status }) },
    'Unable to update quotation status.',
  );
}

/** Reopen a sent quotation as a draft of the next revision; issued copies stay. */
export function reviseQuotation(token: string, quotationId: string): Promise<QuotationResponse> {
  return readJson<QuotationResponse>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}/revise`,
    token,
    { method: 'POST' },
    'Unable to revise quotation.',
  );
}

/** Make a new private customer link. An earlier link stops working. */
export function shareQuotation(token: string, quotationId: string): Promise<QuotationShare> {
  return readJson<QuotationShare>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}/share`,
    token,
    { method: 'POST' },
    'Unable to create the customer link.',
  );
}

export function unshareQuotation(token: string, quotationId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}/unshare`,
    token,
    { method: 'POST' },
    'Unable to remove the customer link.',
  );
}

export async function downloadQuotationPdf(
  token: string,
  quotationId: string,
  revision?: number,
): Promise<Blob> {
  const query = revision === undefined ? '' : `?revision=${revision}`;
  const res = await adminRequest(
    `/api/admin/quotations/${encodeURIComponent(quotationId)}/quotation.pdf${query}`,
    token,
    { headers: { Accept: 'application/pdf' } },
    'Unable to download quotation PDF.',
  );
  return res.blob();
}

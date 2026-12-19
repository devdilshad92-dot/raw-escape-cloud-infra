import { adminRequest } from './adminCmsApi';
import { apiFetch, toApiError } from './apiError';
import type {
  BillingImage,
  BillingDocumentDetailResponse,
  BillingDocumentItem,
  BillingDocumentSearchRequest,
  BillingMetaResponse,
  BillingSearchResponse,
  BookingDocumentsResponse,
  DocumentCorrectRequest,
  DocumentShareResponse,
  DocumentVoidRequest,
  GstReportRequest,
  GstReportResponse,
  InvoiceIssueRequest,
  InvoicingConfig,
} from '../types/billing';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Billing request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function fetchBillingSettings(
  token: string,
  signal?: AbortSignal,
): Promise<InvoicingConfig> {
  return readJson<InvoicingConfig>(
    '/api/admin/billing/settings',
    token,
    { signal },
    'Unable to load business & tax settings.',
  );
}

export function updateBillingSettings(
  token: string,
  payload: InvoicingConfig,
): Promise<InvoicingConfig> {
  return readJson<InvoicingConfig>(
    '/api/admin/billing/settings',
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to save business & tax settings.',
  );
}

export function fetchBillingImage(token: string, id: string): Promise<BillingImage> {
  return readJson<BillingImage>(
    `/api/admin/billing/images/${id}`,
    token,
    {},
    'Unable to load the image.',
  );
}

export function uploadBillingImage(
  token: string,
  kind: 'SIGNATURE' | 'STAMP',
  file: File,
): Promise<BillingImage> {
  const body = new FormData();
  body.append('file', file);
  return readJson<BillingImage>(
    `/api/admin/billing/images/${kind}`,
    token,
    { method: 'POST', body },
    'Unable to upload the image.',
  );
}

export function fetchBillingMeta(
  token: string,
  signal?: AbortSignal,
): Promise<BillingMetaResponse> {
  return readJson<BillingMetaResponse>(
    '/api/admin/billing/meta',
    token,
    { signal },
    'Unable to load billing settings metadata.',
  );
}

export function searchBillingDocuments(
  token: string,
  payload: BillingDocumentSearchRequest,
  signal?: AbortSignal,
): Promise<BillingSearchResponse> {
  return readJson<BillingSearchResponse>(
    '/api/admin/billing/documents/search',
    token,
    { method: 'POST', body: JSON.stringify(payload), signal },
    'Unable to search documents.',
  );
}

export async function exportBillingDocumentsXlsx(
  token: string,
  payload: BillingDocumentSearchRequest,
): Promise<Blob> {
  const res = await adminRequest(
    '/api/admin/billing/documents/export.xlsx',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to export documents.',
  );
  return res.blob();
}

export function fetchBillingDocumentDetail(
  token: string,
  docId: string,
  signal?: AbortSignal,
): Promise<BillingDocumentDetailResponse> {
  return readJson<BillingDocumentDetailResponse>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}`,
    token,
    { signal },
    'Unable to load document details.',
  );
}

export async function downloadBillingDocumentPdf(
  token: string,
  docId: string,
): Promise<Blob> {
  const res = await adminRequest(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}/pdf`,
    token,
    { headers: { Accept: 'application/pdf' } },
    'Unable to download PDF.',
  );
  return res.blob();
}

export async function previewBookingInvoicePdf(
  token: string,
  bookingId: string,
  payload: InvoiceIssueRequest,
): Promise<Blob> {
  const res = await adminRequest(
    `/api/admin/billing/bookings/${encodeURIComponent(bookingId)}/invoice/preview`,
    token,
    {
      method: 'POST',
      headers: { Accept: 'application/pdf' },
      body: JSON.stringify(payload),
    },
    'Unable to preview invoice.',
  );
  return res.blob();
}

export function issueBookingInvoice(
  token: string,
  bookingId: string,
  payload: InvoiceIssueRequest,
): Promise<BillingDocumentItem> {
  return readJson<BillingDocumentItem>(
    `/api/admin/billing/bookings/${encodeURIComponent(bookingId)}/invoice`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create invoice.',
  );
}

export function issueDraftDocument(
  token: string,
  docId: string,
): Promise<BillingDocumentItem> {
  return readJson<BillingDocumentItem>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}/issue`,
    token,
    { method: 'POST' },
    'Unable to issue draft.',
  );
}

export function deleteDraftDocument(token: string, docId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete draft.',
  );
}

export function voidBillingDocument(
  token: string,
  docId: string,
  payload: DocumentVoidRequest,
): Promise<BillingDocumentItem> {
  return readJson<BillingDocumentItem>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}/void`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to void document.',
  );
}

export function correctBillingInvoice(
  token: string,
  docId: string,
  payload: DocumentCorrectRequest,
): Promise<BillingDocumentItem> {
  return readJson<BillingDocumentItem>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}/correct`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to correct invoice.',
  );
}

export function issuePaymentReceipt(
  token: string,
  paymentId: string,
): Promise<BillingDocumentItem> {
  return readJson<BillingDocumentItem>(
    `/api/admin/billing/payments/${encodeURIComponent(paymentId)}/receipt`,
    token,
    { method: 'POST' },
    'Unable to create payment receipt.',
  );
}

export function issueRefundReceipt(
  token: string,
  refundId: string,
): Promise<BillingDocumentItem> {
  return readJson<BillingDocumentItem>(
    `/api/admin/billing/refunds/${encodeURIComponent(refundId)}/receipt`,
    token,
    { method: 'POST' },
    'Unable to create refund receipt.',
  );
}

export function fetchBookingDocuments(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<BookingDocumentsResponse> {
  return readJson<BookingDocumentsResponse>(
    `/api/admin/billing/bookings/${encodeURIComponent(bookingId)}/documents`,
    token,
    { signal },
    'Unable to load booking documents.',
  );
}

export function shareBillingDocument(
  token: string,
  docId: string,
): Promise<DocumentShareResponse> {
  return readJson<DocumentShareResponse>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}/share`,
    token,
    { method: 'POST' },
    'Unable to create share link.',
  );
}

export function unshareBillingDocument(token: string, docId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/billing/documents/${encodeURIComponent(docId)}/unshare`,
    token,
    { method: 'POST' },
    'Unable to turn off share link.',
  );
}

export function fetchGstReport(
  token: string,
  payload: GstReportRequest,
  signal?: AbortSignal,
): Promise<GstReportResponse> {
  return readJson<GstReportResponse>(
    '/api/admin/billing/gst-report',
    token,
    { method: 'POST', body: JSON.stringify(payload), signal },
    'Unable to load GST report.',
  );
}

/** Public shared-document open endpoint; sends token in POST body only. */
export async function openSharedDocument(
  token: string,
  signal?: AbortSignal,
): Promise<Blob> {
  const response = await apiFetch(`${API_BASE_URL}/api/documents/open`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/pdf',
    },
    body: JSON.stringify({ token }),
    signal,
  });
  if (!response.ok) {
    throw await toApiError(response, 'Unable to open document.');
  }
  return response.blob();
}

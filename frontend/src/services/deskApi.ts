import { adminRequest } from './adminCmsApi';
import type {
  DeskDraft,
  DeskDraftWriteInput,
  PaymentLinkSharedResponse,
  PaymentProofResponse,
} from '../types/desk';
import type { ReceiptViewUrlResponse } from '../types/productivity';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Request failed.',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function fetchDeskDrafts(token: string, signal?: AbortSignal): Promise<DeskDraft[]> {
  return readJson<DeskDraft[]>(
    '/api/admin/desk/drafts',
    token,
    { signal },
    'Unable to load drafts.',
  );
}

export function createDeskDraft(token: string, payload: DeskDraftWriteInput): Promise<DeskDraft> {
  return readJson<DeskDraft>(
    '/api/admin/desk/drafts',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save draft.',
  );
}

export function updateDeskDraft(
  token: string,
  draftId: string,
  payload: DeskDraftWriteInput,
): Promise<DeskDraft> {
  return readJson<DeskDraft>(
    `/api/admin/desk/drafts/${encodeURIComponent(draftId)}`,
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to update draft.',
  );
}

export function deleteDeskDraft(token: string, draftId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/desk/drafts/${encodeURIComponent(draftId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete draft.',
  );
}

export function markPaymentLinkShared(
  token: string,
  bookingId: string,
): Promise<PaymentLinkSharedResponse> {
  return readJson<PaymentLinkSharedResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/payment-link-shared`,
    token,
    { method: 'POST' },
    'Unable to record payment link share.',
  );
}

export function attachPaymentProof(
  token: string,
  bookingId: string,
  paymentId: string,
  objectKey: string,
): Promise<PaymentProofResponse> {
  return readJson<PaymentProofResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/payments/${encodeURIComponent(paymentId)}/proof`,
    token,
    { method: 'PUT', body: JSON.stringify({ objectKey }) },
    'Unable to save payment proof.',
  );
}

export function fetchPaymentProofUrl(
  token: string,
  bookingId: string,
  paymentId: string,
): Promise<ReceiptViewUrlResponse> {
  return readJson<ReceiptViewUrlResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/payments/${encodeURIComponent(paymentId)}/proof-url`,
    token,
    {},
    'Unable to open payment proof.',
  );
}

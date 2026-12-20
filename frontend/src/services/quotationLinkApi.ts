import type { QuotationLinkResponse } from '../types/quotationLink';
import { apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/** The token is sent only in the body, so it never reaches a server or proxy log. */
async function post(
  action: string,
  body: Record<string, unknown>,
  accept: string,
  fallback: string,
  signal?: AbortSignal,
): Promise<Response> {
  const response = await apiFetch(`${API_BASE_URL}/api/quotations/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify(body),
    signal,
  });
  if (!response.ok) throw await toApiError(response, fallback);
  return response;
}

export async function openQuotation(
  token: string,
  signal?: AbortSignal,
): Promise<QuotationLinkResponse> {
  const res = await post(
    'open',
    { token },
    'application/json',
    'Unable to open this quotation.',
    signal,
  );
  return (await res.json()) as QuotationLinkResponse;
}

export async function downloadLinkedQuotation(token: string): Promise<Blob> {
  const res = await post('pdf', { token }, 'application/pdf', 'Unable to download the PDF.');
  return res.blob();
}

export async function acceptLinkedQuotation(payload: {
  token: string;
  revision: number;
  optionKey: string | null;
  name: string;
  agreed: true;
}): Promise<QuotationLinkResponse> {
  const res = await post(
    'accept',
    payload,
    'application/json',
    'Unable to accept this quotation.',
  );
  return (await res.json()) as QuotationLinkResponse;
}

export async function requestQuotationChanges(payload: {
  token: string;
  revision: number;
  message: string;
}): Promise<QuotationLinkResponse> {
  const res = await post(
    'request-changes',
    payload,
    'application/json',
    'Unable to send your request.',
  );
  return (await res.json()) as QuotationLinkResponse;
}

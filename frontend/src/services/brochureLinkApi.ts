import type { PublicBrochureLink } from '../types/brochure';
import { apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/** The token is sent only in the body, so it never reaches a server or proxy log. */
async function post(
  action: 'open' | 'pdf',
  token: string,
  accept: string,
  fallback: string,
  signal?: AbortSignal,
): Promise<Response> {
  const response = await apiFetch(`${API_BASE_URL}/api/brochure-links/${action}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: accept },
    body: JSON.stringify({ token }),
    signal,
  });
  if (!response.ok) throw await toApiError(response, fallback);
  return response;
}

export async function openBrochureLink(
  token: string,
  signal?: AbortSignal,
): Promise<PublicBrochureLink> {
  const res = await post('open', token, 'application/json', 'Unable to open this brochure.', signal);
  return (await res.json()) as PublicBrochureLink;
}

export async function downloadLinkedBrochure(token: string): Promise<Blob> {
  const res = await post('pdf', token, 'application/pdf', 'Unable to download the brochure.');
  return res.blob();
}

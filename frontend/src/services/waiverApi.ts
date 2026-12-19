import type {
  BookingWaivers,
  WaiverDraftInput,
  WaiverSignInput,
  WaiverVersion,
} from '../types/waiver';
import { adminRequest } from './adminCmsApi';
import { apiFetch, toApiError } from './apiError';
import { bookingAuthHeaders } from './bookingApi';
import { adminJson } from './insightsApi';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface BookingAuth {
  email?: string;
  token?: string | null;
}

async function customerRequest(
  reference: string,
  path: string,
  auth: BookingAuth,
  fallback: string,
  init: RequestInit = {},
): Promise<Response> {
  const response = await apiFetch(
    `${API_BASE_URL}/api/public/bookings/${encodeURIComponent(reference)}${path}`,
    {
      ...init,
      headers: {
        Accept: 'application/json',
        ...(init.body ? { 'Content-Type': 'application/json' } : {}),
        ...bookingAuthHeaders(auth),
      },
    },
  );
  if (!response.ok) throw await toApiError(response, fallback);
  return response;
}

const LOAD_ERROR = 'Unable to load the waiver.';
const SIGN_ERROR = 'Unable to save the signature.';
const PDF_ERROR = 'Unable to open the signed copy.';

export async function fetchBookingWaivers(
  reference: string,
  auth: BookingAuth,
  signal?: AbortSignal,
): Promise<BookingWaivers> {
  const response = await customerRequest(reference, '/waivers', auth, LOAD_ERROR, { signal });
  return (await response.json()) as BookingWaivers;
}

export async function signWaiver(
  reference: string,
  travelerId: string,
  input: WaiverSignInput,
  auth: BookingAuth,
): Promise<BookingWaivers> {
  const response = await customerRequest(
    reference,
    `/travelers/${travelerId}/waiver`,
    auth,
    SIGN_ERROR,
    { method: 'POST', body: JSON.stringify(input) },
  );
  return (await response.json()) as BookingWaivers;
}

export async function downloadSignedWaiver(
  reference: string,
  travelerId: string,
  auth: BookingAuth,
): Promise<Blob> {
  const path = `/travelers/${travelerId}/waiver.pdf`;
  return (await customerRequest(reference, path, auth, PDF_ERROR)).blob();
}

export const fetchStaffWaivers = (token: string, bookingId: string, signal?: AbortSignal) =>
  adminJson<BookingWaivers>(`/bookings/${bookingId}/waivers`, token, LOAD_ERROR, { signal });

export const collectSignature = (
  token: string,
  bookingId: string,
  travelerId: string,
  input: WaiverSignInput,
) =>
  adminJson<BookingWaivers>(
    `/bookings/${bookingId}/travelers/${travelerId}/waiver`,
    token,
    SIGN_ERROR,
    { method: 'POST', body: JSON.stringify(input) },
  );

export async function downloadStaffWaiver(
  token: string,
  bookingId: string,
  travelerId: string,
): Promise<Blob> {
  const path = `/api/admin/bookings/${bookingId}/travelers/${travelerId}/waiver.pdf`;
  return (await adminRequest(path, token, {}, PDF_ERROR)).blob();
}

export const fetchWaiverVersions = (token: string, signal?: AbortSignal) =>
  adminJson<WaiverVersion[]>('/waivers', token, 'Unable to load the waivers.', {
    signal,
  });

export const saveWaiverDraft = (token: string, input: WaiverDraftInput, id: string | null) =>
  adminJson<WaiverVersion>(id ? `/waivers/${id}` : '/waivers', token, 'Unable to save the draft.', {
    method: id ? 'PUT' : 'POST',
    body: JSON.stringify(input),
  });

export const changeWaiver = (token: string, id: string, action: 'publish' | 'retire') =>
  adminJson<WaiverVersion>(`/waivers/${id}/${action}`, token, `Unable to ${action} the waiver.`, {
    method: 'POST',
  });

export async function deleteWaiverDraft(token: string, id: string): Promise<void> {
  await adminRequest(
    `/api/admin/waivers/${id}`,
    token,
    { method: 'DELETE' },
    'Unable to delete the draft.',
  );
}

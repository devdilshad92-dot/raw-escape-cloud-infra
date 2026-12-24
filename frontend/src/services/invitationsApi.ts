import type {
  AdminInvitation,
  GroupProgress,
  InvitationCreateResponse,
} from '../types/admin';
import type { InvitationCompleteInput, InvitationPublic } from '../types/booking';
import { adminRequest } from './adminCmsApi';
import { apiFetch, toApiError } from './apiError';
import { bookingAuthHeaders } from './bookingApi';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

async function adminFetch<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Invitation request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

async function publicJson<T>(
  path: string,
  init: RequestInit,
  fallbackError: string,
): Promise<T> {
  const res = await apiFetch(`${API_BASE_URL}${path}`, init);
  if (!res.ok) throw await toApiError(res, fallbackError);
  return (await res.json()) as T;
}

// --- Admin (staff) ---------------------------------------------------------------------------

export function createAdminInvitations(
  token: string,
  bookingId: string,
  payload: { count: number; expiresInDays: number; labels?: string[] },
): Promise<InvitationCreateResponse> {
  return adminFetch<InvitationCreateResponse>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/invitations`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create invitation links',
  );
}

export function listAdminInvitations(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<AdminInvitation[]> {
  return adminFetch<AdminInvitation[]>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/invitations`,
    token,
    { signal },
    'Unable to load invitations',
  );
}

export function revokeAdminInvitation(
  token: string,
  bookingId: string,
  invitationId: string,
): Promise<AdminInvitation> {
  return adminFetch<AdminInvitation>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/invitations/${encodeURIComponent(invitationId)}/revoke`,
    token,
    { method: 'POST' },
    'Unable to revoke invitation',
  );
}

export function fetchAdminGroupProgress(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<GroupProgress> {
  return adminFetch<GroupProgress>(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/group-progress`,
    token,
    { signal },
    'Unable to load group progress',
  );
}

// --- Coordinator (booking share token) -------------------------------------------------------

export function createCoordinatorInvitations(
  publicReference: string,
  shareToken: string,
  payload: { count: number; expiresInDays: number; labels?: string[] },
): Promise<InvitationCreateResponse> {
  return publicJson<InvitationCreateResponse>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/invitations`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...bookingAuthHeaders({ token: shareToken }),
      },
      body: JSON.stringify(payload),
    },
    'Unable to create invitation links',
  );
}

export function listCoordinatorInvitations(
  publicReference: string,
  shareToken: string,
  signal?: AbortSignal,
): Promise<AdminInvitation[]> {
  return publicJson<AdminInvitation[]>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/invitations`,
    {
      headers: { Accept: 'application/json', ...bookingAuthHeaders({ token: shareToken }) },
      signal,
    },
    'Unable to load invitations',
  );
}

export function revokeCoordinatorInvitation(
  publicReference: string,
  shareToken: string,
  invitationId: string,
): Promise<AdminInvitation> {
  return publicJson<AdminInvitation>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/invitations/${encodeURIComponent(invitationId)}/revoke`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', ...bookingAuthHeaders({ token: shareToken }) },
    },
    'Unable to revoke invitation',
  );
}

export function fetchCoordinatorGroupProgress(
  publicReference: string,
  shareToken: string,
  signal?: AbortSignal,
): Promise<GroupProgress> {
  return publicJson<GroupProgress>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/group-progress`,
    {
      headers: { Accept: 'application/json', ...bookingAuthHeaders({ token: shareToken }) },
      signal,
    },
    'Unable to load group progress',
  );
}

// --- Participant (token in JSON body only) ---------------------------------------------------

export function resolveInvitation(
  token: string,
  signal?: AbortSignal,
): Promise<InvitationPublic> {
  return publicJson<InvitationPublic>(
    '/api/public/invitations/resolve',
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token }),
      signal,
    },
    'This invitation link is unavailable.',
  );
}

export function completeInvitation(
  token: string,
  payload: InvitationCompleteInput,
): Promise<InvitationPublic> {
  return publicJson<InvitationPublic>(
    '/api/public/invitations/complete',
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ token, ...payload }),
    },
    'Unable to save your details',
  );
}

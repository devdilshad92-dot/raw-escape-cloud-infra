import type {
  AdminWaitlistEntry,
  AdminWaitlistOfferLinkResponse,
  WaitlistOfferStatus,
} from '../types/admin';
import { adminRequest } from './adminCmsApi';
import { apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface WaitlistOfferPackage {
  id: string;
  name: string;
  priceInr: number;
}

export interface WaitlistOfferPublic {
  tripTitle: string;
  tripSlug: string;
  pricePerSeatInr: number;
  packages: WaitlistOfferPackage[];
  batchCode: string;
  startDate: string;
  endDate: string;
  seatsRequested: number;
  status: WaitlistOfferStatus;
  expiresAt: string | null;
  firstName: string;
}

export interface WaitlistOfferAcceptResponse {
  publicReference: string;
  lookupToken: string;
}

async function publicOfferPost<T>(
  path: string,
  token: string,
  fallbackError: string,
  signal?: AbortSignal,
  extra: Record<string, unknown> = {},
): Promise<T> {
  const res = await apiFetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ ...extra, token }),
    signal,
  });
  if (!res.ok) throw await toApiError(res, fallbackError);
  return (await res.json()) as T;
}

// --- Public (token strictly in JSON body) ----------------------------------------------------

export function resolveWaitlistOffer(
  token: string,
  signal?: AbortSignal,
): Promise<WaitlistOfferPublic> {
  return publicOfferPost<WaitlistOfferPublic>(
    '/api/public/waitlist-offers/resolve',
    token,
    'This offer link is not valid.',
    signal,
  );
}

export interface WaitlistOfferAcceptChoices {
  /** The refund policy the traveller read and accepted, when one is published. */
  acceptedPolicyId?: string | null;
  /** Required when the trip sells packages. */
  packageId?: string | null;
}

export function acceptWaitlistOffer(
  token: string,
  choices: WaitlistOfferAcceptChoices = {},
): Promise<WaitlistOfferAcceptResponse> {
  return publicOfferPost<WaitlistOfferAcceptResponse>(
    '/api/public/waitlist-offers/accept',
    token,
    'Unable to accept this seat offer.',
    undefined,
    { acceptedPolicyId: choices.acceptedPolicyId ?? null, packageId: choices.packageId ?? null },
  );
}

export function declineWaitlistOffer(token: string): Promise<WaitlistOfferPublic> {
  return publicOfferPost<WaitlistOfferPublic>(
    '/api/public/waitlist-offers/decline',
    token,
    'Unable to decline this seat offer.',
  );
}

// --- Admin (operations) ----------------------------------------------------------------------

export async function offerAdminWaitlistSeats(
  accessToken: string,
  entryId: string,
): Promise<AdminWaitlistOfferLinkResponse> {
  const res = await adminRequest(
    `/api/admin/waitlist/${encodeURIComponent(entryId)}/offer`,
    accessToken,
    { method: 'POST' },
    'Unable to offer seats for this waitlist entry.',
  );
  return (await res.json()) as AdminWaitlistOfferLinkResponse;
}

export async function withdrawAdminWaitlistOffer(
  accessToken: string,
  entryId: string,
): Promise<AdminWaitlistEntry> {
  const res = await adminRequest(
    `/api/admin/waitlist/${encodeURIComponent(entryId)}/withdraw-offer`,
    accessToken,
    { method: 'POST' },
    'Unable to withdraw this offer.',
  );
  return (await res.json()) as AdminWaitlistEntry;
}

export async function regenerateAdminWaitlistOfferLink(
  accessToken: string,
  entryId: string,
): Promise<AdminWaitlistOfferLinkResponse> {
  const res = await adminRequest(
    `/api/admin/waitlist/${encodeURIComponent(entryId)}/offer-link`,
    accessToken,
    { method: 'POST' },
    'Unable to generate a new offer link.',
  );
  return (await res.json()) as AdminWaitlistOfferLinkResponse;
}

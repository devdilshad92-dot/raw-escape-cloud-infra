import { adminRequest } from './adminCmsApi';
import type { AdminBookingSummary } from '../types/admin';

export interface TravelerSubstitution {
  id: string;
  oldTravelerId: string | null;
  newTravelerId: string | null;
  oldName: string;
  newName: string;
  reason: string;
  adminName: string | null;
  createdAt: string;
}

export interface SubstituteTravelerBody {
  fullName: string;
  phone?: string | null;
  reason: string;
  /** The roster revision the form was opened on; a stale swap is refused. */
  expectedRosterRevision: number;
}

export async function substituteTraveler(
  token: string,
  bookingId: string,
  travelerId: string,
  body: SubstituteTravelerBody,
): Promise<AdminBookingSummary> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/travelers/${encodeURIComponent(travelerId)}/substitute`,
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not swap the traveller.',
  );
  return (await res.json()) as AdminBookingSummary;
}

export async function listSubstitutions(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<TravelerSubstitution[]> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/substitutions`,
    token,
    { method: 'GET', signal },
    'Could not load traveller swaps.',
  );
  return (await res.json()) as TravelerSubstitution[];
}

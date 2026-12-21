import { adminRequest } from './adminCmsApi';
import type { AdminBookingSummary } from '../types/admin';

export type OrganizationKind = 'COLLEGE' | 'COMPANY';

export interface OrganizationSummary {
  id: string;
  name: string;
  kind: OrganizationKind;
  city: string | null;
  leadCount: number;
  quotationCount: number;
  bookingCount: number;
  createdAt: string;
}

export interface OrganizationBookingRow {
  id: string;
  publicReference: string;
  status: string;
  seatCount: number;
  tripTitle: string | null;
  batchCode: string | null;
  startDate: string | null;
  coordinatorName: string | null;
}

export interface OrganizationDetail extends OrganizationSummary {
  notes: string | null;
  bookings: OrganizationBookingRow[];
  /** Seats on bookings that are not cancelled. */
  seatsBooked: number;
  /** Captured collections, in paise; refunds are reported apart. */
  capturedPaise: number;
  refundedPaise: number;
}

export interface OrganizationCreateBody {
  name: string;
  kind: OrganizationKind;
  city?: string | null;
  notes?: string | null;
  /** Set after staff confirm a near-duplicate is really a different client. */
  confirmNew?: boolean;
}

export interface BookingCoordinatorBody {
  organizationId?: string | null;
  coordinatorName?: string | null;
  coordinatorPhone?: string | null;
  coordinatorEmail?: string | null;
}

const enc = encodeURIComponent;

export async function listOrganizations(
  token: string,
  params: { q?: string; kind?: OrganizationKind | '' } = {},
  signal?: AbortSignal,
): Promise<OrganizationSummary[]> {
  const search = new URLSearchParams();
  if (params.q?.trim()) search.set('q', params.q.trim());
  if (params.kind) search.set('kind', params.kind);
  const qs = search.toString();
  const res = await adminRequest(
    `/api/admin/organizations${qs ? `?${qs}` : ''}`,
    token,
    { method: 'GET', signal },
    'Could not load organizations.',
  );
  return (await res.json()) as OrganizationSummary[];
}

export async function suggestOrganizations(
  token: string,
  name: string,
  kind: OrganizationKind,
  city?: string | null,
  signal?: AbortSignal,
): Promise<OrganizationSummary[]> {
  const search = new URLSearchParams({ name: name.trim(), kind });
  if (city?.trim()) search.set('city', city.trim());
  const res = await adminRequest(
    `/api/admin/organizations/suggest?${search.toString()}`,
    token,
    { method: 'GET', signal },
    'Could not check for existing organizations.',
  );
  return (await res.json()) as OrganizationSummary[];
}

export async function createOrganization(
  token: string,
  body: OrganizationCreateBody,
): Promise<OrganizationSummary> {
  const res = await adminRequest(
    '/api/admin/organizations',
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not create the organization.',
  );
  return (await res.json()) as OrganizationSummary;
}

export async function getOrganization(
  token: string,
  id: string,
  signal?: AbortSignal,
): Promise<OrganizationDetail> {
  const res = await adminRequest(
    `/api/admin/organizations/${enc(id)}`,
    token,
    { method: 'GET', signal },
    'Could not load the organization.',
  );
  return (await res.json()) as OrganizationDetail;
}

export async function updateOrganization(
  token: string,
  id: string,
  body: { name?: string; city?: string | null; notes?: string | null },
): Promise<OrganizationDetail> {
  const res = await adminRequest(
    `/api/admin/organizations/${enc(id)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(body) },
    'Could not save the organization.',
  );
  return (await res.json()) as OrganizationDetail;
}

export async function linkLeadOrganization(
  token: string,
  leadId: string,
  organizationId: string | null,
): Promise<void> {
  await adminRequest(
    `/api/admin/leads/${enc(leadId)}/organization`,
    token,
    { method: 'PUT', body: JSON.stringify({ organizationId }) },
    'Could not link the lead.',
  );
}

export async function linkQuotationOrganization(
  token: string,
  quotationId: string,
  organizationId: string | null,
): Promise<void> {
  await adminRequest(
    `/api/admin/quotations/${enc(quotationId)}/organization`,
    token,
    { method: 'PUT', body: JSON.stringify({ organizationId }) },
    'Could not link the quotation.',
  );
}

export async function updateBookingCoordinator(
  token: string,
  bookingId: string,
  body: BookingCoordinatorBody,
): Promise<AdminBookingSummary> {
  const res = await adminRequest(
    `/api/admin/bookings/${enc(bookingId)}/coordinator`,
    token,
    { method: 'PATCH', body: JSON.stringify(body) },
    'Could not save the coordinator.',
  );
  return (await res.json()) as AdminBookingSummary;
}

export type ContactChannel = 'WHATSAPP' | 'INSTAGRAM' | 'CALL' | 'EMAIL' | 'MEETING' | 'OTHER';

export interface OrganizationTimelineEvent {
  at: string;
  kind: 'NOTE' | 'ENQUIRY' | 'QUOTATION' | 'QUOTATION_ACCEPTED' | 'BOOKING' | 'PAYMENT';
  title: string;
  detail: string | null;
  channel: string | null;
  adminName: string | null;
  leadId: string | null;
  quotationId: string | null;
  bookingId: string | null;
}

export async function getOrganizationTimeline(
  token: string,
  id: string,
  signal?: AbortSignal,
): Promise<OrganizationTimelineEvent[]> {
  const res = await adminRequest(
    `/api/admin/organizations/${enc(id)}/timeline`,
    token,
    { method: 'GET', signal },
    'Could not load the timeline.',
  );
  return (await res.json()) as OrganizationTimelineEvent[];
}

export async function addOrganizationNote(
  token: string,
  id: string,
  body: { channel: ContactChannel; summary: string; leadId?: string | null; bookingId?: string | null },
): Promise<OrganizationTimelineEvent> {
  const res = await adminRequest(
    `/api/admin/organizations/${enc(id)}/notes`,
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not save the note.',
  );
  return (await res.json()) as OrganizationTimelineEvent;
}

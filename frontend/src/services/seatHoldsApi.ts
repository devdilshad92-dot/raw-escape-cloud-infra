import { adminRequest } from './adminCmsApi';

export type SeatHoldStatus = 'ACTIVE' | 'RELEASED' | 'EXPIRED' | 'CONVERTED';

export interface SeatHold {
  id: string;
  batchId: string;
  batchCode: string;
  tripTitle: string;
  startDate: string;
  label: string;
  seats: number;
  status: SeatHoldStatus;
  expiresAt: string;
  minutesLeft: number | null;
  leadId: string | null;
  quotationId: string | null;
  note: string | null;
  createdByAdminId: string | null;
  closedAt: string | null;
  convertedBookingId: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ListSeatHoldsParams {
  batchId?: string;
  status?: SeatHoldStatus;
}

export interface CreateSeatHoldBody {
  batchId: string;
  label: string;
  seats: number;
  expiresAt: string;
  leadId?: string;
  quotationId?: string;
  note?: string;
}

export interface ExtendSeatHoldBody {
  expiresAt: string;
}

export interface ReleaseSeatHoldBody {
  reason: string;
}

export async function listSeatHolds(
  token: string,
  params: ListSeatHoldsParams = {},
  signal?: AbortSignal,
): Promise<SeatHold[]> {
  const query = new URLSearchParams();
  if (params.batchId) query.set('batchId', params.batchId);
  if (params.status) query.set('status', params.status);
  const qs = query.toString();
  const path = qs ? `/api/admin/seat-holds?${qs}` : '/api/admin/seat-holds';
  const res = await adminRequest(
    path,
    token,
    { method: 'GET', signal },
    'Could not load seat holds.',
  );
  return (await res.json()) as SeatHold[];
}

export async function createSeatHold(
  token: string,
  body: CreateSeatHoldBody,
): Promise<SeatHold> {
  const res = await adminRequest(
    '/api/admin/seat-holds',
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not create seat hold.',
  );
  return (await res.json()) as SeatHold;
}

export async function extendSeatHold(
  token: string,
  id: string,
  body: ExtendSeatHoldBody,
): Promise<SeatHold> {
  const res = await adminRequest(
    `/api/admin/seat-holds/${encodeURIComponent(id)}/extend`,
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not extend seat hold.',
  );
  return (await res.json()) as SeatHold;
}

export async function releaseSeatHold(
  token: string,
  id: string,
  body: ReleaseSeatHoldBody,
): Promise<SeatHold> {
  const res = await adminRequest(
    `/api/admin/seat-holds/${encodeURIComponent(id)}/release`,
    token,
    { method: 'POST', body: JSON.stringify(body) },
    'Could not release seat hold.',
  );
  return (await res.json()) as SeatHold;
}

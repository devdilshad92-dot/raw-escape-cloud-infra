import { adminRequest } from './adminCmsApi';

export type SplitPaymentMethod = 'CASH' | 'UPI' | 'BANK_TRANSFER' | 'UPI_DIRECT';

export interface ShareAllocation {
  paymentId: string;
  payerLabel: string | null;
  method: string;
  amountInr: number;
  capturedAt: string | null;
}

export interface BookingShareItem {
  id: string;
  travelerId: string | null;
  label: string;
  seatNumber: number;
  amountInr: number;
  paidInr: number;
  dueInr: number;
  status: string;
  linkActive?: boolean;
  linkExpiresAt?: string | null;
  allocations: ShareAllocation[];
}

export interface SharePaymentLink {
  shareId: string;
  label: string;
  url: string;
  expiresAt: string;
}

export interface ShareLinksResponse {
  links: SharePaymentLink[];
}

export interface SplitSummary {
  bookingId: string;
  active: boolean;
  splitRound: number | null;
  totalAmountInr: number;
  totalPaidInr: number;
  totalDueInr: number;
  bookingBalanceDueInr: number;
  closedRounds: number;
  shares: BookingShareItem[];
}

export interface SplitCollectionPayload {
  method: SplitPaymentMethod;
  payerLabel: string;
  reference?: string;
  note?: string;
  allocations?: Array<{ shareId: string; amountInr: number }>;
  spreadAmountInr?: number;
}

export function createSplitIdempotencyKey(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `split-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

export async function getSplit(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<SplitSummary> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/split`,
    token,
    { signal },
    'Could not load split payments.',
  );
  return (await res.json()) as SplitSummary;
}

export async function startSplit(token: string, bookingId: string): Promise<SplitSummary> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/split`,
    token,
    { method: 'POST' },
    'Could not start split payments.',
  );
  return (await res.json()) as SplitSummary;
}

export async function recordSplitCollection(
  token: string,
  bookingId: string,
  payload: SplitCollectionPayload,
  idempotencyKey: string,
): Promise<SplitSummary> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/split/collections`,
    token,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(payload),
    },
    'Could not record payment.',
  );
  return (await res.json()) as SplitSummary;
}

export async function endSplit(token: string, bookingId: string): Promise<SplitSummary> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/split/end`,
    token,
    { method: 'POST' },
    'Could not end split payments.',
  );
  return (await res.json()) as SplitSummary;
}

export async function createShareLink(
  token: string,
  bookingId: string,
  shareId: string,
): Promise<SharePaymentLink> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/split/shares/${encodeURIComponent(shareId)}/link`,
    token,
    { method: 'POST' },
    'Could not create payment link.',
  );
  return (await res.json()) as SharePaymentLink;
}

export async function createLinksForOwing(
  token: string,
  bookingId: string,
): Promise<ShareLinksResponse> {
  const res = await adminRequest(
    `/api/admin/bookings/${encodeURIComponent(bookingId)}/split/links`,
    token,
    { method: 'POST' },
    'Could not create payment links.',
  );
  return (await res.json()) as ShareLinksResponse;
}

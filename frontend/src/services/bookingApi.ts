import type {
  BookingCreateInput,
  BookingReservation,
  PaymentOrder,
  PaymentVerifyInput,
  PaymentVerifyResult,
} from '../types/booking';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

async function requestJson<T>(url: string, init: RequestInit, fallbackError: string): Promise<T> {
  const response = await fetch(`${API_BASE_URL}${url}`, init);
  if (!response.ok) {
    let detail = '';
    try {
      const parsed = (await response.json()) as { detail?: string; message?: string };
      detail = parsed.detail || parsed.message || '';
    } catch {
      detail = '';
    }
    throw new Error(detail || `${fallbackError} (HTTP ${response.status}).`);
  }
  return (await response.json()) as T;
}

function authQuery(params: { email?: string; token?: string | null }): string {
  const qs = new URLSearchParams();
  if (params.token) qs.set('token', params.token);
  if (params.email) qs.set('email', params.email);
  const str = qs.toString();
  return str ? `?${str}` : '';
}

/**
 * Create an atomic seat hold on a departure batch using an idempotency key.
 */
export function createBookingReservation(
  payload: BookingCreateInput,
  idempotencyKey?: string,
  signal?: AbortSignal,
): Promise<BookingReservation> {
  const headers: Record<string, string> = {
    Accept: 'application/json',
    'Content-Type': 'application/json',
  };
  if (idempotencyKey) {
    headers['Idempotency-Key'] = idempotencyKey;
  }

  return requestJson<BookingReservation>(
    '/api/public/bookings',
    {
      method: 'POST',
      headers,
      body: JSON.stringify(payload),
      signal,
    },
    'Unable to reserve seats',
  );
}

/**
 * Look up a booking by public reference using a signed lookup token or email.
 */
export function fetchBookingByReference(
  publicReference: string,
  auth: { email?: string; token?: string | null },
  signal?: AbortSignal,
): Promise<BookingReservation> {
  const qs = authQuery(auth);
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}${qs}`,
    { headers: { Accept: 'application/json' }, signal },
    'Unable to retrieve booking details',
  );
}

/**
 * Cancel an unpaid seat reservation and release held seats immediately.
 */
export function cancelBookingReservation(
  publicReference: string,
  auth: { email?: string; token?: string | null },
  reason?: string,
): Promise<BookingReservation> {
  const qs = authQuery(auth);
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/cancel${qs}`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(reason ? { reason } : {}),
    },
    'Unable to cancel reservation',
  );
}

/**
 * Create (or retrieve existing) Razorpay payment order for an active reservation.
 */
export function createPaymentOrder(
  bookingReference: string,
  auth: { email?: string; token?: string | null },
): Promise<PaymentOrder> {
  const qs = authQuery(auth);
  return requestJson<PaymentOrder>(
    `/api/public/payments/order${qs}`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ bookingReference }),
    },
    'Unable to initiate payment order',
  );
}

/**
 * Submit Razorpay checkout callback fields to the backend for HMAC verification.
 */
export function verifyRazorpayPayment(
  payload: PaymentVerifyInput,
  auth: { email?: string; token?: string | null },
): Promise<PaymentVerifyResult> {
  const qs = authQuery(auth);
  return requestJson<PaymentVerifyResult>(
    `/api/public/payments/verify${qs}`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
    },
    'Unable to verify payment signature',
  );
}


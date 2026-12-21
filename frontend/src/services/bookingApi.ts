import type {
  AddonOrder,
  AddonVerifyInput,
  AddonVerifyResult,
  BookingCreateInput,
  EmergencyContactInput,
  GearSelection,
  BookingReservation,
  CustomerRosterTravelerInput,
  PaymentOrder,
  PaymentVerifyInput,
  PaymentVerifyResult,
  PriceQuote,
  PriceQuoteInput,
  SafetyProfileUpdateInput,
  WaitlistJoinInput,
  WaitlistJoinResult,
} from '../types/booking';
import { apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

async function requestJson<T>(url: string, init: RequestInit, fallbackError: string): Promise<T> {
  const response = await apiFetch(`${API_BASE_URL}${url}`, init);
  if (!response.ok) {
    throw await toApiError(response, fallbackError);
  }
  return (await response.json()) as T;
}

/** Proof of ownership goes in headers, never in the URL, so it stays out of access logs. */
export function bookingAuthHeaders(params: {
  email?: string;
  token?: string | null;
}): Record<string, string> {
  return {
    ...(params.token ? { 'X-Booking-Token': params.token } : {}),
    // Headers only carry plain characters; anything else is escaped and simply will not match.
    ...(params.email
      ? { 'X-Booking-Email': /^[\x20-\x7e]*$/.test(params.email) ? params.email : encodeURI(params.email) }
      : {}),
  };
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
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}`,
    { headers: { Accept: 'application/json', ...bookingAuthHeaders(auth) }, signal },
    'Unable to retrieve booking details',
  );
}

/**
 * Add or change travellers' emergency contacts on a confirmed booking before departure.
 */
export function updateEmergencyContacts(
  publicReference: string,
  contacts: EmergencyContactInput[],
  auth: { email?: string; token?: string | null },
): Promise<BookingReservation> {
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/emergency-contacts`,
    {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders(auth) },
      body: JSON.stringify({ contacts }),
    },
    'Unable to save the emergency contacts',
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
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(publicReference)}/cancel`,
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...bookingAuthHeaders(auth),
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
  return requestJson<PaymentOrder>(
    '/api/public/payments/order',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...bookingAuthHeaders(auth),
      },
      body: JSON.stringify({ bookingReference }),
    },
    'Unable to initiate payment order',
  );
}

/**
 * Open (or reuse) a Razorpay order for gear added to a confirmed booking.
 */
export function createAddonOrder(
  bookingReference: string,
  items: GearSelection[],
  auth: { email?: string; token?: string | null },
): Promise<AddonOrder> {
  return requestJson<AddonOrder>(
    `/api/public/bookings/${encodeURIComponent(bookingReference)}/addons/order`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders(auth) },
      body: JSON.stringify({ items }),
    },
    'Unable to start the gear payment',
  );
}

/**
 * Verify a gear payment; the server adds the gear only after Razorpay reports the capture.
 */
export function verifyAddonPayment(
  bookingReference: string,
  payload: AddonVerifyInput,
  auth: { email?: string; token?: string | null },
): Promise<AddonVerifyResult> {
  return requestJson<AddonVerifyResult>(
    `/api/public/bookings/${encodeURIComponent(bookingReference)}/addons/verify`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders(auth) },
      body: JSON.stringify(payload),
    },
    'Unable to verify the gear payment',
  );
}

/**
 * Submit Razorpay checkout callback fields to the backend for HMAC verification.
 */
export function verifyRazorpayPayment(
  payload: PaymentVerifyInput,
  auth: { email?: string; token?: string | null },
): Promise<PaymentVerifyResult> {
  return requestJson<PaymentVerifyResult>(
    '/api/public/payments/verify',
    {
      method: 'POST',
      headers: {
        Accept: 'application/json',
        'Content-Type': 'application/json',
        ...bookingAuthHeaders(auth),
      },
      body: JSON.stringify(payload),
    },
    'Unable to verify payment signature',
  );
}

/**
 * Live checkout price breakdown (group discount and promo code). Nothing is reserved; the
 * reservation re-checks everything on the server.
 */
export function fetchPriceQuote(input: PriceQuoteInput, signal?: AbortSignal): Promise<PriceQuote> {
  return requestJson<PriceQuote>(
    '/api/public/pricing/quote',
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    },
    'Unable to calculate the price',
  );
}

/** Join the waitlist for a sold-out departure batch. */
export function joinBatchWaitlist(
  batchId: string,
  input: WaitlistJoinInput,
  signal?: AbortSignal,
): Promise<WaitlistJoinResult> {
  return requestJson<WaitlistJoinResult>(
    `/api/public/batches/${encodeURIComponent(batchId)}/waitlist`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
      signal,
    },
    'Unable to join the waitlist',
  );
}

/** Save emergency contact, blood group, medical notes, waiver, and co-traveler details. */
export function saveSafetyProfile(
  bookingReference: string,
  payload: SafetyProfileUpdateInput,
  auth: { email?: string; token?: string | null },
): Promise<BookingReservation> {
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(bookingReference)}/safety-profile`,
    {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders(auth) },
      body: JSON.stringify(payload),
    },
    'Unable to save safety profile',
  );
}

/** Create a Razorpay order for the remaining advance balance due on a confirmed booking. */
export function createBalanceOrder(
  bookingReference: string,
  auth: { email?: string; token?: string | null },
): Promise<PaymentOrder> {
  return requestJson<PaymentOrder>(
    `/api/public/bookings/${encodeURIComponent(bookingReference)}/balance/order`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders(auth) },
    },
    'Unable to initialize balance payment',
  );
}

/** Verify Razorpay balance payment signature and clear remaining balance due. */
export function verifyBalancePayment(
  bookingReference: string,
  payload: AddonVerifyInput,
  auth: { email?: string; token?: string | null },
): Promise<BookingReservation> {
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(bookingReference)}/balance/verify`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders(auth) },
      body: JSON.stringify(payload),
    },
    'Unable to verify balance payment',
  );
}


/** Customer adds or edits co-travellers via the booking share link (token required). */
export function saveCustomerRoster(
  bookingReference: string,
  travelers: CustomerRosterTravelerInput[],
  token: string,
  expectedRosterRevision?: number,
): Promise<BookingReservation> {
  return requestJson<BookingReservation>(
    `/api/public/bookings/${encodeURIComponent(bookingReference)}/roster`,
    {
      method: 'PUT',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...bookingAuthHeaders({ token }) },
      body: JSON.stringify(
        typeof expectedRosterRevision === 'number'
          ? { travelers, expectedRosterRevision }
          : { travelers },
      ),
    },
    'Unable to save your group details',
  );
}

interface IdPhotoUploadUrl {
  uploadUrl: string;
  objectKey: string;
  expiresInSeconds: number;
}

/**
 * Upload one traveller's ID photo on a permit trek: the API issues a presigned PUT for a
 * server-chosen private key, the browser PUTs straight to S3, then the key is confirmed.
 */
export async function uploadTravelerIdPhoto(
  bookingReference: string,
  travelerId: string,
  token: string,
  photo: Blob,
): Promise<void> {
  const base = `/api/public/bookings/${encodeURIComponent(bookingReference)}/travelers/${encodeURIComponent(travelerId)}/id-photo`;
  const auth = bookingAuthHeaders({ token });
  const issued = await requestJson<IdPhotoUploadUrl>(
    `${base}/upload-url`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...auth },
      body: JSON.stringify({ contentType: photo.type, fileSize: photo.size }),
    },
    'Unable to start the ID photo upload',
  );
  const put = await apiFetch(issued.uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Type': photo.type },
    body: photo,
  });
  if (!put.ok) throw new Error('ID photo upload failed. Check your connection and try again.');
  const confirmed = await apiFetch(`${API_BASE_URL}${base}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json', ...auth },
    body: JSON.stringify({ objectKey: issued.objectKey }),
  });
  if (!confirmed.ok) throw await toApiError(confirmed, 'Unable to save the ID photo');
}

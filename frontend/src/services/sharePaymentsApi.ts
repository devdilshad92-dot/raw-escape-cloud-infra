import { apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface SharePaymentPublic {
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  label: string;
  amountInr: number;
  paidInr: number;
  dueInr: number;
  linkExpiresAt: string;
  hasPendingPayment: boolean;
}

export interface ShareOrderResponse {
  paymentId: string;
  bookingReference: string;
  provider: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
}

export interface ShareVerifyPayload {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

async function publicSharePost<T>(
  path: string,
  body: Record<string, unknown>,
  fallbackError: string,
  signal?: AbortSignal,
): Promise<T> {
  const res = await apiFetch(`${API_BASE_URL}${path}`, {
    method: 'POST',
    headers: {
      Accept: 'application/json',
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw await toApiError(res, fallbackError);
  return (await res.json()) as T;
}

export function resolveShareLink(
  token: string,
  signal?: AbortSignal,
): Promise<SharePaymentPublic> {
  return publicSharePost<SharePaymentPublic>(
    '/api/public/share-payments/resolve',
    { token },
    'This payment link is no longer valid. Ask the organiser for a new one.',
    signal,
  );
}

export function createShareOrder(token: string): Promise<ShareOrderResponse> {
  return publicSharePost<ShareOrderResponse>(
    '/api/public/share-payments/order',
    { token },
    'Unable to start payment. Please try again.',
  );
}

export function verifySharePayment(
  token: string,
  payload: ShareVerifyPayload,
): Promise<SharePaymentPublic> {
  return publicSharePost<SharePaymentPublic>(
    '/api/public/share-payments/verify',
    {
      token,
      razorpayOrderId: payload.razorpayOrderId,
      razorpayPaymentId: payload.razorpayPaymentId,
      razorpaySignature: payload.razorpaySignature,
    },
    'We could not verify this payment yet.',
  );
}

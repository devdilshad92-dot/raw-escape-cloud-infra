import type {
  BookingCancellation,
  BookingCredits,
  CancellationInput,
  CancellationPolicy,
  CancellationPolicyInput,
  CancellationQuote,
  GearLine,
  GearStatus,
  MoveInput,
  MoveQuote,
  MoveResult,
  TravelCredit,
  TravelCreditConfig,
  TravelCreditList,
} from '../types/bookingChanges';
import { adminJson } from './insightsApi';

const send = <T>(
  path: string,
  token: string,
  fallback: string,
  body?: unknown,
  key?: string,
  method = 'POST',
): Promise<T> =>
  adminJson<T>(path, token, fallback, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    ...(key ? { headers: { 'Idempotency-Key': key } } : {}),
  });

// --- Refund policies and credit settings

export const fetchPolicies = (token: string, signal?: AbortSignal) =>
  adminJson<CancellationPolicy[]>(
    '/cancellation-policies',
    token,
    'Unable to load refund policies.',
    { signal },
  );

export const savePolicyDraft = (token: string, input: CancellationPolicyInput, id?: string | null) =>
  send<CancellationPolicy>(
    id ? `/cancellation-policies/${id}` : '/cancellation-policies',
    token,
    'Unable to save the draft.',
    input,
    undefined,
    id ? 'PUT' : 'POST',
  );

export const publishPolicy = (token: string, id: string, effectiveFrom: string) =>
  send<CancellationPolicy>(
    `/cancellation-policies/${id}/publish`,
    token,
    'Unable to publish the policy.',
    { effectiveFrom },
  );

export const retirePolicy = (token: string, id: string) =>
  send<CancellationPolicy>(
    `/cancellation-policies/${id}/retire`,
    token,
    'Unable to retire the policy.',
  );

export const fetchCreditSettings = (token: string, signal?: AbortSignal) =>
  adminJson<TravelCreditConfig>(
    '/travel-credit-settings',
    token,
    'Unable to load the travel credit setting.',
    { signal },
  );

export const saveCreditSettings = (token: string, config: TravelCreditConfig) =>
  send<TravelCreditConfig>(
    '/travel-credit-settings',
    token,
    'Unable to save the travel credit setting.',
    config,
    undefined,
    'PUT',
  );

export const fetchTravelCredits = (token: string, signal?: AbortSignal) =>
  adminJson<TravelCreditList>('/travel-credits?limit=200', token, 'Unable to load travel credit.', {
    signal,
  });

export const cancelTravelCredit = (token: string, id: string, reason: string) =>
  send<TravelCredit>(`/travel-credits/${id}/cancel`, token, 'Unable to cancel the credit.', {
    reason,
  });

// --- One booking

export const fetchCancellations = (token: string, bookingId: string, signal?: AbortSignal) =>
  adminJson<BookingCancellation[]>(
    `/bookings/${bookingId}/cancellations`,
    token,
    'Unable to load cancellations.',
    { signal },
  );

export const previewCancellation = (token: string, bookingId: string, input: CancellationInput) =>
  send<CancellationQuote>(
    `/bookings/${bookingId}/cancellations/preview`,
    token,
    'Unable to work out the refund.',
    input,
  );

export const confirmCancellation = (
  token: string,
  bookingId: string,
  input: CancellationInput,
  quote: CancellationQuote,
  reason: string,
  key: string,
) =>
  send<{ cancellation: BookingCancellation; remainingSeats: number }>(
    `/bookings/${bookingId}/cancellations`,
    token,
    'Unable to cancel these seats.',
    {
      ...input,
      reason,
      expectedTotalInr: quote.newTotalInr,
      expectedRefundablePaise: quote.refundablePaise,
    },
    key,
  );

export const returnMovedMoney = (token: string, bookingId: string, cancellationId: string) =>
  send<{ returnedPaise: number; sourceReference: string }>(
    `/bookings/${bookingId}/cancellations/${cancellationId}/return-moved-money`,
    token,
    'Unable to send the money back to the first booking.',
  );

export const previewMove = (token: string, bookingId: string, input: MoveInput) =>
  send<MoveQuote>(
    `/bookings/${bookingId}/moves/preview`,
    token,
    'Unable to work out the new price.',
    input,
  );

export const confirmMove = (
  token: string,
  bookingId: string,
  input: MoveInput,
  quote: MoveQuote,
  reason: string,
  key: string,
) =>
  send<MoveResult>(
    `/bookings/${bookingId}/moves`,
    token,
    'Unable to move these seats.',
    {
      ...input,
      reason,
      expectedNewFareInr: quote.newFareInr,
      expectedMovedPaise: quote.movedPaise,
    },
    key,
  );

export const fetchBookingCredits = (token: string, bookingId: string, signal?: AbortSignal) =>
  adminJson<BookingCredits>(
    `/bookings/${bookingId}/travel-credits`,
    token,
    'Unable to load travel credit.',
    { signal },
  );

export const issueTravelCredit = (
  token: string,
  bookingId: string,
  input: { cancellationId: string; amountPaise: number; note: string | null },
  key: string,
) =>
  send<BookingCredits>(
    `/bookings/${bookingId}/travel-credits`,
    token,
    'Unable to give travel credit.',
    input,
    key,
  );

export const redeemTravelCredit = (
  token: string,
  bookingId: string,
  creditId: string,
  amountInr: number,
  key: string,
) =>
  send<BookingCredits>(
    `/bookings/${bookingId}/travel-credits/redeem`,
    token,
    'Unable to use this credit.',
    { creditId, amountInr },
    key,
  );

export const restoreTravelCredit = (token: string, bookingId: string, creditId: string) =>
  send<BookingCredits>(
    `/bookings/${bookingId}/travel-credits/restore`,
    token,
    'Unable to take the credit off this booking.',
    { creditId },
  );

export const fetchGearStatus = (token: string, bookingId: string, signal?: AbortSignal) =>
  adminJson<GearLine[]>(`/bookings/${bookingId}/gear`, token, 'Unable to load gear.', { signal });

export const setGearStatus = (
  token: string,
  bookingId: string,
  line: { itemId: string; mode: string; status: GearStatus },
) =>
  send<GearLine[]>(
    `/bookings/${bookingId}/gear`,
    token,
    'Unable to save the gear status.',
    line,
    undefined,
    'PUT',
  );

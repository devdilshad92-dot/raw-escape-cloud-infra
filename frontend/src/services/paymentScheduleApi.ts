import { adminRequest } from './adminCmsApi';

export type MilestonePaymentStatus = 'UNPAID' | 'PARTIAL' | 'PAID';
export type ScheduleState = 'NONE' | 'OK' | 'NEEDS_REVIEW' | 'NOT_ELIGIBLE';

export interface PaymentMilestone {
  id: string | null;
  sequence: number;
  label: string;
  dueOn: string | null;
  amountInr: number;
  /** Null while the schedule needs a review or is not tracked. */
  coveredInr: number | null;
  remainingInr: number | null;
  paymentStatus: MilestonePaymentStatus | null;
  isOverdue: boolean;
  dueToday: boolean;
  afterDeparture: boolean;
}

export interface PaymentSchedule {
  bookingId: string;
  revision: number;
  state: ScheduleState;
  reviewReasons: string[];
  totalInr: number;
  coveredInr: number;
  balanceDueInr: number;
  scheduledInr: number;
  mismatchInr: number;
  milestones: PaymentMilestone[];
  quotationSuggestion: PaymentMilestone[];
}

export interface PaymentMilestoneInput {
  label: string;
  dueOn: string;
  amountInr: number;
}

const path = (bookingId: string) =>
  `/api/admin/bookings/${encodeURIComponent(bookingId)}/payment-schedule`;

export async function getPaymentSchedule(
  token: string,
  bookingId: string,
  signal?: AbortSignal,
): Promise<PaymentSchedule> {
  const res = await adminRequest(
    path(bookingId),
    token,
    { method: 'GET', signal },
    'Could not load the payment schedule.',
  );
  return (await res.json()) as PaymentSchedule;
}

export async function savePaymentSchedule(
  token: string,
  bookingId: string,
  body: { milestones: PaymentMilestoneInput[]; expectedRevision: number; reason: string },
): Promise<PaymentSchedule> {
  const res = await adminRequest(
    path(bookingId),
    token,
    { method: 'PUT', body: JSON.stringify(body) },
    'Could not save the payment schedule.',
  );
  return (await res.json()) as PaymentSchedule;
}

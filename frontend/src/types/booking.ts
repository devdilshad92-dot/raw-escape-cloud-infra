/**
 * Domain contracts matching FastAPI CamelModel booking & payment schemas.
 */

export interface TravelerInput {
  fullName: string;
  age?: number | null;
  gender?: string | null;
  phone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  medicalNotes?: string | null;
}

export interface BookingCreateInput {
  batchId: string;
  seatCount: number;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint?: string | null;
  whatsappOptIn: boolean;
  travelers: TravelerInput[];
  notes?: string | null;
  idempotencyKey?: string | null;
}

export interface TravelerRecord {
  id: string;
  fullName: string;
  age: number | null;
  gender: string | null;
  phone: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
}

export interface BookingStatusHistoryEntry {
  fromStatus: string | null;
  toStatus: string;
  reason: string | null;
  actorType: string;
  createdAt: string;
}

export interface BookingBatchSummary {
  id: string;
  tripSlug: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  locationSummary: string;
  durationLabel: string;
}

export interface BookingReservation {
  id: string;
  publicReference: string;
  lookupToken: string | null;
  status: string;
  seatCount: number;
  unitPriceInr: number;
  totalAmountInr: number;
  totalFormatted: string;
  currency: string;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint: string | null;
  whatsappOptIn: boolean;
  reservedUntil: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  batch: BookingBatchSummary;
  travelers: TravelerRecord[];
  statusHistory: BookingStatusHistoryEntry[];
}

export interface PaymentOrder {
  paymentId: string;
  bookingReference: string;
  provider: string;
  orderId: string;
  amountPaise: number;
  currency: string;
  keyId: string;
}

export interface PaymentVerifyInput {
  bookingReference: string;
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface PaymentVerifyResult {
  bookingReference: string;
  bookingStatus: string;
  paymentStatus: string;
  signatureVerified: boolean;
}


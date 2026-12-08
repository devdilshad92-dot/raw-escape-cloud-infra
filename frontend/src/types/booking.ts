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
  /** Re-validated on the server; an inapplicable code fails with `invalid_promo_code`. */
  promoCode?: string | null;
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
  /** Price breakdown fixed at reservation time: total = subtotal − discounts. */
  subtotalInr?: number;
  groupDiscountPercent?: number | null;
  groupDiscountInr?: number;
  promoCode?: string | null;
  promoDiscountInr?: number;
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

export interface PriceQuoteInput {
  batchId: string;
  seatCount: number;
  promoCode?: string | null;
}

/** `POST /api/public/pricing/quote`: live breakdown in whole rupees; nothing is reserved. */
export interface PriceQuote {
  batchId: string;
  seatCount: number;
  unitPriceInr: number;
  subtotalInr: number;
  groupDiscountPercent: number | null;
  groupDiscountInr: number;
  groupDiscountMinSeats: number | null;
  promoCode: string | null;
  promoDiscountInr: number;
  /** Why the requested promo code was not applied, when it was not. */
  promoError: string | null;
  totalInr: number;
  totalFormatted: string;
}

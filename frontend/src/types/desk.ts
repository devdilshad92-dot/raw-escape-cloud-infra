import type { BookingSource, OfflinePaymentMethod } from './admin';

export interface DeskDraftTraveler {
  fullName: string;
  dob?: string | null;
  idProofType?: string | null;
  idProofNumber?: string | null;
}

export interface DeskDraftPayload {
  bookingSource?: Exclude<BookingSource, 'WEBSITE'> | null;
  leadReferralSource?: string | null;
  seatCount?: number | null;
  leadName?: string | null;
  leadEmail?: string | null;
  leadPhone?: string | null;
  countryCode?: string | null;
  leadDob?: string | null;
  leadIdProofType?: string | null;
  leadIdProofNumber?: string | null;
  pickupPoint?: string | null;
  packageId?: string | null;
  gear?: Record<string, number> | null;
  travelers?: DeskDraftTraveler[] | null;
  manualDiscountInr?: string | null;
  manualDiscountReason?: string | null;
  redeemPoints?: string | null;
  amountPaidInr?: string | null;
  paymentMethod?: OfflinePaymentMethod | null;
  offlinePaymentNote?: string | null;
  allowOverbook?: boolean | null;
  notes?: string | null;
}

export interface DeskDraft {
  id: string;
  batchId: string | null;
  label: string;
  payload: DeskDraftPayload;
  createdAt: string;
  updatedAt: string;
  expiresAt: string;
}

export interface DeskDraftWriteInput {
  batchId: string | null;
  label: string;
  payload: DeskDraftPayload;
}

export interface PaymentLinkSharedResponse {
  ok: boolean;
  sharedAt: string;
}

export interface PaymentProofResponse {
  paymentId: string;
  hasProof: boolean;
}

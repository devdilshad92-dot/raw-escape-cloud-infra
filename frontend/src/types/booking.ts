import type { GearMode, PackingCategory, PickupPoint } from './landing';

/** A gear add-on request; the server prices it from the trip's rate card. */
export interface GearSelection {
  itemId: string;
  mode: GearMode;
  quantity: number;
}

/** A gear add-on line as priced by the server. */
export interface GearAddon extends GearSelection {
  name: string;
  unitPriceInr: number;
  lineTotalInr: number;
}

/**
 * Domain contracts matching FastAPI CamelModel booking & payment schemas.
 */

export type IdProofType = 'Aadhaar' | 'PAN' | 'Driving License';

export interface TravelerInput {
  fullName: string;
  age?: number | null;
  dob?: string | null;
  gender?: string | null;
  phone?: string | null;
  idProofType?: IdProofType | null;
  idProofNumber?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelationship?: string | null;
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
  /** Personal squad referral code from a confirmed booking (instead of a promo code). */
  referralCode?: string | null;
  /** Required when the trip has packages; the package sets the per-seat price. */
  packageId?: string | null;
  /** Optional gear add-ons; always charged with the first online payment. */
  gear?: GearSelection[];
  /** `ADVANCE` pays the batch's per-seat deposit now and the balance later. */
  paymentOption?: PaymentOption;
  /** The refund policy shown to the customer; required while one is in force. */
  acceptedPolicyId?: string | null;
}

export type PaymentOption = 'FULL' | 'ADVANCE';

export interface TravelerRecord {
  id: string;
  fullName: string;
  age: number | null;
  dob?: string | null;
  gender: string | null;
  phone: string | null;
  idProofType?: IdProofType | string | null;
  idProofNumber?: string | null;
  forestPermitTaken?: boolean;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship?: string | null;
  /** True once an ID photo is stored for forest permits; the file itself is never public. */
  idPhotoUploaded?: boolean;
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
  /** Forest-permit trek: travellers are asked for an ID photo. */
  requiresPermit?: boolean;
}

export interface BookingReservation {
  id: string;
  publicReference: string;
  lookupToken: string | null;
  /** Bumped on every traveller-list change; send it back to detect stale saves. */
  rosterRevision?: number;
  status: string;
  seatCount: number;
  /** Booking-level forest permit status (read-only for customers). */
  forestPermitTaken?: boolean;
  unitPriceInr: number;
  /** Price breakdown fixed at reservation time: total = subtotal − discounts. */
  subtotalInr?: number;
  groupDiscountPercent?: number | null;
  groupDiscountInr?: number;
  promoCode?: string | null;
  promoDiscountInr?: number;
  totalAmountInr: number;
  totalFormatted: string;
  /** Payment split: the upfront amount is charged online; the balance is collected later. */
  paymentOption?: PaymentOption;
  upfrontAmountInr?: number;
  upfrontFormatted?: string;
  balanceDueInr?: number;
  balancePaidAt?: string | null;
  currency: string;
  leadName: string;
  leadEmail: string;
  leadPhone: string;
  pickupPoint: string | null;
  /** Snapshot of the chosen trip package, if the trip offered packages. */
  packageId?: string | null;
  packageName?: string | null;
  packagePickupLocation?: string | null;
  /** Itemized gear add-ons; `totalAmountInr` includes `addonsTotalInr`. */
  gearAddons?: GearAddon[];
  addonsTotalInr?: number;
  whatsappOptIn: boolean;
  bloodGroup?: string | null;
  medicalNotes?: string | null;
  waiverAcceptedAt?: string | null;
  reservedUntil: string | null;
  confirmedAt: string | null;
  cancelledAt: string | null;
  batch: BookingBatchSummary;
  /** The trip's packing checklist for the traveller's readiness list. */
  packingList?: PackingCategory[];
  /** Trip pickup point matching this booking's boarding choice, with coordinates if set. */
  meetingPoint?: PickupPoint | null;
  /** This booking's own squad code (confirmed bookings, when referrals are on). */
  squadReferralCode?: string | null;
  referralCodeUsed?: string | null;
  referralDiscountInr?: number;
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

/** Razorpay order for gear added to a confirmed booking. */
export interface AddonOrder extends PaymentOrder {
  addons: GearAddon[];
  addonsTotalInr: number;
}

export interface SafetyProfileTravelerInput {
  travelerId: string;
  fullName: string;
  phone?: string | null;
  age?: number | null;
  dob?: string | null;
  idProofType?: IdProofType | null;
  idProofNumber?: string | null;
}

export type BloodGroupOption = 'A+' | 'A-' | 'B+' | 'B-' | 'O+' | 'O-' | 'AB+' | 'AB-';

export interface SafetyProfileUpdateInput {
  expectedRosterRevision?: number | null;
  emergencyContactName: string;
  emergencyContactPhone: string;
  emergencyContactRelationship: string;
  bloodGroup?: BloodGroupOption | null;
  medicalNotes?: string | null;
  waiverAccepted: boolean;
  travelers: SafetyProfileTravelerInput[];
}

export interface AddonVerifyInput {
  razorpayOrderId: string;
  razorpayPaymentId: string;
  razorpaySignature: string;
}

export interface AddonVerifyResult {
  bookingReference: string;
  paymentStatus: string;
  signatureVerified: boolean;
  /** True once the gear is on the booking. */
  addonsApplied: boolean;
  gearAddons: GearAddon[];
  addonsTotalInr: number;
  totalAmountInr: number;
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
  referralCode?: string | null;
  /** Required when the trip has packages. */
  packageId?: string | null;
  gear?: GearSelection[];
}

/** `POST /api/public/pricing/quote`: live breakdown in whole rupees; nothing is reserved. */
export interface PriceQuote {
  batchId: string;
  seatCount: number;
  packageId?: string | null;
  packageName?: string | null;
  unitPriceInr: number;
  subtotalInr: number;
  groupDiscountPercent: number | null;
  groupDiscountInr: number;
  groupDiscountMinSeats: number | null;
  promoCode: string | null;
  promoDiscountInr: number;
  /** Why the requested promo code was not applied, when it was not. */
  promoError: string | null;
  referralCode?: string | null;
  referralDiscountInr?: number;
  /** Why the requested squad code was not applied, when it was not. */
  referralError?: string | null;
  gearAddons?: GearAddon[];
  addonsTotalInr?: number;
  /** Discounted trip fare without add-ons. */
  fareTotalInr?: number;
  /** Payable total: fare + add-ons. */
  totalInr: number;
  totalFormatted: string;
  /** Per-seat deposit offered by the batch, if any. */
  advanceAmountInr?: number | null;
  /** Due now with a deposit (deposit × seats + add-ons); null when no deposit applies. */
  advanceTotalInr?: number | null;
  balanceAfterAdvanceInr?: number | null;
}

/** `POST /api/public/batches/{batchId}/waitlist` body. */
export interface WaitlistJoinInput {
  name: string;
  email: string;
  phone: string;
  seatsRequested: number;
  whatsappOptIn: boolean;
}

export interface WaitlistJoinResult {
  batchId: string;
  seatsRequested: number;
  joined: boolean;
}

/** `PUT /api/public/bookings/{ref}/emergency-contacts` line. */
export interface EmergencyContactInput {
  travelerId: string;
  name: string;
  phone: string;
  relationship: string;
}

/** A co-traveller row a customer adds/edits from the booking share link. */
export interface CustomerRosterTravelerInput {
  travelerId?: string | null;
  fullName: string;
  dob?: string | null;
  idProofType?: IdProofType | null;
  /** Masked values (containing •) keep the stored number unchanged. */
  idProofNumber?: string | null;
}

export interface InvitationMyDetails {
  fullName: string;
  dob: string | null;
  gender: string | null;
  phone: string | null;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship: string | null;
  hasMedicalNotes: boolean;
}

export interface InvitationPublic {
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  organizerFirstName: string;
  label: string | null;
  completed: boolean;
  myDetails: InvitationMyDetails | null;
}

export interface InvitationCompleteInput {
  fullName: string;
  dob?: string | null;
  gender?: string | null;
  phone?: string | null;
  emergencyContactName?: string | null;
  emergencyContactPhone?: string | null;
  emergencyContactRelationship?: string | null;
  medicalNotes?: string | null;
}

export interface CancellationRules {
  tiers: Array<{ minDaysBefore: number; refundPercent: number }>;
  operatorRefundPercent: number;
  weatherRefundPercent: number;
  noShowRefundPercent: number;
}

/** Refund rules a customer accepts when booking today. */
export interface RefundRules {
  policyId: string;
  name: string;
  effectiveFrom: string;
  rules: CancellationRules;
}

export interface CancellationPolicy {
  id: string;
  name: string;
  tripId: string | null;
  status: 'DRAFT' | 'PUBLISHED' | 'RETIRED';
  rules: CancellationRules;
  effectiveFrom: string | null;
  publishedAt: string | null;
  inForce: boolean;
}

export interface CancellationPolicyInput {
  name: string;
  tripId: string | null;
  rules: CancellationRules;
}

export type CancellationKind = 'CUSTOMER' | 'OPERATOR' | 'WEATHER' | 'NO_SHOW';

export interface SeatChoice {
  travelerIds: string[];
  unnamedSeats: number;
}

export interface CancellationInput extends SeatChoice {
  kind: CancellationKind;
  gear: Array<{ itemId: string; mode: string; quantity: number }>;
  chargeInr: number | null;
}

export interface CancellationGearLine {
  itemId: string;
  name: string;
  mode: string;
  quantity: number;
  unitPriceInr: number;
  status: string | null;
}

export interface CancellationQuote {
  /** Gear being given back, its price, and the part kept (null for one charge entered by hand). */
  cancelledGear?: CancellationGearLine[];
  gearValueInr?: number;
  gearChargeInr?: number | null;
  seats: number;
  remainingSeats: number;
  wholeBooking: boolean;
  daysBefore: number;
  policyName: string | null;
  refundPercent: number | null;
  needsManualCharge: boolean;
  originalTotalInr: number;
  cancelledValueInr: number;
  chargeInr: number;
  newTotalInr: number;
  paidPaise: number;
  refundedPaise: number;
  refundablePaise: number;
  balanceDueInr: number;
  gearToReview: Array<{
    itemId: string;
    name: string;
    mode: string;
    quantity: number;
    unitPriceInr: number;
    status: string | null;
  }>;
  invoiceNeedsCorrection: boolean;
}

export interface BookingCancellation {
  id: string;
  kind: string;
  reason: string;
  wholeBooking: boolean;
  seats: number;
  refundPercent: number | null;
  cancelledValueInr: number;
  chargeInr: number;
  refundablePaise: number;
  refundedPaise: number;
  pendingPaise: number;
  creditedPaise: number;
  outstandingPaise: number;
  createdAt: string;
}

export interface TravelCreditConfig {
  enabled: boolean;
  validMonths: number | null;
}

export interface TravelCredit {
  id: string;
  code: string;
  customerId: string;
  customerName: string;
  sourceBookingId: string;
  sourceReference: string;
  status: 'ACTIVE' | 'USED' | 'EXPIRED' | 'CANCELLED';
  issuedPaise: number;
  usedPaise: number;
  availablePaise: number;
  expiresOn: string;
  note: string | null;
  createdAt: string;
}

export interface BookingCredits {
  enabled: boolean;
  appliedPaise: number;
  applied: Array<{ creditId: string; code: string; amountPaise: number }>;
  balanceDueInr: number;
  issued: TravelCredit[];
  usable: TravelCredit[];
}

export interface TravelCreditList {
  items: TravelCredit[];
  total: number;
  liabilityPaise: number;
  issuedPaise: number;
  redeemedPaise: number;
  expiredPaise: number;
}

export interface MoveInput extends SeatChoice {
  targetBatchId: string;
  newFareInr: number | null;
}

export interface MoveQuote {
  seats: number;
  wholeBooking: boolean;
  sameTrip: boolean;
  targetTripTitle: string;
  targetBatchCode: string;
  targetStartDate: string;
  seatsLeftAfter: number;
  oldFareInr: number;
  newFareInr: number;
  fareDifferenceInr: number;
  movedPaise: number;
  movedTotalInr: number;
  movedBalanceDueInr: number;
  overpaidPaise: number;
  remainingSeats: number;
  remainingTotalInr: number;
  remainingBalanceDueInr: number;
  gearStays: boolean;
  invoiceNeedsCorrection: boolean;
}

export interface MoveResult {
  newReference: string | null;
  seats: number;
  movedPaise: number;
  overpaidPaise: number;
}

export type GearStatus = 'NOT_ISSUED' | 'ISSUED' | 'RETURNED' | 'DELIVERED';

export interface GearLine {
  itemId: string;
  name: string;
  mode: string;
  quantity: number;
  status: GearStatus | null;
}

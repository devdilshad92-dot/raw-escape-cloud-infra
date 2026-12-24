export interface LeadWeights {
  followUp: number;
  departure: number;
  stage: number;
  groupSize: number;
  interest: number;
  returning: number;
}

export interface InsightsConfig {
  leadPriorityEnabled: boolean;
  leadWeights: LeadWeights;
  leadHighFrom: number;
  leadMediumFrom: number;
  breakEvenAlertsEnabled: boolean;
  breakEvenAlertDays: number;
  demandAlertsEnabled: boolean;
  slowAlertDays: number;
  slowOccupancyPercent: number;
  fastSeatsPerWeek: number;
  waitlistExactFitFirst: boolean;
  quotationExpiryDays: number;
  inactiveCustomerMonths: number;
  reviewRequestDays: number;
  balanceReminderDays: number;
  rosterReminderDays: number;
  departureUpdateDays: number;
  refundOldDays: number;
  duplicateBillDays: number;
  duplicateExpenseDays: number;
  receiptNeededAboveInr: number;
  costAboveUsualPercent: number;
  minPastDepartures: number;
}

export type CostBasis = 'FIXED' | 'PER_TRAVELLER' | 'PER_VEHICLE';

export interface CostEstimateLine {
  category: string;
  basis: CostBasis;
  amountInr: number;
  seatsPerVehicle: number | null;
  note: string | null;
  isComplete: boolean;
}

export interface CategoryCost {
  category: string;
  actualPaise: number;
  committedPaise: number;
  plannedPaise: number;
  stillExpectedPaise: number;
  complete: boolean;
}

export interface ProjectionScenario {
  key: 'now' | 'break_even' | 'full';
  seats: number;
  incomePaise: number;
  costPaise: number;
  profitPaise: number;
}

export interface DepartureProjection {
  batchId: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  travellers: number;
  capacity: number;
  receivedPaise: number;
  owedToCustomersPaise: number;
  stillToCollectPaise: number;
  marginPaise: number;
  taxPaise: number;
  projectedIncomePaise: number;
  projectedCostPaise: number;
  projectedProfitPaise: number;
  creditUsedPaise: number;
  seatPriceInr: number;
  categories: CategoryCost[];
  missingCategories: string[];
  incomplete: boolean;
  breakEvenStatus: 'COSTS_MISSING' | 'REACHED' | 'SEATS_NEEDED' | 'NOT_REACHABLE' | 'LOSS_PER_SEAT';
  breakEvenSeats: number | null;
  seatsNeeded: number | null;
  scenarios: ProjectionScenario[];
  calculatedAt: string;
}

export interface BatchCostPlan {
  lines: CostEstimateLine[];
  projection: DepartureProjection;
}

export interface DepartureDemand {
  batchId: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  daysToStart: number;
  travellingSeats: number;
  sellableSeats: number;
  seatsLeft: number;
  occupancyPercent: number;
  newSeats24H: number;
  newSeats7D: number;
  lostSeats7D: number;
  waitlistSeats: number;
  pace: 'FAST' | 'SLOW' | 'NORMAL';
  paceReason: string;
  usualOccupancyPercent: number | null;
  pastDepartures: number;
  sellOut: { earliest: string; latest: string; evidence: string } | null;
  historyNote: string | null;
}

export interface UnmetDemand {
  tripId: string;
  tripTitle: string;
  waitlistSeatsOnFull: number;
  leadMonthsWithoutDeparture: Record<string, number>;
  reason: string;
}

export interface DemandResponse {
  departures: DepartureDemand[];
  unmet: UnmetDemand[];
  calculatedAt: string;
}

export interface WaitlistMatch {
  entryId: string;
  batchId: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  name: string;
  phone: string;
  seatsRequested: number;
  seatsLeft: number;
  position: number;
  exactFit: boolean;
  alreadyNotified: boolean;
  reason: string;
  message: string;
}

export interface LeadPriority {
  leadId: string;
  score: number;
  level: 'HIGH' | 'MEDIUM' | 'LOW';
  parts: Array<{ label: string; points: number; maxPoints: number }>;
}

export interface LeadPrioritiesResponse {
  enabled: boolean;
  items: LeadPriority[];
}

export interface FollowUpItem {
  key: string;
  kind:
    | 'ABANDONED_CHECKOUT'
    | 'INACTIVE_CUSTOMER'
    | 'REVIEW_REQUEST'
    | 'QUOTE_EXPIRING'
    | 'BALANCE_REMINDER'
    | 'ROSTER_REMINDER'
    | 'DEPARTURE_UPDATE';
  name: string;
  phone: string | null;
  detail: string;
  onDate: string;
  /** A suggested draft; staff may pick one of their own templates instead. */
  message: string;
  bookingId?: string | null;
  customerId?: string | null;
  leadId?: string | null;
  /** False when the person did not agree to WhatsApp nudges; consentNote says what to do. */
  canWhatsapp?: boolean;
  consentNote?: string | null;
  templateVars?: Record<string, string>;
  lastMessagedAt?: string | null;
}

export interface ReviewItem {
  key: string;
  check: string;
  title: string;
  why: string;
  amountPaise: number;
  onDate: string | null;
  tab: string;
  batchId: string | null;
}

export interface FinanceReview {
  items: ReviewItem[];
  calculatedAt: string;
}

export interface CashFlowLine {
  kind: string;
  label: string;
  amountPaise: number;
  onDate: string | null;
  batchId: string | null;
}

export interface CashFlow {
  periods: Array<{ days: number; inPaise: number; outPaise: number; netPaise: number }>;
  dated: CashFlowLine[];
  undated: CashFlowLine[];
  usualMonthlyOverheadsPaise: number;
  notes: string[];
  calculatedAt: string;
}

export interface LeaderSuggestion {
  adminId: string;
  name: string;
  available: boolean;
  reasons: string[];
  ledThisTrek: number;
  ledTotal: number;
  departuresNear: number;
}

export interface TripQuality {
  tripId: string;
  title: string;
  slug: string;
  isPublished: boolean;
  percent: number;
  gaps: Array<{ field: string; level: 'REQUIRED' | 'RECOMMENDED' | 'OPTIONAL'; message: string }>;
}

export interface TodaySnapshot {
  date: string;
  confirmedBookings: number;
  confirmedSeats: number;
  occupancyDays: number;
  departures: number;
  bookedSeats: number;
  capacity: number;
  balanceDueInr: number;
  bookingsOwing: number;
  groups: {
    openEnquiries: number;
    people: number;
    quotesWaiting: number;
    quotesValueInr: number;
  };
  /** Null for roles that do not see money. */
  money: {
    collectedTodayPaise: number;
    refundedTodayPaise: number;
    collectedMonthPaise: number;
    refundedMonthPaise: number;
  } | null;
}

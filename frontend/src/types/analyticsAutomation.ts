export type AnalyticsGranularity = 'day' | 'month';
export type AnalyticsCompare = 'previous' | 'none';

export interface AnalyticsSummary {
  bookings: number;
  seats: number;
  cancelledBookings: number;
  cancellationRatePct: number | null;
  uniqueCustomers: number;
  repeatCustomers: number;
  repeatCustomerSharePct: number | null;
  leadsTotal: number;
  leadsConverted: number;
  leadConversionPct: number | null;
  collectionsPaise: number | null;
  refundsPaise: number | null;
  netCollectionsPaise: number | null;
  avgBookingValuePaise: number | null;
}

export interface AnalyticsSeriesPoint {
  bucket: string;
  label: string;
  bookings: number;
  seats: number;
  collectionsPaise: number | null;
  refundsPaise: number | null;
  netCollectionsPaise: number | null;
  avgBookingValuePaise: number | null;
}

export interface AnalyticsBookingSourceRow {
  source: string;
  bookings: number;
  seats: number;
  sharePct: number | null;
}

export interface AnalyticsLeadSourceRow {
  source: string;
  total: number;
  converted: number;
  conversionPct: number | null;
}

export interface AnalyticsOccupancyRow {
  tripId: string;
  tripTitle: string;
  month: string;
  bookedSeats: number;
  totalSeats: number;
  occupancyPct: number | null;
}

export interface AnalyticsTopTripRow {
  tripId: string;
  tripTitle: string;
  bookings: number;
  seats: number;
  netCollectionsPaise: number | null;
}

export interface AnalyticsAttributionRow {
  source: string;
  enquiries: number;
  people: number;
  brochureOpened: number;
  quoted: number;
  quoteOpened: number;
  quoteAccepted: number;
  booked: number;
  seats: number;
  netCollectionsPaise: number | null;
}

export interface AnalyticsAttribution {
  windowDays: number;
  rows: AnalyticsAttributionRow[];
  unknownBookings: number;
  unknownSeats: number;
  unknownNetCollectionsPaise: number | null;
  brochureDownloads: number;
}

export interface AnalyticsResponse {
  fromDate: string;
  toDate: string;
  compare: AnalyticsCompare;
  granularity: AnalyticsGranularity;
  moneyVisible: boolean;
  summary: AnalyticsSummary;
  previousFromDate: string | null;
  previousToDate: string | null;
  previous: AnalyticsSummary | null;
  series: AnalyticsSeriesPoint[];
  sources: AnalyticsBookingSourceRow[];
  leadsBySource: AnalyticsLeadSourceRow[];
  occupancy: AnalyticsOccupancyRow[];
  topTrips: AnalyticsTopTripRow[];
  attribution?: AnalyticsAttribution | null;
}

export type SavedReportSection =
  | 'kpis'
  | 'revenue'
  | 'bookings'
  | 'sources'
  | 'leads'
  | 'occupancy'
  | 'trips';

export interface SavedReportConfig {
  fromDate?: string | null;
  toDate?: string | null;
  presetDays?: number | null;
  compare: AnalyticsCompare;
  sections?: SavedReportSection[];
}

export interface SavedReport {
  id: string;
  adminId: string;
  name: string;
  config: SavedReportConfig;
  createdAt: string;
  updatedAt: string;
}

export type AutomationTrigger =
  | 'LEAD_STALE'
  | 'FOLLOWUP_OVERDUE'
  | 'DEPARTURE_IN_DAYS'
  | 'BALANCE_DUE_IN_DAYS'
  | 'BOOKING_CONFIRMED'
  | 'WAITLIST_SEATS_FREE'
  | 'QUOTATION_EXPIRING'
  | 'DEPARTURE_NOT_READY'
  | 'CANCELLATION_REFUND_DUE';

export type AutomationAction = 'CREATE_TASK' | 'NOTIFY_STAFF' | 'ADD_CUSTOMER_TAG';
export type AutomationRunStatus = 'DONE' | 'FAILED' | 'SKIPPED';

export interface AutomationConditions {
  hours?: number | null;
  days?: number | null;
}

export interface AutomationActionConfig {
  title?: string | null;
  details?: string | null;
  priority?: 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
  assigneeAdminId?: string | null;
  targetRole?:
    | 'super_admin'
    | 'operations_manager'
    | 'finance_manager'
    | 'content_manager'
    | 'trek_leader'
    | null;
  tag?: string | null;
}

export interface AutomationMetaItem {
  value: string;
  label: string;
  description: string;
  conditionField?: 'hours' | 'days' | null;
}

export interface AutomationMeta {
  triggers: AutomationMetaItem[];
  actions: AutomationMetaItem[];
  lastRunAt: string | null;
  recommendedInterval: string;
}

export interface AutomationRule {
  id: string;
  name: string;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  action: AutomationAction;
  actionConfig: AutomationActionConfig;
  isActive: boolean;
  activatedAt: string | null;
  lastCheckedAt: string | null;
  createdBy: string | null;
  createdByName: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface AutomationRuleInput {
  name: string;
  trigger: AutomationTrigger;
  conditions: AutomationConditions;
  action: AutomationAction;
  actionConfig: AutomationActionConfig;
  isActive?: boolean;
}

export interface AutomationRun {
  id: string;
  ruleId: string;
  ruleName: string | null;
  subjectType: string;
  subjectId: string;
  dedupeKey: string;
  status: AutomationRunStatus;
  attempts: number;
  errorCode: string | null;
  nextRetryAt: string | null;
  createdAt: string;
}

export interface AutomationDryRunSubject {
  subjectType: string;
  subjectId: string;
  label: string;
  dedupeKey: string;
}

export interface AutomationDryRunResponse {
  ruleId: string;
  count: number;
  subjects: AutomationDryRunSubject[];
}

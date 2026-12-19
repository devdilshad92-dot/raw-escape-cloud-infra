import type { AdminBatchPnlRow } from './admin';
import type { BatchRoom, BatchVehicle, TravelerAssignment } from './fieldOps';

export type DepartureView = 'upcoming' | 'past';

export interface ChecklistItem {
  key: string;
  label: string;
  mandatory: boolean;
}

export interface OperationsConfig {
  checklist: ChecklistItem[];
  defaultMinSeats: number | null;
  leaderAlertDays: number;
  readinessAlertDays: number;
  balanceAlertDays: number;
  detailsAlertDays: number;
  minSeatsAlertDays: number;
  leadStaleHours: number;
  expenseApprovalThresholdInr?: number | null;
}

export interface ReadinessCheckResponse {
  key: string;
  label: string;
  kind: 'auto' | 'manual';
  mandatory: boolean;
  done: boolean;
  detail: string | null;
  doneAt: string | null;
  doneByName: string | null;
  fix?: 'leader' | 'logistics' | 'roster' | 'checklist' | null;
}

export interface BatchOperationsUpdateInput {
  vehicleType?: string | null;
  vehicleRegistration?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  stayName?: string | null;
  stayContactName?: string | null;
  stayContactPhone?: string | null;
  reportingNote?: string | null;
  minSeats?: number | null;
}

export interface DepartureOperationsResponse {
  vehicleType: string | null;
  vehicleRegistration: string | null;
  driverName: string | null;
  driverPhone: string | null;
  stayName: string | null;
  stayContactName: string | null;
  stayContactPhone: string | null;
  reportingNote: string | null;
  minSeats: number | null;
  effectiveMinSeats: number | null;
  updatedByAdminId: string | null;
  updatedAt: string | null;
}

export interface DepartureTravelerRow {
  id: string;
  fullName: string;
  age: number | null;
  phone: string | null;
  checkedInAt: string | null;
  forestPermitTaken: boolean;
  emergencyContactName: string | null;
  emergencyContactPhone: string | null;
  emergencyContactRelationship?: string | null;
  waiverSigned?: boolean;
  vehicleId?: string | null;
  roomId?: string | null;
}

export interface DepartureBookingRow {
  id: string;
  publicReference: string;
  status: string;
  leadName: string;
  leadPhone: string;
  seatCount: number;
  balanceDueInr: number;
  pickupPoint: string | null;
  forestPermitTaken: boolean;
  checkedInAt: string | null;
  gearSummary: string;
  detailsMissing: number;
  passAccessToken: string | null;
  travelers: DepartureTravelerRow[];
}

export interface DeparturePickupGroup {
  pickupPoint: string;
  bookings: DepartureBookingRow[];
}

export interface DepartureSummaryResponse {
  batchId: string;
  tripId: string;
  tripTitle: string;
  batchCode: string;
  startDate: string;
  endDate: string;
  status: string;
  totalSeats: number;
  bookedSeats: number;
  blockedSeats?: number;
  bookingClosesAt?: string | null;
  bookingClosed?: boolean;
  activeSeats: number;
  checkedInCount: number;
  balanceDueInr: number;
  coordinatorAdminId: string | null;
  coordinatorName: string | null;
  readinessPercent: number;
  blocked: boolean;
  openChecks: string[];
}

export interface DepartureDetailResponse extends DepartureSummaryResponse {
  requiresPermit: boolean;
  checks: ReadinessCheckResponse[];
  operations: DepartureOperationsResponse;
  coordinatorPhone: string | null;
  pickupGroups: DeparturePickupGroup[];
  finance: AdminBatchPnlRow | null;
  vehicles?: BatchVehicle[];
  rooms?: BatchRoom[];
  assignments?: TravelerAssignment[];
  openIncidentCount?: number;
}

export type AttentionSeverity = 'critical' | 'high' | 'medium' | 'info';

export interface AttentionItem {
  key: string;
  severity: AttentionSeverity;
  title: string;
  count: number;
  tab: string;
  batchId: string | null;
  id?: string;
  why?: string;
  action?: string;
  figures?: string[];
  calculatedAt?: string | null;
}

export type AdminSearchResultKind = 'booking' | 'lead' | 'trip' | 'batch' | 'staff';

export interface AdminSearchResultItem {
  kind: AdminSearchResultKind;
  id: string;
  title: string;
  subtitle: string;
  tab: string;
  batchId: string | null;
  reference: string | null;
}

export interface AdminSearchResponse {
  results: AdminSearchResultItem[];
}

export interface CustomerActiveBatchBooking {
  id: string;
  publicReference: string;
  seatCount: number;
  status: string;
}

export interface CustomerLookupResponse {
  found: boolean;
  name: string | null;
  email: string | null;
  lastPickupPoint: string | null;
  tripsCount: number;
  bookingsCount: number;
  lastTripTitle: string | null;
  activeOnBatch: CustomerActiveBatchBooking[];
  /** Only while the programme is on and this customer has points. */
  loyalty?: {
    points: number;
    inrPerPoint: number;
    minRedeemPoints: number;
    maxRedeemPercent: number;
  } | null;
}

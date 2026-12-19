export type IncidentSeverity = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
export type IncidentCategory =
  | 'INJURY'
  | 'ILLNESS'
  | 'WEATHER'
  | 'VEHICLE'
  | 'LOST_PROPERTY'
  | 'CONDUCT'
  | 'OTHER';
export type IncidentStatus = 'OPEN' | 'RESOLVED';

export interface BatchVehicle {
  id: string;
  batchId: string;
  vendorId: string | null;
  label: string;
  registration: string | null;
  driverName: string | null;
  driverPhone: string | null;
  capacity: number | null;
  sortOrder: number;
  assignedCount: number;
}

export interface BatchVehicleInput {
  vendorId?: string | null;
  label: string;
  registration?: string | null;
  driverName?: string | null;
  driverPhone?: string | null;
  capacity?: number | null;
  sortOrder?: number;
}

export interface BatchRoom {
  id: string;
  batchId: string;
  label: string;
  capacity: number;
  notes: string | null;
  assignedCount: number;
}

export interface BatchRoomInput {
  label: string;
  capacity: number;
  notes?: string | null;
}

export interface TravelerAssignment {
  travelerId: string;
  vehicleId: string | null;
  roomId: string | null;
}

export interface TravelerAssignmentUpdate {
  travelerId: string;
  vehicleId?: string | null;
  roomId?: string | null;
}

export interface BulkAssignmentsResponse {
  assignments: TravelerAssignment[];
}

export interface IncidentReport {
  id: string;
  batchId: string;
  bookingId: string | null;
  severity: IncidentSeverity;
  category: IncidentCategory;
  occurredAt: string;
  summary: string;
  details: string;
  actionTaken: string | null;
  status: IncidentStatus;
  reportedBy: string | null;
  reportedByName: string | null;
  resolvedBy: string | null;
  resolvedByName: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface IncidentCreateInput {
  bookingId?: string | null;
  severity: IncidentSeverity;
  category: IncidentCategory;
  occurredAt: string;
  summary: string;
  details: string;
  actionTaken?: string | null;
}

import { adminRequest } from './adminCmsApi';
import type { DepartureBookingRow } from '../types/departures';
import type {
  BatchRoom,
  BatchRoomInput,
  BatchVehicle,
  BatchVehicleInput,
  BulkAssignmentsResponse,
  IncidentCreateInput,
  IncidentReport,
  TravelerAssignmentUpdate,
} from '../types/fieldOps';

async function adminJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Field operations request failed',
): Promise<T> {
  const response = await adminRequest(path, token, init, fallbackError);
  return (await response.json()) as T;
}

export function createBatchVehicle(
  token: string,
  batchId: string,
  payload: BatchVehicleInput,
): Promise<BatchVehicle> {
  return adminJson<BatchVehicle>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/vehicles`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to add vehicle',
  );
}

export function updateBatchVehicle(
  token: string,
  batchId: string,
  vehicleId: string,
  payload: Partial<BatchVehicleInput>,
): Promise<BatchVehicle> {
  return adminJson<BatchVehicle>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/vehicles/${encodeURIComponent(vehicleId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update vehicle',
  );
}

export async function deleteBatchVehicle(
  token: string,
  batchId: string,
  vehicleId: string,
): Promise<void> {
  await adminRequest(
    `/api/admin/departures/${encodeURIComponent(batchId)}/vehicles/${encodeURIComponent(vehicleId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete vehicle',
  );
}

export function createBatchRoom(
  token: string,
  batchId: string,
  payload: BatchRoomInput,
): Promise<BatchRoom> {
  return adminJson<BatchRoom>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/rooms`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to add room',
  );
}

export function updateBatchRoom(
  token: string,
  batchId: string,
  roomId: string,
  payload: Partial<BatchRoomInput>,
): Promise<BatchRoom> {
  return adminJson<BatchRoom>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/rooms/${encodeURIComponent(roomId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update room',
  );
}

export async function deleteBatchRoom(
  token: string,
  batchId: string,
  roomId: string,
): Promise<void> {
  await adminRequest(
    `/api/admin/departures/${encodeURIComponent(batchId)}/rooms/${encodeURIComponent(roomId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete room',
  );
}

export function saveBulkAssignments(
  token: string,
  batchId: string,
  assignments: TravelerAssignmentUpdate[],
): Promise<BulkAssignmentsResponse> {
  return adminJson<BulkAssignmentsResponse>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/assignments`,
    token,
    { method: 'PUT', body: JSON.stringify({ assignments }) },
    'Unable to save assignments',
  );
}

export function fetchIncidents(
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<IncidentReport[]> {
  return adminJson<IncidentReport[]>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/incidents`,
    token,
    { signal },
    'Unable to load incidents',
  );
}

export function createIncident(
  token: string,
  batchId: string,
  payload: IncidentCreateInput,
): Promise<IncidentReport> {
  return adminJson<IncidentReport>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/incidents`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to report incident',
  );
}

export function resolveIncident(
  token: string,
  batchId: string,
  incidentId: string,
  actionTaken?: string | null,
): Promise<IncidentReport> {
  return adminJson<IncidentReport>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/incidents/${encodeURIComponent(incidentId)}/resolve`,
    token,
    { method: 'POST', body: JSON.stringify({ actionTaken: actionTaken ?? null }) },
    'Unable to resolve incident',
  );
}

export function scanCheckInCode(
  token: string,
  batchId: string,
  code: string,
): Promise<DepartureBookingRow> {
  return adminJson<DepartureBookingRow>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/checkin-scan`,
    token,
    { method: 'POST', body: JSON.stringify({ code }) },
    'No active booking found for this code on this departure.',
  );
}

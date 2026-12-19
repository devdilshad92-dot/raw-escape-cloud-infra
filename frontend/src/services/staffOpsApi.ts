import { adminRequest } from './adminCmsApi';
import type {
  AvailabilityBoardResponse,
  CoordinatorWarning,
  NotificationPreferencesResponse,
  ReimbursementPayInput,
  ReimbursementPayResponse,
  ReimbursementsListResponse,
  ReimbursementStaffOption,
  ReimbursementStateFilter,
  StaffTimeOff,
  StaffTimeOffCreateInput,
  StaffTimeOffManagerCreateInput,
} from '../types/staffOps';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Request failed.',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

/** --- Part A: Availability --- */

export function fetchMyTimeOff(
  token: string,
  fromDate: string,
  signal?: AbortSignal,
): Promise<StaffTimeOff[]> {
  return readJson<StaffTimeOff[]>(
    `/api/admin/availability/mine?${new URLSearchParams({ from: fromDate }).toString()}`,
    token,
    { signal },
    'Unable to load your time off.',
  );
}

export function createMyTimeOff(
  token: string,
  payload: StaffTimeOffCreateInput,
): Promise<StaffTimeOff> {
  return readJson<StaffTimeOff>(
    '/api/admin/availability/mine',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save time off.',
  );
}

export function updateMyTimeOff(
  token: string,
  entryId: string,
  payload: Partial<StaffTimeOffCreateInput>,
): Promise<StaffTimeOff> {
  return readJson<StaffTimeOff>(
    `/api/admin/availability/mine/${encodeURIComponent(entryId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update time off.',
  );
}

export function deleteMyTimeOff(token: string, entryId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/availability/mine/${encodeURIComponent(entryId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete time off.',
  );
}

export function fetchAvailabilityBoard(
  token: string,
  fromDate: string,
  toDate: string,
  signal?: AbortSignal,
): Promise<AvailabilityBoardResponse> {
  const qs = new URLSearchParams({ from: fromDate, to: toDate });
  return readJson<AvailabilityBoardResponse>(
    `/api/admin/availability?${qs.toString()}`,
    token,
    { signal },
    'Unable to load team availability.',
  );
}

export function createStaffTimeOff(
  token: string,
  payload: StaffTimeOffManagerCreateInput,
): Promise<StaffTimeOff> {
  return readJson<StaffTimeOff>(
    '/api/admin/availability',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to add time off.',
  );
}

export function deleteStaffTimeOff(token: string, entryId: string): Promise<void> {
  return readJson<void>(
    `/api/admin/availability/${encodeURIComponent(entryId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete time off.',
  );
}

export function checkCoordinatorWarnings(
  token: string,
  batchId: string,
  coordinatorId: string,
  signal?: AbortSignal,
): Promise<CoordinatorWarning[]> {
  const qs = new URLSearchParams({ coordinatorId });
  return readJson<CoordinatorWarning[]>(
    `/api/admin/batches/${encodeURIComponent(batchId)}/coordinator/check?${qs.toString()}`,
    token,
    { signal },
    'Unable to check coordinator availability.',
  );
}

/** --- Part B: Reimbursements --- */

export function fetchReimbursementStaff(
  token: string,
  signal?: AbortSignal,
): Promise<ReimbursementStaffOption[]> {
  return readJson<ReimbursementStaffOption[]>(
    '/api/admin/reimbursements/staff',
    token,
    { signal },
    'Unable to load staff list.',
  );
}

export function fetchReimbursements(
  token: string,
  state: ReimbursementStateFilter = 'open',
  signal?: AbortSignal,
): Promise<ReimbursementsListResponse> {
  const qs = new URLSearchParams({ state });
  return readJson<ReimbursementsListResponse>(
    `/api/admin/reimbursements?${qs.toString()}`,
    token,
    { signal },
    'Unable to load reimbursements.',
  );
}

export function payReimbursements(
  token: string,
  payload: ReimbursementPayInput,
): Promise<ReimbursementPayResponse> {
  return readJson<ReimbursementPayResponse>(
    '/api/admin/reimbursements/pay',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to mark reimbursements as paid.',
  );
}

/** --- Part C: Notification preferences --- */

export function fetchNotificationPreferences(
  token: string,
  signal?: AbortSignal,
): Promise<NotificationPreferencesResponse> {
  return readJson<NotificationPreferencesResponse>(
    '/api/admin/notifications/preferences',
    token,
    { signal },
    'Unable to load notification preferences.',
  );
}

export function updateNotificationPreferences(
  token: string,
  mutedKinds: string[],
): Promise<NotificationPreferencesResponse> {
  return readJson<NotificationPreferencesResponse>(
    '/api/admin/notifications/preferences',
    token,
    { method: 'PUT', body: JSON.stringify({ mutedKinds }) },
    'Unable to save notification preferences.',
  );
}

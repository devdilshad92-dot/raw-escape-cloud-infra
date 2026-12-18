import { adminRequest } from './adminCmsApi';
import type {
  AdminSearchResponse,
  AttentionItem,
  BatchOperationsUpdateInput,
  CustomerLookupResponse,
  DepartureDetailResponse,
  DepartureSummaryResponse,
  DepartureView,
  OperationsConfig,
} from '../types/departures';

async function adminJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<T> {
  const response = await adminRequest(path, token, init, fallbackError);
  return (await response.json()) as T;
}

export function fetchDepartures(
  token: string,
  view: DepartureView = 'upcoming',
  signal?: AbortSignal,
): Promise<DepartureSummaryResponse[]> {
  return adminJson<DepartureSummaryResponse[]>(
    `/api/admin/departures?view=${encodeURIComponent(view)}`,
    token,
    { signal },
    'Unable to load departures',
  );
}

export function fetchDepartureDetail(
  token: string,
  batchId: string,
  signal?: AbortSignal,
): Promise<DepartureDetailResponse> {
  return adminJson<DepartureDetailResponse>(
    `/api/admin/departures/${encodeURIComponent(batchId)}`,
    token,
    { signal },
    'Unable to load departure details',
  );
}

export function saveDepartureOperations(
  token: string,
  batchId: string,
  payload: BatchOperationsUpdateInput,
): Promise<DepartureDetailResponse> {
  return adminJson<DepartureDetailResponse>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/operations`,
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to save departure logistics',
  );
}

export function setDepartureChecklistItem(
  token: string,
  batchId: string,
  itemKey: string,
  done: boolean,
): Promise<DepartureDetailResponse> {
  return adminJson<DepartureDetailResponse>(
    `/api/admin/departures/${encodeURIComponent(batchId)}/checklist/${encodeURIComponent(itemKey)}`,
    token,
    { method: 'PUT', body: JSON.stringify({ done }) },
    'Unable to update checklist item',
  );
}

export function fetchOperationsSettings(
  token: string,
  signal?: AbortSignal,
): Promise<OperationsConfig> {
  return adminJson<OperationsConfig>(
    '/api/admin/operations-settings',
    token,
    { signal },
    'Unable to load operations settings',
  );
}

export function updateOperationsSettings(
  token: string,
  payload: OperationsConfig,
): Promise<OperationsConfig> {
  return adminJson<OperationsConfig>(
    '/api/admin/operations-settings',
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to save operations settings',
  );
}

export function fetchAttentionItems(
  token: string,
  signal?: AbortSignal,
): Promise<AttentionItem[]> {
  return adminJson<AttentionItem[]>(
    '/api/admin/attention',
    token,
    { signal },
    'Unable to load attention items',
  );
}

export function searchAdmin(
  token: string,
  query: string,
  signal?: AbortSignal,
): Promise<AdminSearchResponse> {
  return adminJson<AdminSearchResponse>(
    '/api/admin/search',
    token,
    { method: 'POST', body: JSON.stringify({ query }), signal },
    'Search failed',
  );
}

export function lookupCustomerByPhone(
  token: string,
  phone: string,
  batchId?: string | null,
  signal?: AbortSignal,
): Promise<CustomerLookupResponse> {
  return adminJson<CustomerLookupResponse>(
    '/api/admin/customers/lookup',
    token,
    {
      method: 'POST',
      body: JSON.stringify({ phone, batchId: batchId ?? null }),
      signal,
    },
    'Customer lookup failed',
  );
}

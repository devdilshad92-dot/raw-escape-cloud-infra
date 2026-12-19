import { adminRequest } from './adminCmsApi';
import type {
  LocationDetail,
  LocationDuplicate,
  LocationDuplicateParams,
  LocationFacetsParams,
  LocationFacetsResponse,
  LocationListParams,
  LocationListResponse,
  LocationUsageResponse,
  LocationWriteRequest,
} from '../types/locations';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Location request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

export function fetchLocations(
  token: string,
  params: LocationListParams = {},
  signal?: AbortSignal,
): Promise<LocationListResponse> {
  const qs = new URLSearchParams();
  if (params.search && params.search.trim()) qs.set('search', params.search.trim());
  if (params.country) qs.set('country', params.country);
  if (params.state) qs.set('state', params.state);
  if (params.district) qs.set('district', params.district);
  if (params.type && params.type.length > 0) {
    for (const t of params.type) {
      qs.append('type', t);
    }
  }
  if (params.status) qs.set('status', params.status);
  if (params.archived) qs.set('archived', params.archived);
  if (params.relatedTo) qs.set('relatedTo', params.relatedTo);
  if (params.ids && params.ids.length > 0) {
    for (const id of params.ids) {
      qs.append('ids', id);
    }
  }
  if (params.page !== undefined) qs.set('page', String(params.page));
  if (params.pageSize !== undefined) qs.set('pageSize', String(params.pageSize));
  const query = qs.toString();
  return readJson<LocationListResponse>(
    `/api/admin/locations${query ? `?${query}` : ''}`,
    token,
    { signal },
    'Unable to load places.',
  );
}

export function fetchLocationFacets(
  token: string,
  params: LocationFacetsParams = {},
  signal?: AbortSignal,
): Promise<LocationFacetsResponse> {
  const qs = new URLSearchParams();
  if (params.country) qs.set('country', params.country);
  if (params.state) qs.set('state', params.state);
  const query = qs.toString();
  return readJson<LocationFacetsResponse>(
    `/api/admin/locations/facets${query ? `?${query}` : ''}`,
    token,
    { signal },
    'Unable to load area filters.',
  );
}

export function fetchLocationDuplicates(
  token: string,
  params: LocationDuplicateParams,
  signal?: AbortSignal,
): Promise<LocationDuplicate[]> {
  const qs = new URLSearchParams();
  if (params.name && params.name.trim()) qs.set('name', params.name.trim());
  if (params.state && params.state.trim()) qs.set('state', params.state.trim());
  if (params.districts && params.districts.length > 0) {
    for (const d of params.districts) {
      if (d.trim()) qs.append('district', d.trim());
    }
  }
  if (params.latitude !== null && params.latitude !== undefined) {
    qs.set('latitude', String(params.latitude));
  }
  if (params.longitude !== null && params.longitude !== undefined) {
    qs.set('longitude', String(params.longitude));
  }
  if (params.excludeId) qs.set('excludeId', params.excludeId);
  const query = qs.toString();
  return readJson<LocationDuplicate[]>(
    `/api/admin/locations/duplicates${query ? `?${query}` : ''}`,
    token,
    { signal },
    'Unable to check for duplicate places.',
  );
}

export function fetchLocation(
  token: string,
  id: string,
  signal?: AbortSignal,
): Promise<LocationDetail> {
  return readJson<LocationDetail>(
    `/api/admin/locations/${encodeURIComponent(id)}`,
    token,
    { signal },
    'Unable to load place details.',
  );
}

export function fetchLocationUsage(
  token: string,
  id: string,
  signal?: AbortSignal,
): Promise<LocationUsageResponse> {
  return readJson<LocationUsageResponse>(
    `/api/admin/locations/${encodeURIComponent(id)}/usage`,
    token,
    { signal },
    'Unable to load linked treks.',
  );
}

export function createLocation(
  token: string,
  payload: LocationWriteRequest,
): Promise<LocationDetail> {
  return readJson<LocationDetail>(
    '/api/admin/locations',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save place.',
  );
}

export function updateLocation(
  token: string,
  id: string,
  payload: LocationWriteRequest,
): Promise<LocationDetail> {
  return readJson<LocationDetail>(
    `/api/admin/locations/${encodeURIComponent(id)}`,
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to update place.',
  );
}

export function verifyLocation(token: string, id: string): Promise<LocationDetail> {
  return readJson<LocationDetail>(
    `/api/admin/locations/${encodeURIComponent(id)}/verify`,
    token,
    { method: 'POST' },
    'Unable to verify place.',
  );
}

export function archiveLocation(token: string, id: string): Promise<LocationDetail> {
  return readJson<LocationDetail>(
    `/api/admin/locations/${encodeURIComponent(id)}/archive`,
    token,
    { method: 'POST' },
    'Unable to archive place.',
  );
}

export function restoreLocation(token: string, id: string): Promise<LocationDetail> {
  return readJson<LocationDetail>(
    `/api/admin/locations/${encodeURIComponent(id)}/restore`,
    token,
    { method: 'POST' },
    'Unable to restore place.',
  );
}

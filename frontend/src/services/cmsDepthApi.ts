import { adminRequest } from './adminCmsApi';
import { ApiError, apiFetch, toApiError } from './apiError';
import type {
  AdminChangeRequestItem,
  AdminChangeRequestUpdateInput,
  AdminContentPage,
  AdminContentPageCreateInput,
  AdminContentPageUpdateInput,
  BrochurePreset,
  BrochurePresetCreateInput,
  BrochurePresetUpdateInput,
  ChangeRequestCreateInput,
  ChangeRequestItem,
  ChangeRequestKind,
  ChangeRequestStatus,
  ContentVersionDetail,
  ContentVersionResource,
  ContentVersionRestoreResult,
  ContentVersionSummary,
  MediaAsset,
  MediaAssetUpdateInput,
  MediaUsageResponse,
  PageKind,
  PageStatus,
  PortalSessionRequest,
  PortalSessionResponse,
  PortalTripSummary,
  PublicContentPageDetail,
  PublicContentPageSummary,
  PublicRedirectResolve,
  RedirectCreateInput,
  RedirectItem,
  RedirectUpdateInput,
} from '../types/cmsDepth';

async function readAdminJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Admin request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  if (res.status === 204) return undefined as T;
  return (await res.json()) as T;
}

async function readPublicJson<T>(
  path: string,
  init: RequestInit = {},
  fallbackError = 'Request failed',
  useServerMessage = true,
): Promise<T> {
  const res = await apiFetch(path, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {}),
    },
  });
  if (!res.ok) {
    throw await toApiError(res, fallbackError, { useServerMessage });
  }
  return (await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Content Version History
// ---------------------------------------------------------------------------

export function fetchContentVersions(
  token: string,
  params: { resourceType?: ContentVersionResource; resourceId?: string; limit?: number } = {},
  signal?: AbortSignal,
): Promise<ContentVersionSummary[]> {
  const qs = new URLSearchParams();
  if (params.resourceType) qs.set('resourceType', params.resourceType);
  if (params.resourceId) qs.set('resourceId', params.resourceId);
  if (params.limit) qs.set('limit', String(params.limit));
  const q = qs.toString();
  return readAdminJson<ContentVersionSummary[]>(
    `/api/admin/versions${q ? `?${q}` : ''}`,
    token,
    { signal },
    'Unable to load version history.',
  );
}

export function fetchContentVersionDetail(
  token: string,
  versionId: string,
  signal?: AbortSignal,
): Promise<ContentVersionDetail> {
  return readAdminJson<ContentVersionDetail>(
    `/api/admin/versions/${encodeURIComponent(versionId)}`,
    token,
    { signal },
    'Unable to load version snapshot.',
  );
}

export function restoreContentVersion(
  token: string,
  versionId: string,
): Promise<ContentVersionRestoreResult> {
  return readAdminJson<ContentVersionRestoreResult>(
    `/api/admin/versions/${encodeURIComponent(versionId)}/restore`,
    token,
    { method: 'POST' },
    'Unable to restore version.',
  );
}

// ---------------------------------------------------------------------------
// Content Pages (Admin + Public)
// ---------------------------------------------------------------------------

export function fetchAdminPages(
  token: string,
  params: { kind?: PageKind; status?: PageStatus } = {},
  signal?: AbortSignal,
): Promise<AdminContentPage[]> {
  const qs = new URLSearchParams();
  if (params.kind) qs.set('kind', params.kind);
  if (params.status) qs.set('status', params.status);
  const q = qs.toString();
  return readAdminJson<AdminContentPage[]>(
    `/api/admin/pages${q ? `?${q}` : ''}`,
    token,
    { signal },
    'Unable to load pages.',
  );
}

export function createAdminPage(
  token: string,
  payload: AdminContentPageCreateInput,
): Promise<AdminContentPage> {
  return readAdminJson<AdminContentPage>(
    '/api/admin/pages',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create page.',
  );
}

export function updateAdminPage(
  token: string,
  pageId: string,
  payload: AdminContentPageUpdateInput,
): Promise<AdminContentPage> {
  return readAdminJson<AdminContentPage>(
    `/api/admin/pages/${encodeURIComponent(pageId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update page.',
  );
}

export function deleteAdminPage(token: string, pageId: string): Promise<void> {
  return readAdminJson<void>(
    `/api/admin/pages/${encodeURIComponent(pageId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete page.',
  );
}

export function fetchPublicArticles(signal?: AbortSignal): Promise<PublicContentPageSummary[]> {
  return readPublicJson<PublicContentPageSummary[]>(
    '/api/public/articles',
    { signal },
    'Unable to load journal articles.',
    false,
  );
}

export function fetchPublicPage(
  kind: PageKind,
  slug: string,
  signal?: AbortSignal,
): Promise<PublicContentPageDetail> {
  return readPublicJson<PublicContentPageDetail>(
    `/api/public/pages/${encodeURIComponent(kind)}/${encodeURIComponent(slug)}`,
    { signal },
    'Page not found.',
    false,
  );
}

// ---------------------------------------------------------------------------
// Redirects (Admin + Public)
// ---------------------------------------------------------------------------

export function fetchAdminRedirects(
  token: string,
  signal?: AbortSignal,
): Promise<RedirectItem[]> {
  return readAdminJson<RedirectItem[]>(
    '/api/admin/redirects',
    token,
    { signal },
    'Unable to load redirects.',
  );
}

export function createAdminRedirect(
  token: string,
  payload: RedirectCreateInput,
): Promise<RedirectItem> {
  return readAdminJson<RedirectItem>(
    '/api/admin/redirects',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to create redirect.',
  );
}

export function updateAdminRedirect(
  token: string,
  redirectId: string,
  payload: RedirectUpdateInput,
): Promise<RedirectItem> {
  return readAdminJson<RedirectItem>(
    `/api/admin/redirects/${encodeURIComponent(redirectId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update redirect.',
  );
}

export function deleteAdminRedirect(token: string, redirectId: string): Promise<void> {
  return readAdminJson<void>(
    `/api/admin/redirects/${encodeURIComponent(redirectId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete redirect.',
  );
}

export async function resolvePublicRedirect(
  path: string,
  signal?: AbortSignal,
): Promise<PublicRedirectResolve | null> {
  try {
    const qs = new URLSearchParams({ path });
    return await readPublicJson<PublicRedirectResolve>(
      `/api/public/redirects/resolve?${qs.toString()}`,
      { signal },
      'No redirect found.',
      false,
    );
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) return null;
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    return null;
  }
}

// ---------------------------------------------------------------------------
// Media Library
// ---------------------------------------------------------------------------

export function fetchAdminMedia(
  token: string,
  params: { tag?: string; search?: string; contentType?: string; limit?: number; offset?: number } = {},
  signal?: AbortSignal,
): Promise<MediaAsset[]> {
  const qs = new URLSearchParams();
  if (params.tag) qs.set('tag', params.tag);
  if (params.search) qs.set('search', params.search);
  if (params.contentType) qs.set('contentType', params.contentType);
  if (params.limit !== undefined) qs.set('limit', String(params.limit));
  if (params.offset !== undefined) qs.set('offset', String(params.offset));
  const q = qs.toString();
  return readAdminJson<MediaAsset[]>(
    `/api/admin/media${q ? `?${q}` : ''}`,
    token,
    { signal },
    'Unable to load media library.',
  );
}

export function updateAdminMedia(
  token: string,
  assetId: string,
  payload: MediaAssetUpdateInput,
): Promise<MediaAsset> {
  return readAdminJson<MediaAsset>(
    `/api/admin/media/${encodeURIComponent(assetId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update media details.',
  );
}

export function fetchAdminMediaUsage(
  token: string,
  assetId: string,
  signal?: AbortSignal,
): Promise<MediaUsageResponse> {
  return readAdminJson<MediaUsageResponse>(
    `/api/admin/media/${encodeURIComponent(assetId)}/usage`,
    token,
    { signal },
    'Unable to load media usage.',
  );
}

export function deleteAdminMedia(token: string, assetId: string): Promise<void> {
  return readAdminJson<void>(
    `/api/admin/media/${encodeURIComponent(assetId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete media asset.',
  );
}

// ---------------------------------------------------------------------------
// Brochure Presets
// ---------------------------------------------------------------------------

export function fetchBrochurePresets(
  token: string,
  signal?: AbortSignal,
): Promise<BrochurePreset[]> {
  return readAdminJson<BrochurePreset[]>(
    '/api/admin/brochure-presets',
    token,
    { signal },
    'Unable to load brochure presets.',
  );
}

export function createBrochurePreset(
  token: string,
  payload: BrochurePresetCreateInput,
): Promise<BrochurePreset> {
  return readAdminJson<BrochurePreset>(
    '/api/admin/brochure-presets',
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save brochure preset.',
  );
}

export function updateBrochurePreset(
  token: string,
  presetId: string,
  payload: BrochurePresetUpdateInput,
): Promise<BrochurePreset> {
  return readAdminJson<BrochurePreset>(
    `/api/admin/brochure-presets/${encodeURIComponent(presetId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update brochure preset.',
  );
}

export function deleteBrochurePreset(token: string, presetId: string): Promise<void> {
  return readAdminJson<void>(
    `/api/admin/brochure-presets/${encodeURIComponent(presetId)}`,
    token,
    { method: 'DELETE' },
    'Unable to delete brochure preset.',
  );
}

// ---------------------------------------------------------------------------
// Customer Portal & Change Requests
// ---------------------------------------------------------------------------

export function openPortalSession(
  payload: PortalSessionRequest,
): Promise<PortalSessionResponse> {
  return readPublicJson<PortalSessionResponse>(
    '/api/public/portal/sessions',
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to verify your booking details.',
    true,
  );
}

export function fetchPortalTrips(
  portalToken: string,
  signal?: AbortSignal,
): Promise<PortalTripSummary[]> {
  return readPublicJson<PortalTripSummary[]>(
    '/api/public/portal/trips',
    { headers: { Authorization: `Bearer ${portalToken}` }, signal },
    'Unable to load your trips.',
    true,
  );
}

export function createPortalChangeRequest(
  portalToken: string,
  publicReference: string,
  payload: ChangeRequestCreateInput,
): Promise<ChangeRequestItem> {
  return readPublicJson<ChangeRequestItem>(
    `/api/public/portal/bookings/${encodeURIComponent(publicReference)}/change-requests`,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${portalToken}` },
      body: JSON.stringify(payload),
    },
    'Unable to submit your change request.',
    true,
  );
}

export function fetchPortalChangeRequests(
  portalToken: string,
  publicReference: string,
  signal?: AbortSignal,
): Promise<ChangeRequestItem[]> {
  return readPublicJson<ChangeRequestItem[]>(
    `/api/public/portal/bookings/${encodeURIComponent(publicReference)}/change-requests`,
    { headers: { Authorization: `Bearer ${portalToken}` }, signal },
    'Unable to load change requests.',
    true,
  );
}

export function fetchAdminChangeRequests(
  token: string,
  params: { status?: ChangeRequestStatus; kind?: ChangeRequestKind; bookingId?: string } = {},
  signal?: AbortSignal,
): Promise<AdminChangeRequestItem[]> {
  const qs = new URLSearchParams();
  if (params.status) qs.set('status', params.status);
  if (params.kind) qs.set('kind', params.kind);
  if (params.bookingId) qs.set('bookingId', params.bookingId);
  const q = qs.toString();
  return readAdminJson<AdminChangeRequestItem[]>(
    `/api/admin/change-requests${q ? `?${q}` : ''}`,
    token,
    { signal },
    'Unable to load change requests.',
  );
}

export function updateAdminChangeRequest(
  token: string,
  requestId: string,
  payload: AdminChangeRequestUpdateInput,
): Promise<AdminChangeRequestItem> {
  return readAdminJson<AdminChangeRequestItem>(
    `/api/admin/change-requests/${encodeURIComponent(requestId)}`,
    token,
    { method: 'PATCH', body: JSON.stringify(payload) },
    'Unable to update change request.',
  );
}

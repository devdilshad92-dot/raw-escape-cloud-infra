import type {
  AdminBrochureRequest,
  BrochureCheckResponse,
  BrochureDraft,
  BrochureLink,
  CreatedBrochureLink,
  BrochureTemplateKey,
} from '../types/brochure';
import type { BrochureDownloadSource } from '../types/brochureAnalytics';
import { filenameFromContentDisposition } from '../utils/download';
import { adminRequest } from './adminCmsApi';
import { ApiError, apiFetch, readErrorEnvelope } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

export interface BrochureFile {
  blob: Blob;
  filename: string;
}

/**
 * Download the live brochure for a published trip. Customers see friendly copy, with a
 * specific message when the per-visitor render limit is reached.
 */
export async function fetchPublicBrochure(
  slug: string,
  template?: BrochureTemplateKey | null,
  source?: BrochureDownloadSource,
): Promise<BrochureFile> {
  // Without a template the trip's saved brochure theme is used.
  const params = new URLSearchParams();
  if (template) params.set('template', template);
  if (source) params.set('source', source);
  const qs = params.toString();
  const query = qs ? `?${qs}` : '';
  const response = await apiFetch(
    `${API_BASE_URL}/api/public/trips/${encodeURIComponent(slug)}/brochure.pdf${query}`,
    { headers: { Accept: 'application/pdf' } },
  );
  if (!response.ok) {
    const { code } = await readErrorEnvelope(response);
    const message =
      response.status === 429
        ? 'You have downloaded several brochures in a short time. Please try again in a minute.'
        : 'We could not prepare the brochure right now. Please try again shortly.';
    throw new ApiError(message, response.status, code);
  }
  return {
    blob: await response.blob(),
    filename: filenameFromContentDisposition(
      response.headers.get('Content-Disposition'),
      `${slug}-brochure.pdf`,
    ),
  };
}

/** Render the studio preview as standalone HTML for a sandboxed iframe. */
export async function fetchAdminBrochurePreview(
  token: string,
  tripId: string,
  options: AdminBrochureRequest,
  signal?: AbortSignal,
): Promise<string> {
  const response = await adminRequest(
    `/api/admin/trips/${encodeURIComponent(tripId)}/brochure/preview`,
    token,
    { method: 'POST', body: JSON.stringify(options), signal, headers: { Accept: 'text/html' } },
    'Unable to render the brochure preview',
  );
  return response.text();
}

/** Run preflight quality checks without fetching images or rendering a PDF. */
export async function checkAdminBrochure(
  token: string,
  tripId: string,
  options: AdminBrochureRequest,
  signal?: AbortSignal,
): Promise<BrochureCheckResponse> {
  const response = await adminRequest(
    `/api/admin/trips/${encodeURIComponent(tripId)}/brochure/check`,
    token,
    {
      method: 'POST',
      body: JSON.stringify(options),
      signal,
      headers: { Accept: 'application/json' },
    },
    'Unable to run brochure checks',
  );
  return (await response.json()) as BrochureCheckResponse;
}

/** Render the customized brochure PDF. */
export async function downloadAdminBrochure(
  token: string,
  tripId: string,
  options: AdminBrochureRequest,
  signal?: AbortSignal,
): Promise<BrochureFile> {
  const response = await adminRequest(
    `/api/admin/trips/${encodeURIComponent(tripId)}/brochure.pdf`,
    token,
    { method: 'POST', body: JSON.stringify(options), signal, headers: { Accept: 'application/pdf' } },
    'Unable to generate the brochure PDF',
  );
  return {
    blob: await response.blob(),
    filename: filenameFromContentDisposition(
      response.headers.get('Content-Disposition'),
      'brochure.pdf',
    ),
  };
}

/**
 * Personalised client quote by trip slug (client name, group size, price, validity).
 * An empty body renders the trip's standard brochure from its saved settings.
 */
export async function downloadCustomBrochure(
  token: string,
  slug: string,
  options: AdminBrochureRequest,
): Promise<BrochureFile> {
  const response = await adminRequest(
    `/api/admin/trips/${encodeURIComponent(slug)}/custom-brochure.pdf`,
    token,
    { method: 'POST', body: JSON.stringify(options), headers: { Accept: 'application/pdf' } },
    'Unable to generate the brochure PDF',
  );
  return {
    blob: await response.blob(),
    filename: filenameFromContentDisposition(
      response.headers.get('Content-Disposition'),
      `${slug}-brochure.pdf`,
    ),
  };
}

const draftsPath = (tripId: string, draftId?: string): string =>
  `/api/admin/trips/${encodeURIComponent(tripId)}/brochure-drafts${
    draftId ? `/${encodeURIComponent(draftId)}` : ''
  }`;

export async function fetchBrochureDrafts(token: string, tripId: string): Promise<BrochureDraft[]> {
  const response = await adminRequest(draftsPath(tripId), token, {}, 'Unable to load drafts.');
  return (await response.json()) as BrochureDraft[];
}

export async function createBrochureDraft(
  token: string,
  tripId: string,
  payload: { name: string; config: AdminBrochureRequest },
): Promise<BrochureDraft> {
  const response = await adminRequest(
    draftsPath(tripId),
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save the draft.',
  );
  return (await response.json()) as BrochureDraft;
}

/** `version` is the one this screen opened; the server refuses to overwrite a newer save. */
export async function updateBrochureDraft(
  token: string,
  tripId: string,
  draftId: string,
  payload: { name: string; config: AdminBrochureRequest; version: number },
): Promise<BrochureDraft> {
  const response = await adminRequest(
    draftsPath(tripId, draftId),
    token,
    { method: 'PUT', body: JSON.stringify(payload) },
    'Unable to save the draft.',
  );
  return (await response.json()) as BrochureDraft;
}

export async function deleteBrochureDraft(
  token: string,
  tripId: string,
  draftId: string,
): Promise<void> {
  await adminRequest(
    draftsPath(tripId, draftId),
    token,
    { method: 'DELETE' },
    'Unable to delete the draft.',
  );
}

const linksPath = (tripId: string, linkId?: string): string =>
  `/api/admin/trips/${encodeURIComponent(tripId)}/brochure-links${
    linkId ? `/${encodeURIComponent(linkId)}` : ''
  }`;

export async function fetchBrochureLinks(token: string, tripId: string): Promise<BrochureLink[]> {
  const response = await adminRequest(linksPath(tripId), token, {}, 'Unable to load links.');
  return (await response.json()) as BrochureLink[];
}

export async function createBrochureLink(
  token: string,
  tripId: string,
  payload: { config: AdminBrochureRequest; validDays: number; leadId?: string },
): Promise<CreatedBrochureLink> {
  const response = await adminRequest(
    linksPath(tripId),
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to make the link.',
  );
  return (await response.json()) as CreatedBrochureLink;
}

export async function revokeBrochureLink(
  token: string,
  tripId: string,
  linkId: string,
): Promise<void> {
  await adminRequest(linksPath(tripId, linkId), token, { method: 'DELETE' }, 'Unable to stop the link.');
}

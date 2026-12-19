import type {
  TemplateSectionKey,
  TrekTemplateDetail,
  TrekTemplateSummary,
  TrekTemplateWrite,
} from '../types/trekTemplates';
import { adminRequest } from './adminCmsApi';

const BASE = '/api/admin/trek-templates';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit,
  fallbackError: string,
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  return (await res.json()) as T;
}

export function fetchTrekTemplates(
  token: string,
  archived: 'active' | 'archived',
  signal?: AbortSignal,
): Promise<TrekTemplateSummary[]> {
  return readJson(`${BASE}?archived=${archived}`, token, { signal }, 'Unable to load templates.');
}

export function fetchTrekTemplate(token: string, id: string): Promise<TrekTemplateDetail> {
  return readJson(`${BASE}/${encodeURIComponent(id)}`, token, {}, 'Unable to load this template.');
}

export function saveTrekTemplate(
  token: string,
  id: string | null,
  payload: TrekTemplateWrite,
): Promise<TrekTemplateDetail> {
  return readJson(
    id ? `${BASE}/${encodeURIComponent(id)}` : BASE,
    token,
    { method: id ? 'PUT' : 'POST', body: JSON.stringify(payload) },
    'Unable to save this template.',
  );
}

export function createTemplateFromTrip(
  token: string,
  tripId: string,
  payload: { name: string; description: string | null; sections: TemplateSectionKey[] },
): Promise<TrekTemplateDetail> {
  return readJson(
    `${BASE}/from-trip/${encodeURIComponent(tripId)}`,
    token,
    { method: 'POST', body: JSON.stringify(payload) },
    'Unable to save this template.',
  );
}

export function setTemplateArchived(
  token: string,
  id: string,
  archived: boolean,
): Promise<TrekTemplateDetail> {
  return readJson(
    `${BASE}/${encodeURIComponent(id)}/${archived ? 'archive' : 'restore'}`,
    token,
    { method: 'POST' },
    archived ? 'Unable to archive this template.' : 'Unable to restore this template.',
  );
}

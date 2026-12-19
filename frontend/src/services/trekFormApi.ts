import { adminRequest } from './adminCmsApi';
import type {
  FormOptionGroup,
  FormOptionItem,
  FormOptionReplaceItem,
  FormOptionsAllResponse,
} from '../types/trekForm';

async function readJson<T>(
  path: string,
  token: string,
  init: RequestInit = {},
  fallbackError = 'Request failed',
): Promise<T> {
  const res = await adminRequest(path, token, init, fallbackError);
  return (await res.json()) as T;
}

export function fetchFormOptions(
  token: string,
  signal?: AbortSignal,
): Promise<FormOptionsAllResponse> {
  return readJson<FormOptionsAllResponse>(
    '/api/admin/form-options',
    token,
    { signal },
    'Unable to load form choices.',
  );
}

export function addFormOption(
  token: string,
  group: FormOptionGroup,
  label: string,
): Promise<FormOptionItem> {
  return readJson<FormOptionItem>(
    `/api/admin/form-options/${encodeURIComponent(group)}`,
    token,
    { method: 'POST', body: JSON.stringify({ label }) },
    'Unable to add choice.',
  );
}

export function replaceFormOptions(
  token: string,
  group: FormOptionGroup,
  items: FormOptionReplaceItem[],
): Promise<FormOptionItem[]> {
  return readJson<FormOptionItem[]>(
    `/api/admin/form-options/${encodeURIComponent(group)}`,
    token,
    { method: 'PUT', body: JSON.stringify({ items }) },
    'Unable to save choices.',
  );
}

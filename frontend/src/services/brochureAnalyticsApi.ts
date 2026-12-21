import type {
  BrochureAnalyticsParams,
  BrochureAnalyticsResponse,
} from '../types/brochureAnalytics';
import { adminRequest } from './adminCmsApi';

/** Fetch privacy-preserving aggregate download stats for public brochure PDFs. */
export async function fetchBrochureAnalytics(
  token: string,
  params: BrochureAnalyticsParams = {},
  signal?: AbortSignal,
): Promise<BrochureAnalyticsResponse> {
  const query = new URLSearchParams();
  if (params.dateFrom) query.set('date_from', params.dateFrom);
  if (params.dateTo) query.set('date_to', params.dateTo);
  if (params.tripId) query.set('trip_id', params.tripId);
  if (params.edition) query.set('edition', params.edition);
  const qs = query.toString();
  const res = await adminRequest(
    `/api/admin/brochure-analytics${qs ? `?${qs}` : ''}`,
    token,
    { signal },
    'Unable to load brochure analytics.',
  );
  return (await res.json()) as BrochureAnalyticsResponse;
}

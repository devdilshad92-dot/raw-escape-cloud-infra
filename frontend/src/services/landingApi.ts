import type { RefundRules } from '../types/bookingChanges';
import type {
  LeadSubmitInput,
  CategoryDetail,
  Faq,
  LandingPageData,
  PublicServiceStatus,
  ReviewSubmitInput,
  ReviewSubmitResult,
  SiteSettings,
  TripBatchCardData,
  TripDetail,
  TripSummary,
  TripQuestionPublic,
  TripQuestionSubmitInput,
  TripQuestionSubmitResult,
  TripWeather,
} from '../types/landing';
import { ApiError, apiFetch, toApiError } from './apiError';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

async function fetchJson<T>(path: string, errorMessage: string, signal?: AbortSignal): Promise<T> {
  const response = await apiFetch(`${API_BASE_URL}${path}`, {
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    // Customers see friendly copy; status and code remain available for page logic.
    throw await toApiError(response, errorMessage, { useServerMessage: false });
  }

  return (await response.json()) as T;
}

/**
 * Fetch CMS-managed landing page configuration and upcoming batches.
 */
export function fetchLandingPageData(signal?: AbortSignal): Promise<LandingPageData> {
  return fetchJson<LandingPageData>(
    '/api/public/landing',
    'Unable to load landing content',
    signal,
  );
}

/**
 * Fetch global CMS-managed site settings.
 */
export function fetchPublicSettings(signal?: AbortSignal): Promise<SiteSettings> {
  return fetchJson<SiteSettings>('/api/public/settings', 'Unable to load site settings', signal);
}

/** Refund rules for a booking made today, or null when none are published. */
export function fetchRefundRules(slug: string, signal?: AbortSignal): Promise<RefundRules | null> {
  return fetchJson<RefundRules | null>(
    `/api/public/trips/${encodeURIComponent(slug)}/refund-rules`,
    'Unable to load the refund rules',
    signal,
  );
}

/**
 * Fetch active FAQs in admin-defined order.
 */
export function fetchPublicFaqs(signal?: AbortSignal): Promise<Faq[]> {
  return fetchJson<Faq[]>('/api/public/faqs', 'Unable to load FAQs', signal);
}

/**
 * Submit a traveller story for moderation. It stays hidden until an admin approves it.
 */
export async function submitReviewStory(input: ReviewSubmitInput): Promise<ReviewSubmitResult> {
  const response = await apiFetch(`${API_BASE_URL}/api/public/reviews/submit`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (response.status === 429) {
    throw new ApiError(
      'You have shared several stories recently. Please try again a little later.',
      429,
      'rate_limited',
    );
  }
  if (!response.ok) {
    throw await toApiError(response, 'We could not send your story. Please try again');
  }
  return (await response.json()) as ReviewSubmitResult;
}

/**
 * Fetch active trip categories ordered for display.
 */
export function fetchPublicCategories(signal?: AbortSignal): Promise<CategoryDetail[]> {
  return fetchJson<CategoryDetail[]>(
    '/api/public/categories',
    'Unable to load categories',
    signal,
  );
}

export interface TripQueryParams {
  category?: string;
  difficulty?: string;
  search?: string;
  minPrice?: number;
  maxPrice?: number;
}

/**
 * Fetch published trips with optional server-side discovery filters.
 */
export function fetchPublicTrips(
  params: TripQueryParams = {},
  signal?: AbortSignal,
): Promise<TripSummary[]> {
  const query = new URLSearchParams();
  if (params.category && params.category !== 'all') query.set('category', params.category);
  if (params.difficulty && params.difficulty !== 'all') query.set('difficulty', params.difficulty);
  if (params.search?.trim()) query.set('search', params.search.trim());
  if (params.minPrice !== undefined) query.set('min_price', String(params.minPrice));
  if (params.maxPrice !== undefined) query.set('max_price', String(params.maxPrice));

  const qs = query.toString();
  return fetchJson<TripSummary[]>(
    `/api/public/trips${qs ? `?${qs}` : ''}`,
    'Unable to load destinations',
    signal,
  );
}

/**
 * Fetch full trip detail, itinerary, inclusions/exclusions, pickup points, and open batches.
 */
export function fetchPublicTripDetail(slug: string, signal?: AbortSignal): Promise<TripDetail> {
  return fetchJson<TripDetail>(
    `/api/public/trips/${encodeURIComponent(slug)}`,
    'Unable to load trek details',
    signal,
  );
}

/** Wait on the server until seats or prices differ from `since`, or for about 10 seconds. */
export function waitForAvailability(
  slug: string,
  since: string,
  signal?: AbortSignal,
): Promise<{ version: string }> {
  return fetchJson<{ version: string }>(
    `/api/public/trips/${encodeURIComponent(slug)}/availability?since=${encodeURIComponent(since)}`,
    'Unable to check seats',
    signal,
  );
}

/**
 * Fetch the cached base-camp forecast; `available` is false whenever it cannot be shown.
 */
export function fetchTripWeather(slug: string, signal?: AbortSignal): Promise<TripWeather> {
  return fetchJson<TripWeather>(
    `/api/public/trips/${encodeURIComponent(slug)}/weather`,
    'Unable to load the weather',
    signal,
  );
}

/**
 * Fetch upcoming published batches with real-time seat counts.
 */
export function fetchPublicBatches(
  params: { trip?: string; category?: string } = {},
  signal?: AbortSignal,
): Promise<TripBatchCardData[]> {
  const query = new URLSearchParams();
  if (params.trip) query.set('trip', params.trip);
  if (params.category && params.category !== 'all') query.set('category', params.category);
  const qs = query.toString();
  return fetchJson<TripBatchCardData[]>(
    `/api/public/batches${qs ? `?${qs}` : ''}`,
    'Unable to load batches',
    signal,
  );
}

/**
 * Check public service availability without exposing private infrastructure telemetry.
 */
export async function fetchPublicServiceStatus(
  signal?: AbortSignal,
): Promise<PublicServiceStatus> {
  try {
    const response = await fetch(`${API_BASE_URL}/health`, {
      headers: { Accept: 'application/json' },
      signal,
    });

    const checkedAt = new Date().toISOString();
    if (!response.ok) {
      return {
        state: 'degraded',
        summary: `Service responded with status ${response.status}.`,
        lastCheckedAt: checkedAt,
      };
    }

    return {
      state: 'operational',
      summary: 'Booking API and public storefront are reachable.',
      lastCheckedAt: checkedAt,
    };
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw err;
    }

    return {
      state: 'unavailable',
      summary: 'Service availability could not be verified.',
      lastCheckedAt: new Date().toISOString(),
    };
  }
}

/**
 * Fetch approved community Q&A entries for a published trip.
 */
export function fetchPublicTripQuestions(
  slug: string,
  signal?: AbortSignal,
): Promise<TripQuestionPublic[]> {
  return fetchJson<TripQuestionPublic[]>(
    `/api/public/trips/${encodeURIComponent(slug)}/questions`,
    'Unable to load trip questions',
    signal,
  );
}

/**
 * Submit a question to the expedition team. It stays hidden until reviewed and answered.
 */
export async function submitTripQuestion(
  slug: string,
  input: TripQuestionSubmitInput,
): Promise<TripQuestionSubmitResult> {
  const response = await apiFetch(
    `${API_BASE_URL}/api/public/trips/${encodeURIComponent(slug)}/questions`,
    {
      method: 'POST',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify(input),
    },
  );
  if (response.status === 429) {
    throw new ApiError(
      'You have asked several questions recently. Please try again a little later.',
      429,
      'rate_limited',
    );
  }
  if (!response.ok) {
    throw await toApiError(response, 'We could not send your question. Please try again');
  }
  return (await response.json()) as TripQuestionSubmitResult;
}

/**
 * Send an enquiry (popup, /enquire funnel or season "notify me"). The API answers 202 for new
 * and repeat enquiries alike.
 */
export async function submitLead(input: LeadSubmitInput): Promise<void> {
  const response = await apiFetch(`${API_BASE_URL}/api/public/leads`, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (response.status === 429) {
    throw new ApiError(
      'You have sent a few enquiries already. Our team will be in touch shortly.',
      429,
      'rate_limited',
    );
  }
  if (response.status === 422) {
    throw new ApiError(
      'Please check your name and WhatsApp number and try again.',
      422,
      'validation_error',
    );
  }
  if (!response.ok) {
    throw await toApiError(response, 'We could not send your details. Please try again', {
      useServerMessage: false,
    });
  }
}

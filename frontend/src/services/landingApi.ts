import type { LandingPageData, PublicServiceStatus } from '../types/landing';

const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

/**
 * Fetch CMS-managed landing page configuration and upcoming batches.
 */
export async function fetchLandingPageData(signal?: AbortSignal): Promise<LandingPageData> {
  const response = await fetch(`${API_BASE_URL}/api/public/landing`, {
    headers: { Accept: 'application/json' },
    signal,
  });

  if (!response.ok) {
    throw new Error(`Unable to load landing content (HTTP ${response.status}).`);
  }

  return (await response.json()) as LandingPageData;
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


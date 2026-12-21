import { useCallback, useEffect, useState } from 'react';
import { fetchLandingPageData, fetchPublicServiceStatus } from '../services/landingApi';
import type { LandingPageData, PublicServiceStatus } from '../types/landing';

interface UseLandingDataResult {
  data: LandingPageData | null;
  isLoading: boolean;
  error: string | null;
  serviceStatus: PublicServiceStatus;
  reload: () => void;
  refreshStatus: () => void;
}

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

/**
 * Loads CMS-backed landing page data and public service status with abort safety.
 */
export function useLandingData(): UseLandingDataResult {
  const [data, setData] = useState<LandingPageData | null>(null);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [reloadKey, setReloadKey] = useState<number>(0);
  const [statusKey, setStatusKey] = useState<number>(0);

  useEffect(() => {
    const controller = new AbortController();
    setIsLoading(true);
    setError(null);

    let refreshing = true;
    fetchLandingPageData(controller.signal)
      .then((payload) => {
        if (controller.signal.aborted) return;
        setData(payload);
        setIsLoading(false);
        refreshing = false;
      })
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        const message =
          err instanceof Error ? err.message : 'Unable to load landing content right now.';
        setError(message);
        setIsLoading(false);
      });

    // Keep availability and CMS pauses in sync without replacing the page with a loader.
    // Never poll a hidden tab or overlap an outstanding request.
    async function refresh() {
      if (refreshing || document.hidden) return;
      refreshing = true;
      try {
        const next = await fetchLandingPageData(controller.signal);
        if (!controller.signal.aborted) setData(next);
      } catch {
        // Preserve the last successful snapshot and its original freshness timestamp.
      } finally {
        refreshing = false;
      }
    }
    const timer = window.setInterval(refresh, 60_000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      controller.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, [reloadKey]);

  useEffect(() => {
    const controller = new AbortController();
    setServiceStatus((prev) => ({
      ...prev,
      state: 'checking',
      summary: 'Checking service availability...',
    }));

    fetchPublicServiceStatus(controller.signal)
      .then((status) => setServiceStatus(status))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setServiceStatus({
          state: 'unavailable',
          summary: 'Service availability could not be verified.',
          lastCheckedAt: new Date().toISOString(),
        });
      });

    return () => controller.abort();
  }, [statusKey]);

  const reload = useCallback(() => setReloadKey((n) => n + 1), []);
  const refreshStatus = useCallback(() => setStatusKey((n) => n + 1), []);

  return { data, isLoading, error, serviceStatus, reload, refreshStatus };
}


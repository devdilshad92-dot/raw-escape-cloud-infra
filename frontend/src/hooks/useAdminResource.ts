import { useCallback, useEffect, useState } from 'react';

type GetToken = () => Promise<string | null>;

export const SESSION_EXPIRED = 'Administrator session expired. Please sign in again.';

export function errorText(err: unknown, fallback: string): string {
  return err instanceof Error ? err.message : fallback;
}

/**
 * Loads one admin resource and reloads it on demand. `load` must be stable: a module-level
 * function, or one wrapped in `useCallback`.
 */
export function useAdminResource<T>(
  getToken: GetToken,
  load: (token: string, signal?: AbortSignal) => Promise<T>,
  enabled = true,
) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(enabled);

  const reload = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (signal?.aborted) return;
        if (!token) throw new Error(SESSION_EXPIRED);
        const next = await load(token, signal);
        if (!signal?.aborted) setData(next);
      } catch (err) {
        if (!signal?.aborted) setError(errorText(err, 'Unable to load this section.'));
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, load],
  );

  useEffect(() => {
    if (!enabled) return;
    const controller = new AbortController();
    void reload(controller.signal);
    return () => controller.abort();
  }, [enabled, reload]);

  return { data, setData, error, isLoading, reload };
}

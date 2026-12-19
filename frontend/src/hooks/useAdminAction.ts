import { useCallback, useRef, useState } from 'react';
import { newIdempotencyKey } from '../services/financeOpsApi';
import { errorText, SESSION_EXPIRED } from './useAdminResource';

/** Runs one staff action at a time and keeps its error on screen. */
export function useAdminAction(getToken: () => Promise<string | null>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const running = useRef(false);
  const lastKey = useRef<{ request: string; key: string } | null>(null);

  const run = useCallback(
    async (work: (token: string) => Promise<void>): Promise<boolean> => {
      if (running.current) return false;
      running.current = true;
      setBusy(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error(SESSION_EXPIRED);
        await work(token);
        return true;
      } catch (err) {
        setError(errorText(err, 'That did not work. Please try again.'));
        return false;
      } finally {
        running.current = false;
        setBusy(false);
      }
    },
    [getToken],
  );

  /** The same request keeps its key, so a retry after a lost answer cannot act twice. */
  const keyFor = useCallback((request: unknown): string => {
    const text = JSON.stringify(request);
    if (lastKey.current?.request !== text) {
      lastKey.current = { request: text, key: newIdempotencyKey() };
    }
    return lastKey.current.key;
  }, []);
  const clearKey = useCallback(() => {
    lastKey.current = null;
  }, []);

  return { busy, error, run, keyFor, clearKey };
}

import { useEffect, useRef, useState } from 'react';
import { fetchLocations } from '../services/locationsApi';
import type { LocationSummary } from '../types/locations';

/**
 * Details of the saved places a trek links to, in one request. Places that cannot be shown to
 * this admin are simply absent.
 */
export function useLinkedPlaces(
  ids: (string | null)[],
  getToken: () => Promise<string | null>,
): Map<string, LocationSummary> {
  const [places, setPlaces] = useState<Map<string, LocationSummary>>(() => new Map());
  const tokenRef = useRef(getToken);
  useEffect(() => {
    tokenRef.current = getToken;
  });
  const wanted = [...new Set(ids.filter((id): id is string => Boolean(id)))]
    .filter((id) => !places.has(id))
    .sort()
    .join(',');

  useEffect(() => {
    if (!wanted) return undefined;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await tokenRef.current();
        if (!token) return;
        const list = wanted.split(',');
        const found = await fetchLocations(
          token,
          { ids: list, archived: 'all', pageSize: list.length },
          controller.signal,
        );
        if (controller.signal.aborted || found.items.length === 0) return;
        setPlaces((prev) => new Map([...prev, ...found.items.map((p) => [p.id, p] as const)]));
      } catch {
        // Only hints and extra facts depend on this, so the form carries on without them.
      }
    })();
    return () => controller.abort();
  }, [wanted]);

  return places;
}

import { useCallback, useState } from 'react';

const STORAGE_KEY = 'raw-escape:recently-viewed-trips';
const MAX_ITEMS = 6;

export function readRecent(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter((x): x is string => typeof x === 'string').slice(0, MAX_ITEMS)
      : [];
  } catch {
    return [];
  }
}

function writeRecent(slugs: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slugs.slice(0, MAX_ITEMS)));
  } catch {
    // Ignore storage restrictions.
  }
}

/**
 * Records a public trip slug as recently viewed on this device.
 */
export function recordRecentlyViewedTrip(slug: string): void {
  if (!slug) return;
  const current = readRecent().filter((item) => item !== slug);
  writeRecent([slug, ...current]);
}

/**
 * Device-local list of recently viewed public trip slugs.
 */
export function useRecentlyViewedTrips() {
  const [recentSlugs, setRecentSlugs] = useState<string[]>(readRecent);

  const clearRecent = useCallback(() => {
    writeRecent([]);
    setRecentSlugs([]);
  }, []);

  return { recentSlugs, clearRecent };
}


import { useCallback, useEffect, useState } from 'react';

const STORAGE_KEY = 'raw-escape:saved-trips';
const SYNC_EVENT = 'raw-escape:saved-trips-updated';

function readSaved(): string[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is string => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

function writeSaved(slugs: string[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(slugs));
    window.dispatchEvent(new CustomEvent(SYNC_EVENT));
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}

/**
 * Device-local shortlist of saved trip slugs (no sign-in required).
 * Synchronizes across components in the same tab and across browser tabs.
 */
export function useSavedTrips() {
  const [savedSlugs, setSavedSlugs] = useState<string[]>(readSaved);

  useEffect(() => {
    const sync = () => setSavedSlugs(readSaved());
    const onStorage = (event: StorageEvent) => {
      if (event.key === STORAGE_KEY) sync();
    };
    window.addEventListener('storage', onStorage);
    window.addEventListener(SYNC_EVENT, sync);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener(SYNC_EVENT, sync);
    };
  }, []);

  const toggleSaved = useCallback((slug: string) => {
    const current = readSaved();
    const next = current.includes(slug)
      ? current.filter((item) => item !== slug)
      : [...current, slug];
    writeSaved(next);
    setSavedSlugs(next);
  }, []);

  const isSaved = useCallback((slug: string) => savedSlugs.includes(slug), [savedSlugs]);

  const clearSaved = useCallback(() => {
    writeSaved([]);
    setSavedSlugs([]);
  }, []);

  return { savedSlugs, isSaved, toggleSaved, clearSaved };
}

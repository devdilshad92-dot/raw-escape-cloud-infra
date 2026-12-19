import { useCallback, useEffect, useSyncExternalStore } from 'react';

const MAX_FAVOURITES = 20;
const MAX_RECENTS = 8;
const MEMORY_KEY = '__memory__';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export interface LocationShortcuts {
  favourites: string[];
  recents: string[];
}

const EMPTY_SHORTCUTS: LocationShortcuts = { favourites: [], recents: [] };

const storeCache = new Map<string, LocationShortcuts>();
const listenersByKey = new Map<string, Set<() => void>>();

function storageKeyFor(adminId: string): string {
  return `raw_escape_location_shortcuts_${adminId}`;
}

function storeBucket(adminId?: string): string {
  return adminId && adminId.trim() ? storageKeyFor(adminId.trim()) : MEMORY_KEY;
}

function sanitizeIds(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (!UUID_RE.test(trimmed)) continue;
    const norm = trimmed.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

function readFromStorage(key: string): LocationShortcuts {
  if (key === MEMORY_KEY || typeof window === 'undefined') {
    return storeCache.get(key) ?? EMPTY_SHORTCUTS;
  }
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return EMPTY_SHORTCUTS;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return EMPTY_SHORTCUTS;
    }
    const obj = parsed as Record<string, unknown>;
    return {
      favourites: sanitizeIds(obj.favourites, MAX_FAVOURITES),
      recents: sanitizeIds(obj.recents, MAX_RECENTS),
    };
  } catch {
    return EMPTY_SHORTCUTS;
  }
}

function writeToStorage(key: string, value: LocationShortcuts): void {
  if (key === MEMORY_KEY || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore blocked or full storage; in-memory state stays consistent.
  }
}

function getSnapshot(key: string): LocationShortcuts {
  const cached = storeCache.get(key);
  if (cached) return cached;
  const loaded = readFromStorage(key);
  storeCache.set(key, loaded);
  return loaded;
}

function emit(key: string): void {
  const listeners = listenersByKey.get(key);
  if (!listeners) return;
  for (const listener of listeners) listener();
}

function setSnapshot(key: string, next: LocationShortcuts): void {
  storeCache.set(key, next);
  writeToStorage(key, next);
  emit(key);
}

function subscribe(key: string, listener: () => void): () => void {
  let listeners = listenersByKey.get(key);
  if (!listeners) {
    listeners = new Set();
    listenersByKey.set(key, listeners);
  }
  listeners.add(listener);
  return () => {
    listeners?.delete(listener);
  };
}

/**
 * Per-admin favourites and recents for the location library.
 * Stores ONLY place UUIDs under `raw_escape_location_shortcuts_<adminId>`.
 * Without `adminId`, keeps state in memory only.
 */
export function useLocationShortcuts(adminId?: string) {
  const key = storeBucket(adminId);

  const subscribeKey = useCallback((listener: () => void) => subscribe(key, listener), [key]);
  const getKeySnapshot = useCallback(() => getSnapshot(key), [key]);

  const shortcuts = useSyncExternalStore(subscribeKey, getKeySnapshot, () => EMPTY_SHORTCUTS);

  // Sync updates coming from other browser tabs.
  useEffect(() => {
    if (key === MEMORY_KEY || typeof window === 'undefined') return undefined;
    const onStorage = (event: StorageEvent) => {
      if (event.key !== key) return;
      storeCache.set(key, readFromStorage(key));
      emit(key);
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [key]);

  const toggleFavourite = useCallback(
    (id: string) => {
      const trimmed = id.trim();
      if (!trimmed) return;
      const current = getSnapshot(key);
      const exists = current.favourites.includes(trimmed);
      const nextFavs = exists
        ? current.favourites.filter((item) => item !== trimmed)
        : [trimmed, ...current.favourites].slice(0, MAX_FAVOURITES);
      setSnapshot(key, { ...current, favourites: nextFavs });
    },
    [key],
  );

  const addRecent = useCallback(
    (id: string) => {
      const trimmed = id.trim();
      if (!trimmed) return;
      const current = getSnapshot(key);
      if (current.recents[0] === trimmed) return;
      const nextRecents = [trimmed, ...current.recents.filter((item) => item !== trimmed)].slice(
        0,
        MAX_RECENTS,
      );
      setSnapshot(key, { ...current, recents: nextRecents });
    },
    [key],
  );

  return {
    favourites: shortcuts.favourites,
    recents: shortcuts.recents,
    toggleFavourite,
    addRecent,
  };
}

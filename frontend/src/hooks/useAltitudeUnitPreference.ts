import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { AltitudeUnit } from '../utils/elevationProfile';

const MEMORY_KEY = '__memory__';
const storeCache = new Map<string, AltitudeUnit>();
const listenersByKey = new Map<string, Set<() => void>>();

function storeBucket(adminId?: string): string {
  return adminId && adminId.trim()
    ? `raw_escape_altitude_unit_${adminId.trim()}`
    : MEMORY_KEY;
}

function readFromStorage(key: string): AltitudeUnit {
  if (key === MEMORY_KEY || typeof window === 'undefined') {
    return storeCache.get(key) ?? 'ft';
  }
  try {
    const raw = window.localStorage.getItem(key);
    return raw === 'm' ? 'm' : 'ft';
  } catch {
    return 'ft';
  }
}

function writeToStorage(key: string, unit: AltitudeUnit): void {
  if (key === MEMORY_KEY || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, unit);
  } catch {
    // Ignore blocked or full storage.
  }
}

function getSnapshot(key: string): AltitudeUnit {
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
 * Per-admin altitude display unit preference (`ft` or `m`) stored in localStorage.
 * Preference only — never alters saved day altitude text or values.
 */
export function useAltitudeUnitPreference(adminId?: string): [AltitudeUnit, (next: AltitudeUnit) => void] {
  const key = storeBucket(adminId);
  const subscribeKey = useCallback((listener: () => void) => subscribe(key, listener), [key]);
  const getKeySnapshot = useCallback(() => getSnapshot(key), [key]);
  const unit = useSyncExternalStore<AltitudeUnit>(subscribeKey, getKeySnapshot, () => 'ft');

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

  const setUnit = useCallback(
    (next: AltitudeUnit) => {
      storeCache.set(key, next);
      writeToStorage(key, next);
      emit(key);
    },
    [key],
  );

  return [unit, setUnit];
}

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import type { FormOptionGroup } from '../types/trekForm';

const MAX_FAVOURITES = 12;
const MAX_RECENTS = 8;
const MEMORY_KEY = '__memory__';

export interface OptionShortcutsState {
  favourites: Partial<Record<FormOptionGroup, string[]>>;
  recents: Partial<Record<FormOptionGroup, string[]>>;
}

const EMPTY_SHORTCUTS: OptionShortcutsState = { favourites: {}, recents: {} };

const storeCache = new Map<string, OptionShortcutsState>();
const listenersByKey = new Map<string, Set<() => void>>();

function storeBucket(adminId?: string): string {
  return adminId && adminId.trim()
    ? `raw_escape_option_shortcuts_${adminId.trim()}`
    : MEMORY_KEY;
}

function sanitizeLabels(raw: unknown, max: number): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().replace(/\s+/g, ' ');
    if (!trimmed) continue;
    const norm = trimmed.toLowerCase();
    if (seen.has(norm)) continue;
    seen.add(norm);
    out.push(trimmed);
    if (out.length >= max) break;
  }
  return out;
}

function sanitizeMap(raw: unknown, max: number): Partial<Record<FormOptionGroup, string[]>> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Partial<Record<FormOptionGroup, string[]>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    out[k as FormOptionGroup] = sanitizeLabels(v, max);
  }
  return out;
}

function readFromStorage(key: string): OptionShortcutsState {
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
      favourites: sanitizeMap(obj.favourites, MAX_FAVOURITES),
      recents: sanitizeMap(obj.recents, MAX_RECENTS),
    };
  } catch {
    return EMPTY_SHORTCUTS;
  }
}

function writeToStorage(key: string, value: OptionShortcutsState): void {
  if (key === MEMORY_KEY || typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore blocked or full storage.
  }
}

function getSnapshot(key: string): OptionShortcutsState {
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

function setSnapshot(key: string, next: OptionShortcutsState): void {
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
 * Per-admin favourites and recents for trek-form option lists.
 * Stores ONLY option labels (no IDs or customer data).
 */
export function useFormOptionShortcuts(group: FormOptionGroup, adminId?: string) {
  const key = storeBucket(adminId);
  const subscribeKey = useCallback((listener: () => void) => subscribe(key, listener), [key]);
  const getKeySnapshot = useCallback(() => getSnapshot(key), [key]);

  const state = useSyncExternalStore(subscribeKey, getKeySnapshot, () => EMPTY_SHORTCUTS);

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

  const favourites = state.favourites[group] ?? [];
  const recents = state.recents[group] ?? [];

  const toggleFavourite = useCallback(
    (label: string) => {
      const cleaned = label.trim().replace(/\s+/g, ' ');
      if (!cleaned) return;
      const norm = cleaned.toLowerCase();
      const current = getSnapshot(key);
      const list = current.favourites[group] ?? [];
      const exists = list.some((item) => item.toLowerCase() === norm);
      const nextList = exists
        ? list.filter((item) => item.toLowerCase() !== norm)
        : [cleaned, ...list].slice(0, MAX_FAVOURITES);
      setSnapshot(key, {
        ...current,
        favourites: { ...current.favourites, [group]: nextList },
      });
    },
    [key, group],
  );

  const addRecent = useCallback(
    (label: string) => {
      const cleaned = label.trim().replace(/\s+/g, ' ');
      if (!cleaned) return;
      const norm = cleaned.toLowerCase();
      const current = getSnapshot(key);
      const list = current.recents[group] ?? [];
      if (list[0]?.toLowerCase() === norm) return;
      const nextList = [cleaned, ...list.filter((item) => item.toLowerCase() !== norm)].slice(
        0,
        MAX_RECENTS,
      );
      setSnapshot(key, {
        ...current,
        recents: { ...current.recents, [group]: nextList },
      });
    },
    [key, group],
  );

  return { favourites, recents, toggleFavourite, addRecent };
}

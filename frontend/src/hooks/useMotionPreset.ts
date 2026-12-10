import { createContext, useContext, useEffect, useSyncExternalStore } from 'react';
import type { AnimationPreset } from '../types/landing';

/**
 * Site-wide motion level from the CMS (`siteSettings.animationPreset`).
 *
 * The preset is mirrored onto `<html data-motion="…">` so CSS utilities in `index.css`
 * (reveals, Ken Burns, shimmer) follow it, and components can read it through
 * `useMotionPreset()`. A reduced-motion preference always wins and resolves to `NONE`.
 */
const DEFAULT_PRESET: AnimationPreset = 'CINEMATIC';
const REDUCED_QUERY = '(prefers-reduced-motion: reduce)';

let cmsPreset: AnimationPreset = DEFAULT_PRESET;
const listeners = new Set<() => void>();

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function'
    ? window.matchMedia(REDUCED_QUERY).matches
    : false;
}

function effectivePreset(): AnimationPreset {
  return prefersReducedMotion() ? 'NONE' : cmsPreset;
}

function applyToDocument(): void {
  if (typeof document !== 'undefined') {
    document.documentElement.dataset.motion = effectivePreset().toLowerCase();
  }
}

/** Set the CMS preset (unknown or missing values fall back to the default). */
export function setMotionPreset(preset: AnimationPreset | null | undefined): void {
  const next: AnimationPreset =
    preset === 'NONE' || preset === 'SUBTLE' || preset === 'CINEMATIC' ? preset : DEFAULT_PRESET;
  if (next === cmsPreset) {
    applyToDocument();
    return;
  }
  cmsPreset = next;
  applyToDocument();
  listeners.forEach((listener) => listener());
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const media =
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia(REDUCED_QUERY)
      : null;
  const onMediaChange = () => {
    applyToDocument();
    listener();
  };
  media?.addEventListener?.('change', onMediaChange);
  return () => {
    listeners.delete(listener);
    media?.removeEventListener?.('change', onMediaChange);
  };
}

/**
 * Scoped preset for admin live previews: components inside follow the unsaved draft value
 * instead of the site-wide preset. Reduced motion still wins.
 */
export const MotionPresetOverrideContext = createContext<AnimationPreset | null>(null);

/** The effective motion level: the CMS preset, or `NONE` with reduced motion on. */
export function useMotionPreset(): AnimationPreset {
  const override = useContext(MotionPresetOverrideContext);
  const global = useSyncExternalStore(subscribe, effectivePreset, () => DEFAULT_PRESET);
  if (override === null) return global;
  return prefersReducedMotion() ? 'NONE' : override;
}

/** Apply the preset from loaded site settings (called by the shared public Navbar). */
export function useSyncMotionPreset(preset: AnimationPreset | null | undefined): void {
  useEffect(() => {
    if (preset !== undefined) setMotionPreset(preset);
  }, [preset]);
}

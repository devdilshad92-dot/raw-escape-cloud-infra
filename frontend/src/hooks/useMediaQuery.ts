import { useSyncExternalStore } from 'react';

/** Live `matchMedia` result; false during SSR or where matchMedia is unavailable. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (onChange) => {
      if (typeof window === 'undefined' || !window.matchMedia) return () => undefined;
      const list = window.matchMedia(query);
      list.addEventListener('change', onChange);
      return () => list.removeEventListener('change', onChange);
    },
    () => (typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false),
    () => false,
  );
}

/** Tailwind `md` breakpoint: side drawers at 768px and up, bottom sheets below. */
export const MD_UP = '(min-width: 768px)';

/** Tailwind `lg` breakpoint: the trek page shows its booking card beside the content. */
export const LG_UP = '(min-width: 1024px)';

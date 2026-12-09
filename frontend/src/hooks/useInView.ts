import { useEffect, useState, type RefObject } from 'react';

/**
 * True once the element has scrolled into view (and stays true). Without
 * IntersectionObserver (old browsers, tests) it reports in view straight away, so content
 * gated on it is never left hidden.
 */
export function useInView<T extends Element>(
  ref: RefObject<T | null>,
  { rootMargin = '0px 0px -10% 0px', threshold = 0.15, enabled = true } = {},
): boolean {
  const [inView, setInView] = useState(() => !enabled || typeof IntersectionObserver === 'undefined');

  useEffect(() => {
    if (inView) return undefined;
    const node = ref.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return undefined;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setInView(true);
          observer.disconnect();
        }
      },
      { rootMargin, threshold },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [inView, ref, rootMargin, threshold]);

  return inView;
}

import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

export interface TrekSectionLink {
  id: string;
  label: string;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
}

/**
 * Scrolls to the section named in the URL hash (on load, on click, and on Back/Forward) and
 * reports which section is being read.
 */
export function useTrekSectionNavigation(isReady: boolean, sections: TrekSectionLink[]): string | null {
  const { hash, key } = useLocation();
  const [activeId, setActiveId] = useState<string | null>(null);
  // A string, so a re-render with the same sections does not restart the observer.
  const ids = sections.map((section) => section.id).join(',');

  // `key` changes on every navigation, so choosing the same section twice scrolls again.
  useEffect(() => {
    if (!isReady || hash.length < 2) return;
    document.getElementById(hash.slice(1))?.scrollIntoView?.({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'start',
    });
  }, [isReady, hash, key]);

  useEffect(() => {
    if (!isReady || typeof IntersectionObserver === 'undefined') return undefined;
    const order = ids.split(',');
    const visible = new Set<string>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) visible.add(entry.target.id);
          else visible.delete(entry.target.id);
        }
        // Between two sections keep the last one, so the highlight never flickers off.
        const current = order.filter((id) => visible.has(id)).at(-1);
        if (current) setActiveId(current);
      },
      // A thin band just under the sticky bars: whatever crosses it is being read.
      { rootMargin: '-170px 0px -65% 0px' },
    );
    for (const id of order) {
      const element = document.getElementById(id);
      if (element) observer.observe(element);
    }
    return () => observer.disconnect();
  }, [isReady, ids]);

  return activeId;
}

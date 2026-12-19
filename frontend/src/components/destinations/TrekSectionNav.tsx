import { motion, useReducedMotion, useScroll } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import type { TrekSectionLink } from '../../hooks/useTrekSectionNavigation';

interface TrekSectionNavProps {
  sections: TrekSectionLink[];
  activeId: string | null;
}

/**
 * Sticky section links under the site header. Each one is a real link, so a section can be
 * shared and Back returns to the previous one.
 */
export function TrekSectionNav({ sections, activeId }: TrekSectionNavProps) {
  const { search } = useLocation();
  const prefersReducedMotion = useReducedMotion() ?? false;
  const { scrollYProgress } = useScroll();
  const stripRef = useRef<HTMLUListElement>(null);

  const sentinelRef = useRef<HTMLSpanElement>(null);
  const [isStuck, setIsStuck] = useState(false);

  // The marker sits where the bar rests; once it passes under the header, the bar is stuck.
  useEffect(() => {
    const sentinel = sentinelRef.current;
    if (!sentinel || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(
      ([entry]) => setIsStuck(!entry.isIntersecting && entry.boundingClientRect.top < 100),
      { rootMargin: '-93px 0px 0px 0px' },
    );
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);

  // Keep the active link in view by moving the strip only, never the page.
  useEffect(() => {
    const strip = stripRef.current;
    const link = strip?.querySelector<HTMLElement>('[aria-current="location"]');
    if (!strip || !link || typeof strip.scrollTo !== 'function') return;
    strip.scrollTo({
      left: link.offsetLeft - strip.clientWidth / 2 + link.offsetWidth / 2,
      behavior: prefersReducedMotion ? 'auto' : 'smooth',
    });
  }, [activeId, prefersReducedMotion]);

  if (sections.length < 2) return null;

  return (
    <>
    <span ref={sentinelRef} aria-hidden="true" className="block h-px" />
    <nav
      aria-label="Trek sections"
      data-testid="trek-section-nav"
      className="sticky top-[72px] z-30 border-b border-outline-variant bg-surface md:top-[92px]"
    >
      {/* The site header floats, so fill the gap around it or the page would show through. */}
      {isStuck && (
        <span
          aria-hidden="true"
          data-testid="section-nav-backdrop"
          className="pointer-events-none absolute inset-x-0 bottom-full h-[72px] bg-surface md:h-[92px]"
        />
      )}
      <ul
        ref={stripRef}
        className="scrollbar-none relative mx-auto flex max-w-6xl overflow-x-auto px-page-margin md:px-gutter-xl"
      >
        {sections.map((section) => {
          const isActive = section.id === activeId;
          return (
            <li key={section.id} className="shrink-0">
              <Link
                to={{ search, hash: `#${section.id}` }}
                aria-current={isActive ? 'location' : undefined}
                className={`inline-flex min-h-[48px] items-center border-b-2 px-3 font-label text-label-lg transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary ${
                  isActive
                    ? 'border-primary text-primary'
                    : 'border-transparent text-on-surface-variant hover:text-on-surface'
                }`}
              >
                {section.label}
              </Link>
            </li>
          );
        })}
      </ul>
      {!prefersReducedMotion && (
        <motion.span
          aria-hidden="true"
          style={{ scaleX: scrollYProgress }}
          className="absolute inset-x-0 -bottom-px h-0.5 origin-left bg-champagne"
        />
      )}
    </nav>
    </>
  );
}

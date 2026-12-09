import { useRef, type CSSProperties, type ElementType, type ReactNode } from 'react';
import { useInView } from '../../hooks/useInView';
import { useMotionPreset } from '../../hooks/useMotionPreset';

interface MotionRevealProps {
  children: ReactNode;
  /** Wrapper element; defaults to `div`. */
  as?: ElementType;
  /** Position in a staggered group; each step adds a short delay. */
  index?: number;
  className?: string;
}

const STAGGER_MS = { CINEMATIC: 90, SUBTLE: 50 } as const;
const MAX_STAGGER_STEPS = 6;

/**
 * Fades and lifts its content in when scrolled into view, using only `transform` and
 * `opacity` (styles in `index.css`, keyed on `<html data-motion>`). With the `NONE` preset
 * or reduced motion it renders the content as-is.
 */
export function MotionReveal({ children, as: Tag = 'div', index = 0, className = '' }: MotionRevealProps) {
  const ref = useRef<HTMLElement | null>(null);
  const preset = useMotionPreset();
  const enabled = preset !== 'NONE';
  const inView = useInView(ref, { enabled });

  if (!enabled) {
    return <Tag className={className || undefined}>{children}</Tag>;
  }
  const style = {
    '--reveal-delay': `${Math.min(index, MAX_STAGGER_STEPS) * STAGGER_MS[preset]}ms`,
  } as CSSProperties;
  return (
    <Tag
      ref={ref}
      data-revealed={inView}
      style={style}
      className={`motion-reveal ${className}`.trim()}
    >
      {children}
    </Tag>
  );
}

import { useEffect, useRef, useState } from 'react';
import { useInView } from './useInView';
import { useMotionPreset } from './useMotionPreset';

const DURATION_MS = { CINEMATIC: 1600, SUBTLE: 900 } as const;

/**
 * Counts from 0 to `target` once the element scrolls into view, easing out. With the
 * `NONE` preset or reduced motion it shows the final value immediately.
 */
export function useCountUp<T extends Element>(target: number) {
  const ref = useRef<T | null>(null);
  const preset = useMotionPreset();
  const inView = useInView(ref, { enabled: preset !== 'NONE' });
  const [value, setValue] = useState(preset === 'NONE' ? target : 0);

  useEffect(() => {
    if (preset === 'NONE' || !Number.isFinite(target)) {
      setValue(target);
      return undefined;
    }
    if (!inView) return undefined;
    const duration = DURATION_MS[preset];
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - (1 - progress) ** 3;
      setValue(Math.round(target * eased));
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [inView, preset, target]);

  return { ref, value };
}

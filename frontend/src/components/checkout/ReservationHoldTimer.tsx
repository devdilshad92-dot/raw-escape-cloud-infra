import { useEffect, useState } from 'react';
import { motion, useReducedMotion } from 'framer-motion';

interface ReservationHoldTimerProps {
  reservedUntil: string | null;
  status: string;
  onExpire?: () => void;
}

function computeRemainingSeconds(reservedUntil: string | null): number {
  if (!reservedUntil) {
    return 0;
  }
  const targetMs = new Date(reservedUntil).getTime();
  if (Number.isNaN(targetMs)) {
    return 0;
  }
  return Math.max(0, Math.floor((targetMs - Date.now()) / 1000));
}

function formatCountdown(totalSeconds: number): string {
  const mins = Math.floor(totalSeconds / 60);
  const secs = totalSeconds % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/**
 * Live countdown badge tracking temporary seat reservation hold expiry.
 */
export function ReservationHoldTimer({
  reservedUntil,
  status,
  onExpire,
}: ReservationHoldTimerProps) {
  const [secondsLeft, setSecondsLeft] = useState<number>(() =>
    computeRemainingSeconds(reservedUntil),
  );
  const [totalHoldSeconds, setTotalHoldSeconds] = useState<number>(() =>
    Math.max(1, computeRemainingSeconds(reservedUntil)),
  );
  const prefersReducedMotion = useReducedMotion() ?? false;

  useEffect(() => {
    const initial = computeRemainingSeconds(reservedUntil);
    setSecondsLeft(initial);
    if (initial > 0) {
      setTotalHoldSeconds(initial);
    }

    if (!reservedUntil || status === 'EXPIRED' || status === 'CONFIRMED' || status === 'CANCELLED') {
      return undefined;
    }

    if (initial <= 0) {
      onExpire?.();
      return undefined;
    }

    const intervalId = window.setInterval(() => {
      const next = computeRemainingSeconds(reservedUntil);
      setSecondsLeft(next);
      if (next <= 0) {
        window.clearInterval(intervalId);
        onExpire?.();
      }
    }, 1000);

    return () => window.clearInterval(intervalId);
  }, [reservedUntil, status, onExpire]);

  if (status === 'CONFIRMED') {
    return (
      <span className="px-gutter-sm py-gutter-xs rounded-full bg-success/15 text-success font-mono text-mono-sm">
        Confirmed
      </span>
    );
  }

  if (status === 'EXPIRED' || (reservedUntil && secondsLeft <= 0)) {
    return (
      <span className="px-gutter-sm py-gutter-xs rounded-full bg-error-container text-on-error-container font-mono text-mono-sm">
        Hold Expired
      </span>
    );
  }

  if (!reservedUntil) {
    return (
      <span className="px-gutter-sm py-gutter-xs rounded-full bg-surface-container text-on-surface-variant font-mono text-mono-sm">
        Step 1 of 2
      </span>
    );
  }

  const isUrgent = secondsLeft <= 120;
  const progressRatio = Math.min(1, Math.max(0, secondsLeft / Math.max(1, totalHoldSeconds)));
  const ringCircumference = 2 * Math.PI * 6;
  const ringOffset = ringCircumference * (1 - progressRatio);

  return (
    <motion.span
      aria-live="polite"
      animate={
        isUrgent && !prefersReducedMotion
          ? { scale: [1, 1.03, 1] }
          : undefined
      }
      transition={
        isUrgent && !prefersReducedMotion
          ? { duration: 1.6, repeat: Infinity, ease: 'easeInOut' }
          : undefined
      }
      className={
        isUrgent
          ? 'inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded-full bg-error-container text-on-error-container font-mono text-mono-sm tabular-nums'
          : 'inline-flex items-center gap-1.5 px-gutter-sm py-gutter-xs rounded-full bg-secondary-container text-on-secondary-container border border-champagne/30 font-mono text-mono-sm tabular-nums'
      }
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 16 16"
        className="h-3.5 w-3.5 -rotate-90 shrink-0"
      >
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke="currentColor"
          strokeOpacity="0.2"
          strokeWidth="2"
        />
        <circle
          cx="8"
          cy="8"
          r="6"
          fill="none"
          stroke={isUrgent ? '#C67D3B' : '#B8894A'}
          strokeWidth="2"
          strokeLinecap="round"
          strokeDasharray={ringCircumference}
          strokeDashoffset={ringOffset}
          style={{ transition: prefersReducedMotion ? undefined : 'stroke-dashoffset 0.8s linear' }}
        />
      </svg>
      {formatCountdown(secondsLeft)} Hold
    </motion.span>
  );
}


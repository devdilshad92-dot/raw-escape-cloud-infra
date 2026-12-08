import { useEffect, useState } from 'react';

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

  useEffect(() => {
    const initial = computeRemainingSeconds(reservedUntil);
    setSecondsLeft(initial);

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

  return (
    <span
      aria-live="polite"
      className={
        isUrgent
          ? 'px-gutter-sm py-gutter-xs rounded-full bg-error-container text-on-error-container font-mono text-mono-sm tabular-nums'
          : 'px-gutter-sm py-gutter-xs rounded-full bg-secondary-container text-on-secondary-container font-mono text-mono-sm tabular-nums'
      }
    >
      {formatCountdown(secondsLeft)} Hold
    </span>
  );
}


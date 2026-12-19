import type { BookingReservation } from '../types/booking';

export interface Countdown {
  days: number;
  hours: number;
  minutes: number;
}

/**
 * Time left until the start date begins (local midnight), or null once it has started.
 * The trek's start date is a calendar date, so the countdown runs to the start of that day.
 */
export function countdownTo(startDate: string, now: Date = new Date()): Countdown | null {
  const [year, month, day] = startDate.split('-').map(Number);
  const start = new Date(year, month - 1, day).getTime();
  const remaining = start - now.getTime();
  if (!Number.isFinite(remaining) || remaining <= 0) return null;
  const totalMinutes = Math.floor(remaining / 60_000);
  return {
    days: Math.floor(totalMinutes / 1440),
    hours: Math.floor((totalMinutes % 1440) / 60),
    minutes: totalMinutes % 60,
  };
}

export type ReadinessStepKey = 'payment' | 'contacts' | 'packing';

export interface ReadinessStep {
  key: ReadinessStepKey;
  /** 0–1 share of this step that is done. */
  progress: number;
  /** e.g. "2 of 3 travellers" or "12 of 20 items"; null for yes/no steps. */
  detail: string | null;
}

/** True when the traveller has a contact's name, phone and relationship. */
export function hasEmergencyContact(traveler: BookingReservation['travelers'][number]): boolean {
  return Boolean(
    traveler.emergencyContactName?.trim() &&
    traveler.emergencyContactPhone?.trim() &&
    traveler.emergencyContactRelationship?.trim(),
  );
}

/**
 * Readiness steps for a confirmed booking. Steps that cannot apply (no travellers listed,
 * no packing list) are left out so they never block 100%.
 */
export function readinessSteps(
  booking: BookingReservation,
  packing: { packed: number; total: number },
): ReadinessStep[] {
  const steps: ReadinessStep[] = [
    { key: 'payment', progress: (booking.balanceDueInr ?? 0) > 0 ? 0 : 1, detail: null },
  ];
  const travelers = booking.travelers ?? [];
  if (travelers.length > 0) {
    const done = travelers.filter(hasEmergencyContact).length;
    steps.push({
      key: 'contacts',
      progress: done / travelers.length,
      detail: `${done} of ${travelers.length} ${travelers.length === 1 ? 'traveller' : 'travellers'}`,
    });
  }
  if (packing.total > 0) {
    steps.push({
      key: 'packing',
      progress: Math.min(1, packing.packed / packing.total),
      detail: `${packing.packed} of ${packing.total} items`,
    });
  }
  return steps;
}

/** Overall readiness as a whole percentage: the average of the steps. */
export function readinessPercent(steps: ReadinessStep[]): number {
  if (steps.length === 0) return 0;
  return Math.round((steps.reduce((sum, step) => sum + step.progress, 0) / steps.length) * 100);
}

const PHONE_PATTERN = /^[0-9+\-() ]+$/;

/** Mirrors the API's phone check: allowed characters, 7–32 long, at least 7 digits. */
export function isValidPhone(value: string): boolean {
  const text = value.trim();
  return PHONE_PATTERN.test(text) && (text.match(/\d/g) ?? []).length >= 7 && text.length <= 32;
}

import type { HowToReach, TravelMode } from '../types/landing';

export const TRAVEL_MODES: { key: TravelMode; label: string }[] = [
  { key: 'bus', label: 'By Bus' },
  { key: 'train', label: 'By Train' },
  { key: 'air', label: 'By Air' },
  { key: 'road', label: 'By Road' },
];

/** Mirrors the backend limits. */
export const MAX_TRAVEL_NOTE_LENGTH = 1000;
export const MAX_CANCELLATION_POLICY_LENGTH = 4000;

export type TravelNotesDraft = Record<TravelMode, string>;

export function toTravelNotesDraft(value: HowToReach | null | undefined): TravelNotesDraft {
  return {
    bus: value?.bus ?? '',
    train: value?.train ?? '',
    air: value?.air ?? '',
    road: value?.road ?? '',
  };
}

/** Trimmed notes for the API: blank modes become null, and all blank becomes null. */
export function toHowToReachPayload(draft: TravelNotesDraft): HowToReach | null {
  const payload: HowToReach = {};
  let hasNote = false;
  for (const { key } of TRAVEL_MODES) {
    const note = draft[key].trim();
    payload[key] = note || null;
    hasNote ||= Boolean(note);
  }
  return hasNote ? payload : null;
}

/** Modes with a note, in display order. */
export function travelNotesToShow(
  value: HowToReach | null | undefined,
): { key: TravelMode; label: string; note: string }[] {
  return TRAVEL_MODES.flatMap(({ key, label }) => {
    const note = value?.[key]?.trim();
    return note ? [{ key, label, note }] : [];
  });
}

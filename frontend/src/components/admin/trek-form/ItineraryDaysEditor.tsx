import { useRef, useState } from 'react';
import { useAltitudeUnitPreference } from '../../../hooks/useAltitudeUnitPreference';
import type { FormOptionGroup, FormOptionItem } from '../../../types/trekForm';
import {
  createDayDraftId,
  createEmptyItineraryDay,
  duplicateDayDraft,
  highestConfirmedDayM,
  type AltitudeUnit,
  type ItineraryDayDraft,
} from '../../../utils/elevationProfile';
import { ItineraryDayCard } from './ItineraryDayCard';

export interface ItineraryDaysEditorProps {
  days: ItineraryDayDraft[];
  onChange: (next: ItineraryDayDraft[]) => void;
  /** Current trek max altitude string (m), for the one-click "Use as trek maximum" offer. */
  trekMaxAltitudeM?: string;
  onUseAsTrekMax?: (metres: number) => void;
  requiresPermit: boolean;
  onRequiresPermitChange: (checked: boolean) => void;
  problemDayIndex?: number | null;
  getToken: () => Promise<string | null>;
  adminId?: string;
  optionGroups: Partial<Record<FormOptionGroup, FormOptionItem[]>>;
  optionsError?: boolean;
  onRequestOptions?: () => void;
  onSaveGlobalOption?: (group: FormOptionGroup, label: string) => Promise<FormOptionItem | null>;
  onOpenOptionsManager?: (group: FormOptionGroup) => void;
}

/**
 * Editable itinerary day card list with stable keys, keyboard-friendly reordering
 * (announced via a polite live region with focus following the card), duplicate,
 * inline remove confirmation, per-admin ft/m unit switch, and "Use as trek maximum".
 */
export function ItineraryDaysEditor({
  days,
  onChange,
  trekMaxAltitudeM = '',
  onUseAsTrekMax,
  requiresPermit,
  onRequiresPermitChange,
  problemDayIndex = null,
  getToken,
  adminId,
  optionGroups,
  optionsError = false,
  onRequestOptions,
  onSaveGlobalOption,
  onOpenOptionsManager,
}: ItineraryDaysEditorProps) {
  const [unit, setUnit] = useAltitudeUnitPreference(adminId);
  const [announcement, setAnnouncement] = useState('');
  const cardRefs = useRef<Map<string, HTMLElement | null>>(new Map());

  const ensureStableKey = (day: ItineraryDayDraft, idx: number): string =>
    day.draftId ?? `fallback-${idx}`;

  const moveDay = (index: number, delta: -1 | 1) => {
    const target = index + delta;
    if (target < 0 || target >= days.length) return;
    const next = [...days];
    const [moved] = next.splice(index, 1);
    const key = moved.draftId ?? createDayDraftId('day');
    const movedWithKey = moved.draftId ? moved : { ...moved, draftId: key };
    next.splice(target, 0, movedWithKey);
    onChange(next);
    const label = moved.title.trim() ? `Day ${target + 1}: ${moved.title.trim()}` : `Day ${target + 1}`;
    setAnnouncement(`Moved to ${label}.`);
    window.setTimeout(() => {
      cardRefs.current.get(key)?.focus({ preventScroll: false });
    }, 0);
  };

  const duplicateDay = (index: number) => {
    const source = days[index];
    const copy = duplicateDayDraft(source);
    const next = [...days];
    next.splice(index + 1, 0, copy);
    onChange(next);
    setAnnouncement(`Duplicated Day ${index + 1} as Day ${index + 2}.`);
  };

  const removeDay = (index: number) => {
    onChange(days.filter((_, i) => i !== index));
    setAnnouncement(`Removed Day ${index + 1}.`);
  };

  const highestDayM = highestConfirmedDayM(days);
  const currentMaxParsed = (() => {
    const cleaned = trekMaxAltitudeM.trim().replace(/,/g, '');
    if (!cleaned || !/^\d+$/.test(cleaned)) return null;
    return Number(cleaned);
  })();
  const offerTrekMax =
    Boolean(onUseAsTrekMax) &&
    highestDayM !== null &&
    highestDayM >= 1 &&
    highestDayM !== currentMaxParsed;

  return (
    <div className="flex flex-col gap-3 border-t border-admin-gray-200/60 pt-4">
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-label text-label-md text-admin-gray-900">Itinerary Days</span>

        <div className="flex flex-wrap items-center gap-3">
          <div
            role="group"
            aria-label="Altitude unit"
            className="inline-flex rounded-lg border border-admin-gray-200 bg-admin-gray-50 p-0.5"
          >
            {(['ft', 'm'] as AltitudeUnit[]).map((candidate) => (
              <button
                key={candidate}
                type="button"
                aria-pressed={unit === candidate}
                onClick={() => setUnit(candidate)}
                className={`min-h-[44px] min-w-[44px] rounded-md px-2.5 font-mono text-xs font-semibold transition-colors ${
                  unit === candidate
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-700 hover:bg-white'
                }`}
              >
                {candidate}
              </button>
            ))}
          </div>

          <button
            data-add-day
            type="button"
            onClick={() => onChange([...days, createEmptyItineraryDay()])}
            className="min-h-[44px] font-mono text-mono-sm text-admin-gray-900 hover:underline"
          >
            + Add Day
          </button>
        </div>
      </div>

      <label className="flex min-h-[44px] items-center gap-2 font-body text-body-sm text-admin-gray-900">
        <input
          type="checkbox"
          checked={requiresPermit}
          onChange={(e) => onRequiresPermitChange(e.target.checked)}
        />
        Forest permit trek (ask travellers for ID photos)
      </label>

      <p className="font-body text-body-sm text-admin-gray-600">
        Altitude is required for every day. It draws the elevation profile on the trek page.
      </p>

      {offerTrekMax && highestDayM !== null && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-green-700/30 bg-admin-green-50 px-3 py-2 text-sm text-admin-gray-900">
          <span>
            Highest day is <strong className="font-mono tabular-nums">{highestDayM.toLocaleString('en-IN')} m</strong>
            {currentMaxParsed !== null
              ? ` (trek maximum is ${currentMaxParsed.toLocaleString('en-IN')} m).`
              : ' (trek maximum is empty).'}
          </span>
          <button
            type="button"
            onClick={() => onUseAsTrekMax?.(highestDayM)}
            className="min-h-[44px] rounded-lg bg-admin-green-700 px-3 text-xs font-semibold text-white hover:bg-admin-green-800"
          >
            Use as trek maximum
          </button>
        </div>
      )}

      <div className="flex flex-col gap-3">
        {days.map((dayItem, idx) => {
          const key = ensureStableKey(dayItem, idx);
          return (
            <ItineraryDayCard
              key={key}
              day={dayItem}
              index={idx}
              total={days.length}
              altitudeUnit={unit}
              hasProblem={problemDayIndex === idx}
              cardRef={(node) => {
                if (node) cardRefs.current.set(key, node);
                else cardRefs.current.delete(key);
              }}
              getToken={getToken}
              adminId={adminId}
              optionGroups={optionGroups}
              optionsError={optionsError}
              onRequestOptions={onRequestOptions}
              onSaveGlobalOption={onSaveGlobalOption}
              onOpenOptionsManager={onOpenOptionsManager}
              onChange={(nextDay) =>
                onChange(days.map((d, i) => (i === idx ? nextDay : d)))
              }
              onMove={(delta) => moveDay(idx, delta)}
              onDuplicate={() => duplicateDay(idx)}
              onRemove={() => removeDay(idx)}
            />
          );
        })}
      </div>
    </div>
  );
}

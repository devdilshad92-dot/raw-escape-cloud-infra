import { useEffect, useId, useState } from 'react';
import type { PackingCategory } from '../../types/landing';
import { normalizePackingList, packingItemKey } from '../../utils/packingList';

interface PackingChecklistProps {
  /** Booking reference; ticked items are remembered per booking on this device. */
  bookingReference: string;
  groups: PackingCategory[];
  /** Reports ticked and total items whenever they change (for the readiness progress bar). */
  onProgressChange?: (progress: { packed: number; total: number }) => void;
}

const STORAGE_PREFIX = 'raw-escape:packing:';

function loadChecked(reference: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_PREFIX}${reference}`);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((v) => typeof v === 'string') : []);
  } catch {
    return new Set();
  }
}

function saveChecked(reference: string, checked: Set<string>): void {
  try {
    window.localStorage.setItem(`${STORAGE_PREFIX}${reference}`, JSON.stringify([...checked]));
  } catch {
    // Storage may be full or disabled (private mode); the checklist still works in-session.
  }
}

/**
 * Interactive readiness checklist built from the trip's CMS packing list. Progress is kept in
 * this browser only; nothing is sent to the server.
 */
export function PackingChecklist({
  bookingReference,
  groups: rawGroups,
  onProgressChange,
}: PackingChecklistProps) {
  // Tolerates the older flat format (plain strings) as well as categories.
  const groups = normalizePackingList(rawGroups);
  const headingId = useId();
  const [checked, setChecked] = useState<Set<string>>(() => loadChecked(bookingReference));

  const total = groups.reduce((sum, g) => sum + g.items.length, 0);
  const packed = groups.reduce(
    (sum, g) => sum + g.items.filter((item) => checked.has(packingItemKey(g.category, item))).length,
    0,
  );
  const percent = total === 0 ? 0 : Math.round((packed / total) * 100);

  useEffect(() => {
    onProgressChange?.({ packed, total });
  }, [packed, total, onProgressChange]);

  const toggle = (key: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      saveChecked(bookingReference, next);
      return next;
    });
  };

  return (
    <section
      aria-labelledby={headingId}
      className="p-gutter-lg rounded-xl bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-end justify-between gap-gutter-sm">
        <div>
          <h2 id={headingId} className="font-headline text-title-lg text-on-surface">
            Packing Checklist
          </h2>
          <p className="font-body text-body-sm text-on-surface-variant">
            Tick items off as you pack. Your progress is saved on this device.
          </p>
        </div>
        <p
          data-testid="packing-progress"
          className="font-mono text-mono-sm text-primary tabular-nums"
        >
          {packed} of {total} packed
        </p>
      </div>
      <div
        role="progressbar"
        aria-label="Packing progress"
        aria-valuenow={percent}
        aria-valuemin={0}
        aria-valuemax={100}
        className="w-full h-2 rounded-full bg-surface-container overflow-hidden"
      >
        <div
          style={{ transform: `scaleX(${percent / 100})` }}
          className="h-full w-full origin-left bg-primary rounded-full motion-safe:transition-transform"
        />
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-lg">
        {groups.map((group) => (
          <fieldset key={group.category} className="flex flex-col gap-gutter-xs">
            <legend className="font-label text-label-lg text-on-surface mb-gutter-xs">
              {group.category}
            </legend>
            {group.items.map((item) => {
              const key = packingItemKey(group.category, item);
              return (
                <label
                  key={key}
                  className="flex items-center gap-gutter-sm min-h-[44px] font-body text-body-md text-on-surface cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={checked.has(key)}
                    onChange={() => toggle(key)}
                    className="mt-1"
                  />
                  <span className={checked.has(key) ? 'line-through text-on-surface-variant' : ''}>
                    {item}
                  </span>
                </label>
              );
            })}
          </fieldset>
        ))}
      </div>
    </section>
  );
}

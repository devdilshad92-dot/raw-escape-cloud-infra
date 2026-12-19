import { motion } from 'framer-motion';
import { RotateCcw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { JOURNEY_EASE, useJourneyReducedMotion } from '../../styles/journeyMotion';
import type { PackingCategory } from '../../types/landing';
import { normalizePackingList } from '../../utils/packingList';

interface TripPackingListProps {
  /** CMS packing list; the older flat format (plain strings) is shown under "Essentials". */
  groups: PackingCategory[] | null | undefined;
  /** Stable identifier (e.g. trip slug) used for device-local checklist persistence. */
  storageKey?: string;
}

function itemKey(category: string, item: string): string {
  return `${category.trim().toLowerCase()}::${item.trim().toLowerCase()}`;
}

function loadChecked(key: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((v): v is string => typeof v === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function saveChecked(key: string, values: Set<string>): void {
  try {
    if (values.size === 0) window.localStorage.removeItem(key);
    else window.localStorage.setItem(key, JSON.stringify(Array.from(values)));
  } catch {
    // Ignore storage quota or private browsing restrictions.
  }
}

/**
 * Interactive "What to Pack" checklist on the trek page, one card per category,
 * with device-local persistence, animated progress indicator, and reset action.
 */
export function TripPackingList({ groups, storageKey }: TripPackingListProps) {
  const prefersReducedMotion = useJourneyReducedMotion();
  const categories = useMemo(() => normalizePackingList(groups), [groups]);
  const resolvedStorageKey = storageKey ? `raw-escape:packing:${storageKey}` : null;

  const [checked, setChecked] = useState<Set<string>>(() =>
    resolvedStorageKey && typeof window !== 'undefined'
      ? loadChecked(resolvedStorageKey)
      : new Set(),
  );

  // Reload saved progress when switching to a different destination.
  useEffect(() => {
    if (!resolvedStorageKey || typeof window === 'undefined') {
      setChecked(new Set());
      return;
    }
    setChecked(loadChecked(resolvedStorageKey));
  }, [resolvedStorageKey]);

  const validKeys = useMemo(() => {
    const keys = new Set<string>();
    for (const group of categories) {
      for (const item of group.items) {
        keys.add(itemKey(group.category, item));
      }
    }
    return keys;
  }, [categories]);

  const totalCount = validKeys.size;
  const packedCount = useMemo(() => {
    let count = 0;
    for (const k of checked) {
      if (validKeys.has(k)) count += 1;
    }
    return count;
  }, [checked, validKeys]);

  const completionRatio = totalCount > 0 ? packedCount / totalCount : 0;

  const toggleItem = useCallback(
    (key: string) => {
      setChecked((prev) => {
        const next = new Set(prev);
        if (next.has(key)) next.delete(key);
        else next.add(key);
        if (resolvedStorageKey) saveChecked(resolvedStorageKey, next);
        return next;
      });
    },
    [resolvedStorageKey],
  );

  const resetChecklist = useCallback(() => {
    const empty = new Set<string>();
    setChecked(empty);
    if (resolvedStorageKey) saveChecked(resolvedStorageKey, empty);
  }, [resolvedStorageKey]);

  if (categories.length === 0) return null;

  return (
    <section aria-labelledby="packing-heading" className="flex flex-col gap-gutter-md">
      <div className="flex flex-wrap items-center justify-between gap-gutter-sm">
        <h2 id="packing-heading" className="font-headline text-headline-md text-on-surface">
          What to Pack
        </h2>
        <div className="flex items-center gap-gutter-md">
          <span
            data-testid="packing-checklist-progress"
            className="font-mono text-mono-sm tabular-nums text-on-surface-variant"
          >
            {packedCount} of {totalCount} packed
          </span>
          {packedCount > 0 && (
            <button
              type="button"
              onClick={resetChecklist}
              data-testid="packing-checklist-reset"
              className="inline-flex min-h-[44px] items-center gap-1.5 font-label text-label-md text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary rounded"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Reset checklist
            </button>
          )}
        </div>
      </div>

      {/* Animated completion bar (scaleX only for GPU performance). */}
      <div
        role="progressbar"
        aria-label="Packing checklist completion"
        aria-valuemin={0}
        aria-valuemax={totalCount}
        aria-valuenow={packedCount}
        className="h-1.5 w-full overflow-hidden rounded-full bg-surface-container"
      >
        <motion.div
          initial={false}
          animate={{ scaleX: completionRatio }}
          transition={{ duration: prefersReducedMotion ? 0 : 0.28, ease: JOURNEY_EASE }}
          style={{ transformOrigin: 'left' }}
          className="h-full w-full rounded-full bg-primary"
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
        {categories.map((group) => {
          const headingId = `packing-${group.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
          return (
            <div
              key={group.category}
              role="group"
              aria-labelledby={headingId}
              data-testid="trip-packing-group"
              className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs"
            >
              <h3 id={headingId} className="font-label text-label-lg text-on-surface">
                {group.category}
                <span className="ml-gutter-xs font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  ({group.items.length})
                </span>
              </h3>
              <ul className="flex flex-col gap-1 font-body text-body-md text-on-surface-variant">
                {group.items.map((item) => {
                  const key = itemKey(group.category, item);
                  const isChecked = checked.has(key);
                  return (
                    <li key={item}>
                      <label className="flex min-h-[40px] cursor-pointer items-center gap-2.5 rounded px-1 py-1 hover:bg-surface-container/60 transition-colors">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleItem(key)}
                          className="h-4 w-4 shrink-0 rounded border-outline accent-primary focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
                        />
                        <span
                          className={
                            isChecked
                              ? 'line-through text-on-surface-variant/70'
                              : 'text-on-surface-variant'
                          }
                        >
                          {item}
                        </span>
                      </label>
                    </li>
                  );
                })}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

import { useState } from 'react';
import type { ComparisonFieldKey, TrekComparison } from '../../types/landing';
import {
  COMPARISON_FIELD_OPTIONS,
  MAX_COMPARE_LABEL_LENGTH,
  MAX_FIELD_LABEL_LENGTH,
  MAX_OPEN_LABEL_LENGTH,
  moveComparisonField,
} from '../../utils/trekComparisonDraft';

interface TrekComparisonEditorProps {
  value: TrekComparison | null | undefined;
  onChange: (next: TrekComparison) => void;
}

const INPUT =
  'min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-sm';

/** Destinations-page comparison: toggle, button labels, trip limit and table rows. */
export function TrekComparisonEditor({ value, onChange }: TrekComparisonEditorProps) {
  const [rowToAdd, setRowToAdd] = useState<ComparisonFieldKey | ''>('');
  if (!value) {
    return (
      <p className="font-body text-body-sm text-on-surface-variant">
        The default comparison settings are in use. Publish these settings once to start editing
        them.
      </p>
    );
  }
  const set = (patch: Partial<TrekComparison>) => onChange({ ...value, ...patch });
  const used = new Set(value.fields.map((field) => field.key));
  const available = COMPARISON_FIELD_OPTIONS.filter(([key]) => !used.has(key));
  const describe = (key: ComparisonFieldKey) =>
    COMPARISON_FIELD_OPTIONS.find(([k]) => k === key)?.[1] ?? key;

  return (
    <div className="flex flex-col gap-gutter-md">
      <label className="inline-flex items-center gap-gutter-xs font-body text-body-sm">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        Let visitors compare treks on the Destinations page
      </label>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-gutter-sm">
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-on-surface-variant">
            Card button label
          </span>
          <input
            type="text"
            maxLength={MAX_COMPARE_LABEL_LENGTH}
            value={value.compareLabel}
            onChange={(e) => set({ compareLabel: e.target.value })}
            className={INPUT}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-on-surface-variant">
            Open-comparison label
          </span>
          <input
            type="text"
            maxLength={MAX_OPEN_LABEL_LENGTH}
            value={value.openLabel}
            onChange={(e) => set({ openLabel: e.target.value })}
            className={INPUT}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-on-surface-variant">
            Treks per comparison
          </span>
          <select
            value={value.maxTrips}
            onChange={(e) => set({ maxTrips: Number(e.target.value) })}
            className={INPUT}
          >
            <option value={2}>2</option>
            <option value={3}>3</option>
          </select>
        </label>
      </div>

      <div className="flex flex-col gap-gutter-xs">
        <span className="font-label text-label-md text-on-surface">Comparison rows</span>
        <ol className="flex flex-col gap-gutter-xs">
          {value.fields.map((field, index) => (
            <li
              key={field.key}
              className="grid grid-cols-[1fr_auto] items-center gap-gutter-xs sm:grid-cols-[10rem_1fr_auto]"
            >
              <span className="hidden font-body text-body-sm text-on-surface-variant sm:block">
                {describe(field.key)}
              </span>
              <input
                type="text"
                aria-label={`${describe(field.key)} row label`}
                maxLength={MAX_FIELD_LABEL_LENGTH}
                value={field.label}
                onChange={(e) =>
                  set({
                    fields: value.fields.map((f, i) =>
                      i === index ? { ...f, label: e.target.value } : f,
                    ),
                  })
                }
                className={INPUT}
              />
              <div className="flex gap-1">
                <button
                  type="button"
                  aria-label={`Move ${describe(field.key)} up`}
                  disabled={index === 0}
                  onClick={() => set({ fields: moveComparisonField(value.fields, index, -1) })}
                  className="min-h-[40px] w-9 rounded border border-outline-variant disabled:opacity-40"
                >
                  ↑
                </button>
                <button
                  type="button"
                  aria-label={`Move ${describe(field.key)} down`}
                  disabled={index === value.fields.length - 1}
                  onClick={() => set({ fields: moveComparisonField(value.fields, index, 1) })}
                  className="min-h-[40px] w-9 rounded border border-outline-variant disabled:opacity-40"
                >
                  ↓
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${describe(field.key)} row`}
                  onClick={() => set({ fields: value.fields.filter((_, i) => i !== index) })}
                  className="min-h-[40px] rounded px-2 font-label text-label-sm text-error"
                >
                  Remove
                </button>
              </div>
            </li>
          ))}
        </ol>
        {available.length > 0 && (
          <div className="flex flex-wrap items-end gap-gutter-xs pt-gutter-xs">
            <label className="flex flex-col gap-1">
              <span className="font-label text-label-sm text-on-surface-variant">Add a row</span>
              <select
                value={rowToAdd}
                onChange={(e) => setRowToAdd(e.target.value as ComparisonFieldKey | '')}
                className={INPUT}
              >
                <option value="">Choose…</option>
                {available.map(([key, description]) => (
                  <option key={key} value={key}>
                    {description}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="button"
              disabled={!rowToAdd}
              onClick={() => {
                if (!rowToAdd) return;
                set({ fields: [...value.fields, { key: rowToAdd, label: describe(rowToAdd) }] });
                setRowToAdd('');
              }}
              className="min-h-[40px] rounded-md border border-primary px-gutter-lg font-label text-label-md text-primary disabled:opacity-50"
            >
              Add Row
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

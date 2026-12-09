import type { BatchDiscovery } from '../../types/landing';
import { DISCOVERY_LABELS, DISCOVERY_TOGGLES } from '../../utils/batchDiscoveryDraft';

interface BatchDiscoveryEditorProps {
  value: BatchDiscovery | null | undefined;
  onChange: (next: BatchDiscovery) => void;
}

/** Homepage Upcoming Batches controls: filters, freshness badge, date pills, card buttons. */
export function BatchDiscoveryEditor({ value, onChange }: BatchDiscoveryEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-sm text-on-surface-variant">
        The default batch controls are in use. Publish these settings once to start editing them.
      </p>
    );
  }
  const set = (patch: Partial<BatchDiscovery>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-gutter-md">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-xs">
        {DISCOVERY_TOGGLES.map(([field, description]) => (
          <label key={field} className="inline-flex items-center gap-gutter-xs font-body text-body-sm">
            <input
              type="checkbox"
              checked={value[field]}
              onChange={(e) => set({ [field]: e.target.checked })}
            />
            {description}
          </label>
        ))}
      </div>
      <label className="flex flex-col gap-1 max-w-xs">
        <span className="font-label text-label-sm text-on-surface-variant">
          Date pills per card (0 hides them)
        </span>
        <input
          type="number"
          min={0}
          max={3}
          value={value.datePillLimit}
          onChange={(e) =>
            set({ datePillLimit: Math.min(3, Math.max(0, Math.trunc(Number(e.target.value) || 0))) })
          }
          className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
        />
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-on-surface-variant">
            Scarcity badge at or below this many seats left (0 hides it)
          </span>
          <input
            type="number"
            min={0}
            max={50}
            value={value.fillingFastSeats ?? 5}
            onChange={(e) =>
              set({
                fillingFastSeats: Math.min(50, Math.max(0, Math.trunc(Number(e.target.value) || 0))),
              })
            }
            className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-label text-label-sm text-on-surface-variant">
            Scarcity badge text
          </span>
          <input
            type="text"
            maxLength={30}
            value={value.fillingFastLabel ?? ''}
            onChange={(e) => set({ fillingFastLabel: e.target.value })}
            className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
          />
        </label>
      </div>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {DISCOVERY_LABELS.map(([field, description, max]) => (
          <label key={field} className="flex flex-col gap-1">
            <span className="font-label text-label-sm text-on-surface-variant">{description}</span>
            <input
              type="text"
              maxLength={max}
              value={value[field]}
              onChange={(e) => set({ [field]: e.target.value })}
              className="min-h-[44px] rounded-md border border-outline-variant bg-surface px-gutter-md font-body text-body-md"
            />
          </label>
        ))}
      </div>
    </div>
  );
}

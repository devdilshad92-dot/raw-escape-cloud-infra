import type { CostSplitter } from '../../types/landing';
import { COST_SPLITTER_TEXT_FIELDS } from '../../utils/costSplitterDraft';

interface CostSplitterEditorProps {
  value: CostSplitter | null | undefined;
  onChange: (next: CostSplitter) => void;
}

/** Trek-page "Split Cost with Friends" drawer: switch and all of its text. */
export function CostSplitterEditor({ value, onChange }: CostSplitterEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-md text-on-surface-variant">
        The default cost splitter settings are in use. Publish these settings once to start
        editing them.
      </p>
    );
  }
  const set = (patch: Partial<CostSplitter>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-gutter-md">
      <label className="inline-flex items-center gap-gutter-xs font-body text-body-md">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        Show the cost splitter on trek pages
      </label>
      <p className="font-body text-body-md text-on-surface-variant">
        Prices come from the live checkout quote. The WhatsApp message adds the trek, the
        per-person price and the quote link after your opening text.
      </p>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {COST_SPLITTER_TEXT_FIELDS.map(([field, description, max]) => (
          <label
            key={field}
            className={`flex flex-col gap-1 ${field === 'intro' || field === 'note' ? 'sm:col-span-2' : ''}`}
          >
            <span className="font-label text-label-sm text-on-surface-variant">{description}</span>
            {field === 'intro' || field === 'note' ? (
              <textarea
                rows={2}
                maxLength={max}
                value={value[field]}
                onChange={(e) => set({ [field]: e.target.value })}
                className="rounded-md border border-outline-variant bg-surface p-2 font-body text-body-md"
              />
            ) : (
              <input
                type="text"
                maxLength={max}
                value={value[field]}
                onChange={(e) => set({ [field]: e.target.value })}
                className="min-h-[40px] rounded-md border border-outline-variant bg-surface px-2 font-body text-body-md"
              />
            )}
          </label>
        ))}
      </div>
    </div>
  );
}

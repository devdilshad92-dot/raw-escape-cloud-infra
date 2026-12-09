import type { DepartureHub } from '../../types/landing';
import { DEPARTURE_HUB_TEXT_FIELDS } from '../../utils/departureHubDraft';

interface DepartureHubEditorProps {
  value: DepartureHub | null | undefined;
  onChange: (next: DepartureHub) => void;
}

/** Confirmed booking pass: countdown, readiness progress, calendar and emergency contacts. */
export function DepartureHubEditor({ value, onChange }: DepartureHubEditorProps) {
  if (!value) {
    return (
      <p className="font-body text-body-md text-on-surface-variant">
        The default booking-pass hub settings are in use. Publish these settings once to start
        editing them.
      </p>
    );
  }
  const set = (patch: Partial<DepartureHub>) => onChange({ ...value, ...patch });

  return (
    <div className="flex flex-col gap-gutter-md">
      <label className="inline-flex items-center gap-gutter-xs font-body text-body-md">
        <input
          type="checkbox"
          checked={value.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
        />
        Show the countdown, readiness progress and emergency contacts on confirmed passes
      </label>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {DEPARTURE_HUB_TEXT_FIELDS.map(([field, description, max]) => (
          <label
            key={field}
            className={`flex flex-col gap-1 ${field === 'contactsIntro' ? 'sm:col-span-2' : ''}`}
          >
            <span className="font-label text-label-sm text-on-surface-variant">{description}</span>
            {field === 'contactsIntro' ? (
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

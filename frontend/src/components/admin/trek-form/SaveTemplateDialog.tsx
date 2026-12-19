import { useState } from 'react';
import { createTemplateFromTrip } from '../../../services/trekTemplatesApi';
import type { AdminTrip } from '../../../types/admin';
import {
  TEMPLATE_SECTION_KEYS,
  TEMPLATE_SECTION_LABELS,
  type TemplateSectionKey,
} from '../../../types/trekTemplates';
import { TrekDialog } from './TrekDialog';
import { PRIMARY_BTN, SECONDARY_BTN, TEXT_INPUT } from './styles';

interface SaveTemplateDialogProps {
  trip: AdminTrip;
  getToken: () => Promise<string | null>;
  onSaved: (name: string) => void;
  onClose: () => void;
}

export function SaveTemplateDialog({ trip, getToken, onSaved, onClose }: SaveTemplateDialogProps) {
  const has: Record<TemplateSectionKey, boolean> = {
    durationLabel: Boolean(trip.durationLabel),
    difficulty: Boolean(trip.difficulty),
    itinerary: Boolean(trip.itinerary?.length),
    inclusions: Boolean(trip.inclusions?.length),
    exclusions: Boolean(trip.exclusions?.length),
    packingList: Boolean(trip.packingList?.length),
    dietOptions: Boolean(trip.dietOptions?.length),
    bestSeasons: Boolean(trip.bestSeasons?.length),
    vibeBadges: Boolean(trip.vibeBadges?.length),
    brochureSections: Boolean(trip.brochureSections),
  };
  const available = TEMPLATE_SECTION_KEYS.filter((key) => has[key]);
  const [name, setName] = useState(`${trip.title} template`.slice(0, 120));
  const [chosen, setChosen] = useState<TemplateSectionKey[]>(available);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = async () => {
    setBusy(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const saved = await createTemplateFromTrip(token, trip.id, {
        name: name.trim(),
        description: null,
        sections: chosen,
      });
      onSaved(saved.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save this template.');
      setBusy(false);
    }
  };

  return (
    <TrekDialog
      title="Save as template"
      description="Uses the last saved version of this trek. Altitudes, distances, places, prices and dates are not copied."
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose} className={SECONDARY_BTN}>
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !name.trim() || chosen.length === 0}
            onClick={() => void save()}
            className={PRIMARY_BTN}
          >
            {busy ? 'Saving…' : 'Save template'}
          </button>
        </>
      }
    >
      {error && (
        <p role="alert" className="mb-3 rounded-xl bg-error-container p-3 text-sm text-danger-ink">
          {error}
        </p>
      )}
      <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
        Template name
        <input type="text" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={TEXT_INPUT} />
      </label>
      <fieldset className="mt-4">
        <legend className="text-sm font-semibold text-admin-gray-900">Sections to keep</legend>
        <div className="mt-1 grid grid-cols-1 sm:grid-cols-2">
          {available.map((key) => (
            <label key={key} className="inline-flex min-h-[44px] items-center gap-3 text-sm text-admin-gray-900">
              <input
                type="checkbox"
                checked={chosen.includes(key)}
                onChange={(e) =>
                  setChosen((prev) => (e.target.checked ? [...prev, key] : prev.filter((k) => k !== key)))
                }
                className="h-5 w-5 accent-primary"
              />
              {TEMPLATE_SECTION_LABELS[key]}
            </label>
          ))}
        </div>
      </fieldset>
    </TrekDialog>
  );
}

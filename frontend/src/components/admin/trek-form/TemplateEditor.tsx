import { useRef, useState, type ReactNode } from 'react';
import type { TemplateDay, TrekTemplateContent, TrekTemplateWrite } from '../../../types/trekTemplates';
import { packingListToText, parsePackingListText } from '../../../utils/packingList';
import { PRIMARY_BTN, SECONDARY_BTN, TEXT_INPUT } from './styles';

interface TemplateEditorProps {
  initial: TrekTemplateWrite;
  saveLabel: string;
  onSave: (payload: TrekTemplateWrite) => Promise<void>;
  onCancel: () => void;
  /** Tells the dialog around this form that closing would lose typed text. */
  onDirty: () => void;
}

type DayRow = TemplateDay & { key: number };

const lines = (text: string) => text.split('\n').map((l) => l.trim()).filter(Boolean);
const words = (text: string) => text.split(',').map((w) => w.trim()).filter(Boolean);
const AREA = `${TEXT_INPUT} min-h-[96px]`;

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
      {label}
      {children}
    </label>
  );
}

/** Edits a template as plain text. Fields left empty are simply not part of the template. */
export function TemplateEditor({ initial, saveLabel, onSave, onCancel, onDirty }: TemplateEditorProps) {
  const { content } = initial;
  const nextKey = useRef(content.itinerary?.length ?? 0);
  const [name, setName] = useState(initial.name);
  const [description, setDescription] = useState(initial.description ?? '');
  const [duration, setDuration] = useState(content.durationLabel ?? '');
  const [difficulty, setDifficulty] = useState(content.difficulty ?? '');
  const [days, setDays] = useState<DayRow[]>(() =>
    (content.itinerary ?? []).map((day, index) => ({ ...day, key: index })),
  );
  const [inclusions, setInclusions] = useState((content.inclusions ?? []).join('\n'));
  const [exclusions, setExclusions] = useState((content.exclusions ?? []).join('\n'));
  const [packing, setPacking] = useState(packingListToText(content.packingList ?? []));
  const [diet, setDiet] = useState((content.dietOptions ?? []).join(', '));
  const [seasons, setSeasons] = useState((content.bestSeasons ?? []).join(', '));
  const [badges, setBadges] = useState((content.vibeBadges ?? []).join(', '));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const patchDay = (key: number, patch: Partial<TemplateDay>) =>
    setDays((prev) => prev.map((day) => (day.key === key ? { ...day, ...patch } : day)));
  const moveDay = (index: number, delta: -1 | 1) =>
    setDays((prev) => {
      const next = [...prev];
      const [row] = next.splice(index, 1);
      next.splice(index + delta, 0, row);
      return next;
    });

  const save = async () => {
    const parsed = parsePackingListText(packing);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    if (days.some((day) => !day.title.trim())) {
      setError('Every day needs a title.');
      return;
    }
    const next: TrekTemplateContent = {};
    if (duration.trim()) next.durationLabel = duration.trim();
    if (difficulty.trim()) next.difficulty = difficulty.trim();
    if (days.length) {
      next.itinerary = days.map((row) => {
        const day: TemplateDay & { key?: number } = { ...row };
        delete day.key;
        return day;
      });
    }
    if (lines(inclusions).length) next.inclusions = lines(inclusions);
    if (lines(exclusions).length) next.exclusions = lines(exclusions);
    if (parsed.value.length) next.packingList = parsed.value;
    if (words(diet).length) next.dietOptions = words(diet);
    if (words(seasons).length) next.bestSeasons = words(seasons);
    if (words(badges).length) next.vibeBadges = words(badges);
    if (content.brochureSections) next.brochureSections = content.brochureSections;
    if (!name.trim()) {
      setError('Give the template a name.');
      return;
    }
    if (Object.keys(next).length === 0) {
      setError('Fill in at least one section.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await onSave({ name: name.trim(), description: description.trim() || null, content: next });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save this template.');
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4" onChange={onDirty}>
      <Field label="Template name">
        <input type="text" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} className={TEXT_INPUT} />
      </Field>
      <Field label="What it is for (optional)">
        <input type="text" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} className={TEXT_INPUT} />
      </Field>
      <p className="text-sm text-admin-gray-600">
        Leave a field empty to keep it out of the template. Altitudes, places and prices are always
        filled in on the trek itself.
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <Field label="Duration">
          <input type="text" maxLength={60} value={duration} onChange={(e) => setDuration(e.target.value)} className={TEXT_INPUT} />
        </Field>
        <Field label="Difficulty">
          <input type="text" maxLength={40} value={difficulty} onChange={(e) => setDifficulty(e.target.value)} className={TEXT_INPUT} />
        </Field>
      </div>
      <section aria-label="Template days" className="flex flex-col gap-3">
        <h3 className="text-sm font-semibold text-admin-gray-900">Itinerary days</h3>
        {days.map((day, index) => (
          <div key={day.key} className="flex flex-col gap-2 rounded-xl border border-admin-gray-200 p-3">
            <Field label={`Day ${index + 1} title`}>
              <input
                type="text"
                maxLength={200}
                value={day.title}
                onChange={(e) => patchDay(day.key, { title: e.target.value })}
                className={TEXT_INPUT}
              />
            </Field>
            <Field label={`Day ${index + 1} description`}>
              <textarea
                rows={2}
                maxLength={4000}
                value={day.description}
                onChange={(e) => patchDay(day.key, { description: e.target.value })}
                className={TEXT_INPUT}
              />
            </Field>
            <Field label={`Day ${index + 1} stay`}>
              <input
                type="text"
                maxLength={80}
                value={day.stay ?? ''}
                onChange={(e) => patchDay(day.key, { stay: e.target.value || null })}
                className={TEXT_INPUT}
              />
            </Field>
            <Field label={`Day ${index + 1} meals, separated by commas`}>
              <input
                type="text"
                defaultValue={(day.meals ?? []).join(', ')}
                onChange={(e) => patchDay(day.key, { meals: words(e.target.value) })}
                className={TEXT_INPUT}
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={index === 0}
                aria-label={`Move day ${index + 1} up`}
                onClick={() => {
                  onDirty();
                  moveDay(index, -1);
                }}
                className={SECONDARY_BTN}
              >
                Up
              </button>
              <button
                type="button"
                disabled={index === days.length - 1}
                aria-label={`Move day ${index + 1} down`}
                onClick={() => {
                  onDirty();
                  moveDay(index, 1);
                }}
                className={SECONDARY_BTN}
              >
                Down
              </button>
              <button
                type="button"
                aria-label={`Remove day ${index + 1}`}
                onClick={() => {
                  onDirty();
                  setDays((prev) => prev.filter((d) => d.key !== day.key));
                }}
                className={SECONDARY_BTN}
              >
                Remove
              </button>
            </div>
          </div>
        ))}
        <button
          type="button"
          disabled={days.length >= 30}
          onClick={() => {
            onDirty();
            const key = nextKey.current;
            nextKey.current += 1;
            setDays((prev) => [...prev, { key, title: '', description: '' }]);
          }}
          className={`${SECONDARY_BTN} self-start`}
        >
          Add a day
        </button>
      </section>
      <Field label="Inclusions, one per line">
        <textarea rows={4} value={inclusions} onChange={(e) => setInclusions(e.target.value)} className={AREA} />
      </Field>
      <Field label="Exclusions, one per line">
        <textarea rows={4} value={exclusions} onChange={(e) => setExclusions(e.target.value)} className={AREA} />
      </Field>
      <Field label={'Packing list ("# Category", then one item per line)'}>
        <textarea rows={5} value={packing} onChange={(e) => setPacking(e.target.value)} className={AREA} />
      </Field>
      <Field label="Food options, separated by commas">
        <input type="text" value={diet} onChange={(e) => setDiet(e.target.value)} className={TEXT_INPUT} />
      </Field>
      <Field label="Best seasons, separated by commas">
        <input type="text" value={seasons} onChange={(e) => setSeasons(e.target.value)} className={TEXT_INPUT} />
      </Field>
      <Field label="Vibe badges, separated by commas">
        <input type="text" value={badges} onChange={(e) => setBadges(e.target.value)} className={TEXT_INPUT} />
      </Field>
      {error && (
        <p role="alert" className="rounded-xl bg-error-container p-3 text-sm text-danger-ink">
          {error}
        </p>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:justify-end">
        <button type="button" onClick={onCancel} className={SECONDARY_BTN}>
          Cancel
        </button>
        <button type="button" disabled={busy} onClick={() => void save()} className={PRIMARY_BTN}>
          {busy ? 'Saving…' : saveLabel}
        </button>
      </div>
    </div>
  );
}

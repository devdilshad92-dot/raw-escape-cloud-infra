import { useEffect, useRef, useState } from 'react';
import {
  fetchTrekTemplate,
  fetchTrekTemplates,
  saveTrekTemplate,
  setTemplateArchived,
} from '../../../services/trekTemplatesApi';
import {
  TEMPLATE_SECTION_LABELS,
  type TemplateSectionKey,
  type TrekTemplateDetail,
  type TrekTemplateSummary,
  type TrekTemplateWrite,
} from '../../../types/trekTemplates';
import { TemplateEditor } from './TemplateEditor';
import { TrekDialog } from './TrekDialog';
import { PRIMARY_BTN, SECONDARY_BTN, TEXT_INPUT } from './styles';

interface TrekTemplatesProps {
  getToken: () => Promise<string | null>;
  /** Hands over a template; the trek form then asks which sections to use. */
  onUse: (template: TrekTemplateDetail) => void;
  onClose: () => void;
}

type View = 'active' | 'archived';

const BLANK: TrekTemplateWrite = { name: '', description: null, content: {} };

function sectionNames(keys: string[]): string {
  return keys.map((key) => TEMPLATE_SECTION_LABELS[key as TemplateSectionKey] ?? key).join(', ');
}

export function TrekTemplates({ getToken, onUse, onClose }: TrekTemplatesProps) {
  const [view, setView] = useState<View>('active');
  const [list, setList] = useState<{ view: View; items: TrekTemplateSummary[] } | null>(null);
  const [reload, setReload] = useState(0);
  const [search, setSearch] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string | null; initial: TrekTemplateWrite } | null>(null);
  const [preview, setPreview] = useState<TrekTemplateDetail | null>(null);
  const [isDirty, setIsDirty] = useState(false);
  const [confirmClose, setConfirmClose] = useState(false);
  const tokenRef = useRef(getToken);
  useEffect(() => {
    tokenRef.current = getToken;
  });

  const withToken = async <T,>(job: (token: string) => Promise<T>): Promise<T> => {
    const token = await tokenRef.current();
    if (!token) throw new Error('Administrator session expired.');
    return job(token);
  };

  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await tokenRef.current();
        if (!token) throw new Error('Administrator session expired.');
        const items = await fetchTrekTemplates(token, view, controller.signal);
        if (!controller.signal.aborted) {
          setList({ view, items });
          setError(null);
        }
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to load templates.');
        }
      }
    })();
    return () => controller.abort();
  }, [view, reload]);

  const run = async (id: string, job: () => Promise<void>) => {
    setBusyId(id);
    setError(null);
    setStatus(null);
    try {
      await job();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'That did not work. Try again.');
    } finally {
      setBusyId(null);
    }
  };
  const load = (id: string) => withToken((token) => fetchTrekTemplate(token, id));
  const toWrite = (t: TrekTemplateDetail): TrekTemplateWrite => ({
    name: t.name,
    description: t.description,
    content: t.content,
  });
  const openEditor = (id: string | null, initial: TrekTemplateWrite) => {
    setPreview(null);
    setIsDirty(false);
    setConfirmClose(false);
    setEditing({ id, initial });
  };
  const leaveEditor = () => {
    if (isDirty && !confirmClose) setConfirmClose(true);
    else setEditing(null);
  };

  if (editing) {
    return (
      <TrekDialog
        key="editor"
        title={editing.id ? 'Edit template' : 'New template'}
        closeLabel="Close template editor"
        onClose={leaveEditor}
      >
        {confirmClose && (
          <div role="alert" className="mb-4 rounded-xl bg-warning-container p-3 text-sm text-on-warning-container">
            <p>Your changes to this template are not saved.</p>
            <div className="mt-2 flex flex-wrap gap-2">
              <button type="button" onClick={() => setConfirmClose(false)} className={SECONDARY_BTN}>
                Keep editing
              </button>
              <button type="button" onClick={() => setEditing(null)} className={SECONDARY_BTN}>
                Leave without saving
              </button>
            </div>
          </div>
        )}
        <TemplateEditor
          initial={editing.initial}
          saveLabel={editing.id ? 'Save changes' : 'Create template'}
          onDirty={() => setIsDirty(true)}
          onCancel={leaveEditor}
          onSave={async (payload) => {
            const saved = await withToken((token) => saveTrekTemplate(token, editing.id, payload));
            setEditing(null);
            setStatus(`Saved "${saved.name}".`);
            setReload((n) => n + 1);
          }}
        />
      </TrekDialog>
    );
  }

  const q = search.trim().toLowerCase();
  const items = list?.view === view ? list.items : null;
  const shown = (items ?? []).filter((t) => `${t.name} ${t.description ?? ''}`.toLowerCase().includes(q));

  return (
    <TrekDialog
      key="list"
      title="Trek templates"
      description="Reusable starting points. Changing a template never changes a trek."
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="search"
            aria-label="Search templates"
            placeholder="Search templates"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className={TEXT_INPUT}
          />
          <button type="button" onClick={() => openEditor(null, BLANK)} className={`${PRIMARY_BTN} shrink-0`}>
            New template
          </button>
        </div>
        <div role="group" aria-label="Show templates" className="flex gap-2">
          {(['active', 'archived'] as const).map((option) => (
            <button
              key={option}
              type="button"
              aria-pressed={view === option}
              onClick={() => {
                setView(option);
                setPreview(null);
                setStatus(null);
              }}
              className={view === option ? PRIMARY_BTN : SECONDARY_BTN}
            >
              {option === 'active' ? 'In use' : 'Archived'}
            </button>
          ))}
        </div>
        {error && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-error-container p-3 text-sm text-danger-ink">
            <span>{error}</span>
            <button type="button" onClick={() => setReload((n) => n + 1)} className={SECONDARY_BTN}>
              Reload
            </button>
          </div>
        )}
        {status && (
          <p role="status" className="rounded-xl bg-admin-green-100 p-3 text-sm text-admin-green-700">
            {status}
          </p>
        )}
        {!items && !error && (
          <p aria-busy="true" className="text-sm text-admin-gray-600">
            Loading templates…
          </p>
        )}
        {items && shown.length === 0 && (
          <p className="rounded-xl border border-dashed border-admin-gray-300 p-4 text-center text-sm text-admin-gray-600">
            {q ? 'No matching templates.' : view === 'active' ? 'No templates yet.' : 'Nothing is archived.'}
          </p>
        )}
        <ul className="flex flex-col gap-3">
          {shown.map((template) => {
            const busy = busyId === template.id;
            const open = preview?.id === template.id ? preview : null;
            return (
              <li key={template.id} className="rounded-xl border border-admin-gray-200 p-3">
                <p className="break-words text-sm font-semibold text-admin-gray-900">{template.name}</p>
                {template.description && (
                  <p className="break-words text-sm text-admin-gray-600">{template.description}</p>
                )}
                <p className="mt-1 break-words text-xs text-admin-gray-600">
                  {[template.dayCount > 0 && `${template.dayCount} ${template.dayCount === 1 ? 'day' : 'days'}`, sectionNames(template.sections)]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {template.isArchived ? (
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`Restore ${template.name}`}
                      onClick={() =>
                        void run(template.id, async () => {
                          await withToken((token) => setTemplateArchived(token, template.id, false));
                          setStatus(`Restored "${template.name}".`);
                          setReload((n) => n + 1);
                        })
                      }
                      className={SECONDARY_BTN}
                    >
                      Restore
                    </button>
                  ) : (
                    <>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Use ${template.name}`}
                        onClick={() => void run(template.id, async () => onUse(await load(template.id)))}
                        className={PRIMARY_BTN}
                      >
                        Use
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Edit ${template.name}`}
                        onClick={() =>
                          void run(template.id, async () => openEditor(template.id, toWrite(await load(template.id))))
                        }
                        className={SECONDARY_BTN}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Duplicate ${template.name}`}
                        onClick={() =>
                          void run(template.id, async () => {
                            const source = toWrite(await load(template.id));
                            openEditor(null, { ...source, name: `Copy of ${source.name}`.slice(0, 120) });
                          })
                        }
                        className={SECONDARY_BTN}
                      >
                        Duplicate
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        aria-label={`Archive ${template.name}`}
                        onClick={() =>
                          void run(template.id, async () => {
                            await withToken((token) => setTemplateArchived(token, template.id, true));
                            setStatus(`Archived "${template.name}". You can restore it any time.`);
                            setReload((n) => n + 1);
                          })
                        }
                        className={SECONDARY_BTN}
                      >
                        Archive
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    disabled={busy}
                    aria-expanded={Boolean(open)}
                    aria-label={`Preview ${template.name}`}
                    onClick={() => {
                      if (open) setPreview(null);
                      else void run(template.id, async () => setPreview(await load(template.id)));
                    }}
                    className={SECONDARY_BTN}
                  >
                    {open ? 'Hide preview' : 'Preview'}
                  </button>
                </div>
                {open && (
                  <div className="mt-3 flex flex-col gap-2 break-words rounded-lg bg-admin-gray-50 p-3 text-sm text-admin-gray-800">
                    {open.content.itinerary?.map((day, index) => (
                      <p key={index}>
                        <span className="font-semibold">
                          Day {index + 1}: {day.title}
                        </span>
                        {day.description && <span className="block">{day.description}</span>}
                      </p>
                    ))}
                    {open.content.inclusions && <p>Included: {open.content.inclusions.join(', ')}</p>}
                    {open.content.exclusions && <p>Not included: {open.content.exclusions.join(', ')}</p>}
                    {open.content.packingList && (
                      <p>Packing: {open.content.packingList.flatMap((group) => group.items).join(', ')}</p>
                    )}
                    {[open.content.durationLabel, open.content.difficulty].some(Boolean) && (
                      <p>{[open.content.durationLabel, open.content.difficulty].filter(Boolean).join(' · ')}</p>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      </div>
    </TrekDialog>
  );
}

import { Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useId, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  createMessageTemplate,
  deleteMessageTemplate,
  fetchMessageTemplates,
  updateMessageTemplate,
} from '../../../services/loyaltyMessagingApi';
import {
  TEMPLATE_LANGUAGE_LABELS,
  type MessageTemplate,
  type MessageTemplateKind,
  type TemplateLanguage,
} from '../../../types/loyaltyMessaging';
import {
  placeholdersForKind,
  renderTemplateText,
  TEMPLATE_KIND_LABELS,
  TEMPLATE_PLACEHOLDERS,
} from '../../../utils/messageTemplates';

interface MessageTemplatesPanelProps {
  getToken: () => Promise<string | null>;
}

const TEMPLATE_KINDS: MessageTemplateKind[] = [
  'BOOKING',
  'BALANCE',
  'DEPARTURE',
  'FOLLOW_UP',
  'CAMPAIGN',
];

const INPUT =
  'min-h-[44px] w-full rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';
const LABEL = 'flex flex-col gap-1 font-label text-label-sm font-semibold text-admin-gray-800';

/**
 * Operations editor for reusable WhatsApp message templates with placeholder chips and live preview.
 */
export function MessageTemplatesPanel({ getToken }: MessageTemplatesPanelProps) {
  const headingId = useId();
  const bodyRef = useRef<HTMLTextAreaElement>(null);

  const [templates, setTemplates] = useState<MessageTemplate[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = useState(false);
  const [name, setName] = useState('');
  const [kind, setKind] = useState<MessageTemplateKind>('BOOKING');
  const [body, setBody] = useState('');
  const [isActive, setIsActive] = useState(true);
  const [language, setLanguage] = useState<TemplateLanguage>('en');
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [busyDeleteId, setBusyDeleteId] = useState<string | null>(null);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setLoadError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        const rows = await fetchMessageTemplates(token, {}, signal);
        if (signal?.aborted) return;
        setTemplates(rows);
      } catch (err) {
        if (signal?.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setLoadError(err instanceof Error ? err.message : 'Unable to load message templates.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const previewText = useMemo(() => {
    const sampleVars: Record<string, string> = {};
    for (const p of TEMPLATE_PLACEHOLDERS) sampleVars[p.key] = p.sample;
    return renderTemplateText(body, sampleVars);
  }, [body]);

  const openCreate = () => {
    setEditingId(null);
    setName('');
    setKind('BOOKING');
    setBody('');
    setIsActive(true);
    setLanguage('en');
    setSaveError(null);
    setIsFormOpen(true);
  };

  const openEdit = (tpl: MessageTemplate) => {
    setEditingId(tpl.id);
    setName(tpl.name);
    setKind(tpl.kind);
    setBody(tpl.body);
    setIsActive(tpl.isActive);
    setLanguage(tpl.language ?? 'en');
    setSaveError(null);
    setIsFormOpen(true);
  };

  const insertPlaceholder = (token: string) => {
    const el = bodyRef.current;
    if (!el) {
      setBody((prev) => `${prev}${token}`);
      return;
    }
    const start = el.selectionStart ?? body.length;
    const end = el.selectionEnd ?? body.length;
    const next = `${body.slice(0, start)}${token}${body.slice(end)}`;
    setBody(next.slice(0, 1000));
    window.setTimeout(() => {
      el.focus();
      const pos = Math.min(start + token.length, 1000);
      el.setSelectionRange(pos, pos);
    }, 0);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    if (isSaving) return;
    setSaveError(null);
    if (!name.trim() || !body.trim()) {
      setSaveError('Name and message body are required.');
      return;
    }
    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      if (editingId) {
        await updateMessageTemplate(token, editingId, {
          name: name.trim(),
          kind,
          body: body.trim(),
          language,
          isActive,
        });
      } else {
        await createMessageTemplate(token, {
          name: name.trim(),
          kind,
          body: body.trim(),
          language,
          isActive,
        });
      }
      setIsFormOpen(false);
      await load();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save template.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (template: MessageTemplate) => {
    const id = template.id;
    if (busyDeleteId) return;
    if (!window.confirm(`Delete the template "${template.name}"?`)) return;
    setBusyDeleteId(id);
    setDeleteError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired. Please sign in again.');
      await deleteMessageTemplate(token, id);
      setTemplates((prev) => prev.filter((t) => t.id !== id));
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'Unable to delete template.');
    } finally {
      setBusyDeleteId(null);
    }
  };

  return (
    <section aria-labelledby={headingId} className="studio-card flex flex-col gap-5 p-4 sm:p-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <h2 id={headingId} className="font-admin-display text-lg font-semibold text-admin-gray-900">
            Message Templates
          </h2>
          <p className="text-sm text-admin-gray-600">
            Reusable WhatsApp drafts. Campaign templates must include{' '}
            <code className="rounded bg-admin-gray-100 px-1 text-xs">{'{{link}}'}</code> for opt-out.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          New template
        </button>
      </div>

      {isFormOpen && (
        <form
          onSubmit={(e) => void handleSave(e)}
          className="flex flex-col gap-4 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-4"
        >
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <label className={LABEL}>
              Template name
              <input
                type="text"
                maxLength={120}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Departure reminder"
                className={INPUT}
              />
            </label>
            <label className={LABEL}>
              Category
              <select
                value={kind}
                onChange={(e) => setKind(e.target.value as MessageTemplateKind)}
                className={INPUT}
              >
                {TEMPLATE_KINDS.map((k) => (
                  <option key={k} value={k}>
                    {TEMPLATE_KIND_LABELS[k]}
                  </option>
                ))}
              </select>
            </label>
            <label className={LABEL}>
              Language
              <select
                value={language}
                onChange={(e) => setLanguage(e.target.value as TemplateLanguage)}
                className={INPUT}
              >
                {(Object.keys(TEMPLATE_LANGUAGE_LABELS) as TemplateLanguage[]).map((l) => (
                  <option key={l} value={l}>
                    {TEMPLATE_LANGUAGE_LABELS[l]}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="flex flex-col gap-2">
            <span className="font-label text-label-sm font-semibold text-admin-gray-800">
              Insert placeholder
            </span>
            <div className="flex flex-wrap gap-2">
              {placeholdersForKind(kind).map((p) => (
                <button
                  key={p.key}
                  type="button"
                  onClick={() => insertPlaceholder(p.token)}
                  className="min-h-[44px] rounded-full border border-admin-gray-200 bg-white px-3 text-xs font-semibold text-admin-gray-800 hover:bg-admin-gray-100"
                >
                  {p.label} ({p.token})
                </button>
              ))}
            </div>
          </div>

          <label className={LABEL}>
            Message body ({body.length}/1000)
            <textarea
              ref={bodyRef}
              lang={language}
              maxLength={1000}
              rows={4}
              value={body}
              onChange={(e) => setBody(e.target.value)}
              placeholder={
                kind === 'CAMPAIGN'
                  ? 'Hi {{name}}, our winter treks are open. To stop these messages: {{link}}'
                  : 'Hi {{name}}, your trek {{trip}} starts on {{date}}.'
              }
              className="w-full rounded-xl border border-admin-gray-200 bg-white p-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30"
            />
          </label>

          {kind === 'CAMPAIGN' && !body.includes('{{link}}') && (
            <p className="text-sm font-medium text-amber-800">
              Campaign templates must include {'{{link}}'} so recipients can opt out.
            </p>
          )}

          <div className="rounded-xl border border-admin-gray-200 bg-white p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-admin-gray-500">
              Preview
            </p>
            <p lang={language} className="mt-1 whitespace-pre-wrap text-sm text-admin-gray-800">
              {previewText || 'Type a message above to preview it.'}
            </p>
          </div>

          <label className="studio-raw flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-800">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-5 w-5 accent-admin-green-700"
            />
            Active in message pickers
          </label>

          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              {saveError && (
                <p role="alert" className="text-sm font-medium text-error">
                  {saveError}
                </p>
              )}
            </div>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setIsFormOpen(false)}
                className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-4 text-sm font-semibold text-admin-gray-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSaving}
                className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-60"
              >
                {isSaving ? 'Saving…' : editingId ? 'Update template' : 'Create template'}
              </button>
            </div>
          </div>
        </form>
      )}

      {isLoading ? (
        <div aria-busy="true" className="h-32 animate-pulse rounded-xl bg-admin-gray-50" />
      ) : loadError ? (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-xl border border-error/40 bg-error-container/30 p-3">
          <p className="text-sm text-error">{loadError}</p>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white"
          >
            Retry
          </button>
        </div>
      ) : templates.length === 0 ? (
        <p className="text-sm text-admin-gray-500">No message templates yet. Create your first draft above.</p>
      ) : (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          {deleteError && (
            <p role="alert" className="text-sm font-medium text-error md:col-span-2">
              {deleteError}
            </p>
          )}
          {templates.map((tpl) => (
            <article
              key={tpl.id}
              className="flex flex-col justify-between gap-3 rounded-xl border border-admin-gray-200 bg-white p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <h3 className="font-semibold text-admin-gray-900">{tpl.name}</h3>
                  <span className="shrink-0 rounded-full bg-admin-gray-100 px-2.5 py-0.5 text-xs font-semibold text-admin-gray-700">
                    {TEMPLATE_KIND_LABELS[tpl.kind]}
                    {tpl.language === 'ml' ? ' · മലയാളം' : ''}
                  </span>
                </div>
                <p lang={tpl.language ?? 'en'} className="mt-2 whitespace-pre-wrap text-sm text-admin-gray-600">
                  {tpl.body}
                </p>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-admin-gray-100 pt-2">
                <span className="text-xs font-medium text-admin-gray-500">
                  {tpl.isActive ? 'Active' : 'Paused'}
                </span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    aria-label={`Edit ${tpl.name}`}
                    onClick={() => openEdit(tpl)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-200 px-3 text-xs font-semibold text-admin-gray-700"
                  >
                    <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    Edit
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete ${tpl.name}`}
                    disabled={busyDeleteId === tpl.id}
                    onClick={() => void handleDelete(tpl)}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-admin-gray-200 px-3 text-xs font-semibold text-error disabled:opacity-60"
                  >
                    <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Delete
                  </button>
                </div>
              </div>
            </article>
          ))}
        </div>
      )}
    </section>
  );
}

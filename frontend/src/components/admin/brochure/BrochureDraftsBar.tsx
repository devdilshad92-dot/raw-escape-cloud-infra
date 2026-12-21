import { FolderOpen, Save, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createBrochureDraft,
  deleteBrochureDraft,
  fetchBrochureDrafts,
  updateBrochureDraft,
} from '../../../services/brochureApi';
import type { AdminBrochureRequest, BrochureDraft } from '../../../types/brochure';

const BUTTON =
  'inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 text-sm font-medium text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-50';

const formatMoment = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

interface BrochureDraftsBarProps {
  tripId: string;
  /** null while the form has errors: a draft always reopens as a valid document. */
  request: AdminBrochureRequest | null;
  getToken: () => Promise<string | null>;
  current: BrochureDraft | null;
  isDirty: boolean;
  onOpen: (draft: BrochureDraft, preview?: BrochureDraft['config']) => void;
  onSaved: (draft: BrochureDraft) => void;
  onDeleted: () => void;
}

/** Save and reopen this trip's studio work, customer details included. */
export function BrochureDraftsBar({
  tripId,
  request,
  getToken,
  current,
  isDirty,
  onOpen,
  onSaved,
  onDeleted,
}: BrochureDraftsBarProps) {
  const [drafts, setDrafts] = useState<BrochureDraft[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const requireToken = useCallback(async () => {
    const token = await getToken();
    if (!token) throw new Error('Your session has ended. Sign in again.');
    return token;
  }, [getToken]);

  const load = useCallback(async () => {
    setIsLoading(true);
    try {
      setDrafts(await fetchBrochureDrafts(await requireToken(), tripId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load drafts.');
    } finally {
      setIsLoading(false);
    }
  }, [requireToken, tripId]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (task: (token: string) => Promise<string>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      setMessage(await task(await requireToken()));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Something went wrong. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  const saveNew = () => {
    const trimmed = name.trim();
    if (trimmed.length < 2) {
      setError('Enter a draft name (at least 2 characters).');
      return;
    }
    if (!request) return;
    void run(async (token) => {
      const saved = await createBrochureDraft(token, tripId, { name: trimmed, config: request });
      setDrafts((prev) => [saved, ...prev]);
      setName('');
      onSaved(saved);
      return `Saved "${saved.name}".`;
    });
  };

  const saveCurrent = () => {
    if (!request || !current) return;
    void run(async (token) => {
      const saved = await updateBrochureDraft(token, tripId, current.id, {
        name: current.name,
        config: request,
        version: current.version,
      });
      setDrafts((prev) => [saved, ...prev.filter((draft) => draft.id !== saved.id)]);
      onSaved(saved);
      return `Saved "${saved.name}".`;
    });
  };

  const open = (draft: BrochureDraft) => {
    if (isDirty && !window.confirm('Open this draft and lose the changes you have not saved?')) {
      return;
    }
    setError(null);
    onOpen(draft);
    setMessage(`Opened "${draft.name}".`);
  };

  const remove = (draft: BrochureDraft) => {
    if (!window.confirm(`Delete the draft "${draft.name}"?`)) return;
    void run(async (token) => {
      await deleteBrochureDraft(token, tripId, draft.id);
      setDrafts((prev) => prev.filter((item) => item.id !== draft.id));
      if (current?.id === draft.id) onDeleted();
      return `Deleted "${draft.name}".`;
    });
  };

  return (
    <fieldset className="flex flex-col gap-2.5 rounded-xl border border-admin-gray-200 bg-admin-gray-50/70 p-3">
      <legend className="px-1 text-xs font-semibold uppercase tracking-wide text-admin-gray-700">
        Drafts for this trip
      </legend>
      {current && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="min-w-0 text-sm text-admin-gray-900">
            Editing <strong>{current.name}</strong>
            {isDirty ? ' (changes not saved)' : ' (saved)'}
          </p>
          <button
            type="button"
            disabled={busy || !request || !isDirty}
            onClick={saveCurrent}
            className={BUTTON}
          >
            <Save className="h-4 w-4" aria-hidden="true" />
            Save changes
          </button>
        </div>
      )}
      {current && !!current.history?.length && (
        <details className="rounded-xl border border-admin-gray-200 p-3">
          <summary className="cursor-pointer text-sm font-semibold text-admin-gray-900">Version history</summary>
          <p className="my-2 text-xs text-admin-gray-600">
            Preview a previous version, then save changes to restore it. Trip content uses current CMS data.
          </p>
          {current.history.map(item => (
            <button type="button" key={item.version} className={BUTTON} disabled={busy}
              onClick={() => {
                if (isDirty && !window.confirm('Discard unsaved changes and preview this version?')) return;
                onOpen(current, item.config);
                setMessage(`Previewing version ${item.version}. Save changes to restore it.`);
              }}>
              Preview version {item.version} · {new Date(item.savedAt).toLocaleString('en-IN')}
            </button>
          ))}
        </details>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="text"
          maxLength={80}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Menon family, June"
          aria-label="New draft name"
          className="min-h-[44px] min-w-[150px] flex-1 rounded-lg border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
        />
        <button type="button" disabled={busy || !request} onClick={saveNew} className={BUTTON}>
          <Save className="h-4 w-4" aria-hidden="true" />
          Save as new draft
        </button>
      </div>
      {isLoading ? (
        <p className="text-xs text-admin-gray-500">Loading drafts…</p>
      ) : drafts.length === 0 ? (
        <p className="text-xs text-admin-gray-500">No drafts saved for this trip yet.</p>
      ) : (
        <ul className="flex max-h-56 flex-col gap-1.5 overflow-y-auto">
          {drafts.map((draft) => (
            <li
              key={draft.id}
              className="flex items-center gap-2 rounded-lg border border-admin-gray-200 bg-white p-2"
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-admin-gray-900">{draft.name}</p>
                <p className="text-[11px] tabular-nums text-admin-gray-500">
                  {formatMoment(draft.updatedAt)}
                  {draft.updatedByName ? ` · ${draft.updatedByName}` : ''}
                </p>
              </div>
              <button
                type="button"
                disabled={busy}
                aria-label={`Open draft ${draft.name}`}
                onClick={() => open(draft)}
                className={BUTTON}
              >
                <FolderOpen className="h-4 w-4" aria-hidden="true" />
                Open
              </button>
              <button
                type="button"
                disabled={busy}
                aria-label={`Delete draft ${draft.name}`}
                onClick={() => remove(draft)}
                className={`${BUTTON} min-w-[44px]`}
              >
                <Trash2 className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <p className="text-[11px] text-admin-gray-500">
        A draft keeps everything typed here, including the client&apos;s name and price. To send an
        official price, use Quotations.
      </p>
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
      {message && (
        <p role="status" className="text-xs text-admin-green-800">
          {message}
        </p>
      )}
    </fieldset>
  );
}

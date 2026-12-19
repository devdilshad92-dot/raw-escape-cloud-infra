import { ArrowRight, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import {
  createAdminRedirect,
  deleteAdminRedirect,
  fetchAdminRedirects,
  updateAdminRedirect,
} from '../../services/cmsDepthApi';
import type { RedirectItem } from '../../types/cmsDepth';
import { formatDateTimeIst } from '../../utils/batchLifecycle';
import { ADMIN_FIELD_INPUT, ADMIN_FIELD_LABEL } from './AdminFormPrimitives';

interface AdminRedirectsPanelProps {
  getToken: () => Promise<string | null>;
}

/**
 * URL redirect manager inside Website > Pages & Journal.
 */
export function AdminRedirectsPanel({ getToken }: AdminRedirectsPanelProps) {
  const [redirects, setRedirects] = useState<RedirectItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [fromPath, setFromPath] = useState('');
  const [toPath, setToPath] = useState('');
  const [permanent, setPermanent] = useState(true);
  const [isSaving, setIsSaving] = useState(false);

  const loadRedirects = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const list = await fetchAdminRedirects(token);
      setRedirects(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load redirects.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void loadRedirects();
  }, [loadRedirects]);

  const resetForm = () => {
    setEditingId(null);
    setFromPath('');
    setToPath('');
    setPermanent(true);
    setSaveError(null);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaveError(null);
    setStatusMessage(null);
    const trimmedFrom = fromPath.trim();
    const trimmedTo = toPath.trim();
    if (!trimmedFrom.startsWith('/') || !trimmedTo.startsWith('/')) {
      setSaveError('Both paths must start with "/".');
      return;
    }
    if (trimmedFrom === trimmedTo) {
      setSaveError('A redirect cannot point to itself.');
      return;
    }

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) return;
      if (editingId) {
        const updated = await updateAdminRedirect(token, editingId, {
          fromPath: trimmedFrom,
          toPath: trimmedTo,
          permanent,
        });
        setRedirects((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
        setStatusMessage(`Updated redirect ${updated.fromPath}.`);
      } else {
        const created = await createAdminRedirect(token, {
          fromPath: trimmedFrom,
          toPath: trimmedTo,
          permanent,
        });
        setRedirects((prev) => [created, ...prev]);
        setStatusMessage(`Created redirect ${created.fromPath}.`);
      }
      resetForm();
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to save redirect.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleDelete = async (item: RedirectItem) => {
    if (!window.confirm(`Delete redirect from "${item.fromPath}" to "${item.toPath}"?`)) return;
    setSaveError(null);
    setStatusMessage(null);
    try {
      const token = await getToken();
      if (!token) return;
      await deleteAdminRedirect(token, item.id);
      setRedirects((prev) => prev.filter((r) => r.id !== item.id));
      if (editingId === item.id) resetForm();
      setStatusMessage(`Deleted redirect ${item.fromPath}.`);
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Unable to delete redirect.');
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <form
        onSubmit={handleSubmit}
        className="rounded-2xl border border-admin-gray-200 bg-white p-4 sm:p-5 flex flex-col gap-4"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-admin-gray-900">
            {editingId ? 'Edit redirect' : 'Add redirect'}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="min-h-[44px] rounded-lg px-3 text-sm font-medium text-admin-gray-600 hover:bg-admin-gray-100"
            >
              Cancel edit
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className={ADMIN_FIELD_LABEL}>From path</span>
            <input
              type="text"
              required
              maxLength={300}
              value={fromPath}
              onChange={(e) => setFromPath(e.target.value)}
              placeholder="/old-trek-slug"
              className={`${ADMIN_FIELD_INPUT} min-h-[44px] font-mono text-base`}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className={ADMIN_FIELD_LABEL}>To path</span>
            <input
              type="text"
              required
              maxLength={300}
              value={toPath}
              onChange={(e) => setToPath(e.target.value)}
              placeholder="/destinations/new-trek-slug"
              className={`${ADMIN_FIELD_INPUT} min-h-[44px] font-mono text-base`}
            />
          </label>
        </div>

        <label className="studio-raw flex min-h-[44px] w-fit cursor-pointer items-center gap-2.5 text-sm text-admin-gray-800">
          <input
            type="checkbox"
            checked={permanent}
            onChange={(e) => setPermanent(e.target.checked)}
            className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-800"
          />
          <span>Permanent redirect (301)</span>
        </label>

        {saveError && (
          <p role="alert" className="text-sm text-red-700">
            {saveError}
          </p>
        )}
        {statusMessage && (
          <p role="status" className="text-sm text-admin-green-800">
            {statusMessage}
          </p>
        )}

        <div>
          <button
            type="submit"
            disabled={isSaving}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-admin-green-800 px-5 text-sm font-semibold text-white hover:bg-admin-green-900 disabled:opacity-50 sm:w-auto"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            {isSaving ? 'Saving...' : editingId ? 'Save redirect' : 'Create redirect'}
          </button>
        </div>
      </form>

      {isLoading ? (
        <div role="status" className="space-y-3">
          <div className="h-16 animate-pulse rounded-xl bg-admin-gray-100" />
          <div className="h-16 animate-pulse rounded-xl bg-admin-gray-100" />
        </div>
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="mb-3">{error}</p>
          <button
            type="button"
            onClick={() => void loadRedirects()}
            className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 text-sm font-medium"
          >
            Retry
          </button>
        </div>
      ) : redirects.length === 0 ? (
        <div className="rounded-xl border border-dashed border-admin-gray-300 p-8 text-center text-sm text-admin-gray-500">
          No redirects yet. Slugs renamed on trips or pages will also add redirects automatically.
        </div>
      ) : (
        <ul className="flex flex-col gap-2.5" aria-label="Configured redirects">
          {redirects.map((item) => (
            <li
              key={item.id}
              className="flex flex-col gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
            >
              <div className="min-w-0 space-y-1">
                <div className="flex flex-wrap items-center gap-1.5 font-mono text-sm text-admin-gray-900">
                  <span className="break-all font-medium">{item.fromPath}</span>
                  <ArrowRight className="h-3.5 w-3.5 shrink-0 text-admin-gray-400" aria-hidden="true" />
                  <span className="break-all text-admin-green-800">{item.toPath}</span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-admin-gray-500">
                  <span className="rounded-full border border-admin-gray-200 bg-admin-gray-50 px-2 py-0.5 font-medium text-admin-gray-700">
                    {item.permanent ? 'Permanent (301)' : 'Temporary (302)'}
                  </span>
                  <span>Added {formatDateTimeIst(item.createdAt)}</span>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setEditingId(item.id);
                    setFromPath(item.fromPath);
                    setToPath(item.toPath);
                    setPermanent(item.permanent);
                    setSaveError(null);
                  }}
                  aria-label={`Edit redirect ${item.fromPath}`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50"
                >
                  <Pencil className="h-4 w-4" aria-hidden="true" />
                  Edit
                </button>
                <button
                  type="button"
                  onClick={() => void handleDelete(item)}
                  aria-label={`Delete redirect ${item.fromPath}`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-red-200 bg-red-50 px-3 text-sm font-medium text-red-700 hover:bg-red-100"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  Delete
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

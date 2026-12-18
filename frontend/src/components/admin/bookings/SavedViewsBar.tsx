import { Bookmark, Check, Pencil, Trash2, X } from 'lucide-react';
import { useState, type FormEvent } from 'react';
import {
  MAX_SAVED_VIEWS,
  type SavedBookingView,
  type SavedBookingViewFilters,
} from '../../../utils/savedBookingViews';

interface SavedViewsBarProps {
  views: SavedBookingView[];
  currentFilters: SavedBookingViewFilters;
  onApply: (view: SavedBookingView) => void;
  onCreate: (name: string, filters: SavedBookingViewFilters) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
}

export function SavedViewsBar({
  views,
  currentFilters,
  onApply,
  onCreate,
  onRename,
  onDelete,
}: SavedViewsBarProps) {
  const [saveOpen, setSaveOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  const atLimit = views.length >= MAX_SAVED_VIEWS;

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = newName.trim();
    if (!trimmed || atLimit) return;
    onCreate(trimmed, currentFilters);
    setNewName('');
    setSaveOpen(false);
  };

  const handleRename = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = renameText.trim();
    if (!renamingId || !trimmed) return;
    onRename(renamingId, trimmed);
    setRenamingId(null);
    setRenameText('');
  };

  return (
    <div className="flex flex-col gap-2" aria-label="Saved booking views">
      <div className="flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] text-admin-gray-500">
          <Bookmark className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Saved views ({views.length}/{MAX_SAVED_VIEWS})</span>
        </span>

        {views.map((view) =>
          renamingId === view.id ? (
            <form
              key={view.id}
              onSubmit={handleRename}
              className="inline-flex items-center gap-1"
            >
              <input
                type="text"
                aria-label="Rename saved view"
                value={renameText}
                maxLength={40}
                onChange={(e) => setRenameText(e.target.value)}
                className="min-h-[44px] w-36 rounded-lg border border-admin-green-700 bg-white px-2.5 text-base md:text-sm"
              />
              <button
                type="submit"
                aria-label="Save view name"
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg bg-admin-green-700 text-white"
              >
                <Check className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label="Cancel rename"
                onClick={() => setRenamingId(null)}
                className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-300 bg-white text-admin-gray-700"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </form>
          ) : (
            <div
              key={view.id}
              className="inline-flex items-center overflow-hidden rounded-full border border-admin-gray-200 bg-white"
            >
              <button
                type="button"
                onClick={() => onApply(view)}
                className="min-h-[44px] md:min-h-[36px] px-3 text-xs font-semibold text-admin-gray-900 hover:bg-admin-green-50 hover:text-admin-green-800"
              >
                {view.name}
              </button>
              <button
                type="button"
                aria-label={`Rename ${view.name}`}
                onClick={() => {
                  setRenamingId(view.id);
                  setRenameText(view.name);
                }}
                className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[32px] items-center justify-center border-l border-admin-gray-200 text-admin-gray-500 hover:text-admin-gray-900"
              >
                <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                aria-label={`Delete ${view.name}`}
                onClick={() => onDelete(view.id)}
                className="inline-flex min-h-[44px] min-w-[44px] md:min-h-[36px] md:min-w-[32px] items-center justify-center border-l border-admin-gray-200 text-admin-gray-500 hover:text-rose-700"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          ),
        )}

        {!saveOpen && (
          <button
            type="button"
            disabled={atLimit}
            onClick={() => setSaveOpen(true)}
            className="min-h-[44px] md:min-h-[36px] rounded-full border border-dashed border-admin-green-700 px-3 text-xs font-semibold text-admin-green-800 hover:bg-admin-green-50 disabled:opacity-50"
          >
            {atLimit ? 'Max 10 views' : '+ Save current view'}
          </button>
        )}
      </div>

      {saveOpen && (
        <form onSubmit={handleSave} className="flex flex-wrap items-center gap-2">
          <input
            type="text"
            aria-label="Saved view name"
            required
            maxLength={40}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="View name (filters only, search text not saved)"
            className="min-h-[44px] flex-1 min-w-[200px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
          />
          <button
            type="submit"
            disabled={!newName.trim() || atLimit}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            Save view
          </button>
          <button
            type="button"
            onClick={() => {
              setSaveOpen(false);
              setNewName('');
            }}
            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-700"
          >
            Cancel
          </button>
        </form>
      )}
    </div>
  );
}

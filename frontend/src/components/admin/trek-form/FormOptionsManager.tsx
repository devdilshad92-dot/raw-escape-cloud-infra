import { ArrowDown, ArrowUp, Plus, Trash2, X } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import { replaceFormOptions } from '../../../services/trekFormApi';
import {
  FORM_OPTION_GROUPS,
  FORM_OPTION_GROUP_LABELS,
  MAX_FORM_OPTIONS_PER_GROUP,
  MAX_FORM_OPTION_LENGTH,
  type FormOptionGroup,
  type FormOptionItem,
} from '../../../types/trekForm';

export interface FormOptionsManagerProps {
  isOpen: boolean;
  initialGroup?: FormOptionGroup;
  groups: Partial<Record<FormOptionGroup, FormOptionItem[]>>;
  getToken: () => Promise<string | null>;
  /** True when the saved lists could not be loaded. */
  loadFailed?: boolean;
  onGroupSaved: (group: FormOptionGroup, items: FormOptionItem[]) => void;
  onClose: () => void;
}

interface EditableRow {
  rowKey: string;
  id?: string;
  label: string;
  isActive: boolean;
}

let rowSeq = 1;
const nextRowKey = () => `opt-row-${rowSeq++}`;

function toRows(items: FormOptionItem[] | undefined): EditableRow[] {
  return (items ?? []).map((item) => ({
    rowKey: item.id || nextRowKey(),
    id: item.id,
    label: item.label,
    isActive: item.isActive,
  }));
}

/**
 * Portal dialog for editing shared trek-form choice lists per group.
 * Rendered outside the trek `<form>` with submit events stopped at the portal root.
 */
export function FormOptionsManager({
  isOpen,
  initialGroup = 'MEAL',
  groups,
  getToken,
  loadFailed = false,
  onGroupSaved,
  onClose,
}: FormOptionsManagerProps) {
  const titleId = useId();
  const dialogRef = useRef<HTMLDivElement>(null);

  const [activeGroup, setActiveGroup] = useState<FormOptionGroup>(initialGroup);
  const [rows, setRows] = useState<EditableRow[]>(() => toRows(groups[initialGroup]));
  const [newLabel, setNewLabel] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const [dirty, setDirty] = useState(false);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      setActiveGroup(initialGroup);
      setRows(toRows(groups[initialGroup]));
      setNewLabel('');
      setError(null);
      setStatus(null);
      setDirty(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, initialGroup, groups]);

  // If options finished loading after the dialog opened, populate an untouched empty group.
  useEffect(() => {
    if (!isOpen || dirty || rows.length > 0) return;
    const loaded = groups[activeGroup];
    if (loaded && loaded.length > 0) {
      setRows(toRows(loaded));
    }
  }, [isOpen, dirty, rows.length, groups, activeGroup]);

  useFocusTrap(isOpen, dialogRef, onClose);

  if (!isOpen) return null;

  // Saving replaces the whole list, so it must never run before the saved list has loaded.
  const isLoaded = groups[activeGroup] !== undefined;

  const switchGroup = (group: FormOptionGroup) => {
    if (group === activeGroup) return;
    if (dirty) {
      setError('Save these choices before opening another list.');
      return;
    }
    setActiveGroup(group);
    setRows(toRows(groups[group]));
    setNewLabel('');
    setError(null);
    setStatus(null);
    setDirty(false);
  };

  const handleAdd = () => {
    const cleaned = newLabel.trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    if (cleaned.length > MAX_FORM_OPTION_LENGTH) {
      setError(`Labels must be ${MAX_FORM_OPTION_LENGTH} characters or fewer.`);
      return;
    }
    if (rows.length >= MAX_FORM_OPTIONS_PER_GROUP) {
      setError(`A list can have at most ${MAX_FORM_OPTIONS_PER_GROUP} choices.`);
      return;
    }
    if (rows.some((r) => r.label.trim().toLowerCase() === cleaned.toLowerCase())) {
      setError(`"${cleaned}" is already in this list.`);
      return;
    }
    setError(null);
    setStatus(null);
    setDirty(true);
    setRows((prev) => [...prev, { rowKey: nextRowKey(), label: cleaned, isActive: true }]);
    setNewLabel('');
  };

  const moveRow = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= rows.length) return;
    setRows((prev) => {
      const next = [...prev];
      const [moved] = next.splice(idx, 1);
      next.splice(target, 0, moved);
      return next;
    });
    setDirty(true);
    setStatus(null);
  };

  const handleSave = async () => {
    const cleanedItems = rows.map((r) => ({
      ...(r.id ? { id: r.id } : {}),
      label: r.label.trim().replace(/\s+/g, ' '),
      isActive: r.isActive,
    }));
    if (cleanedItems.some((item) => !item.label)) {
      setError('Every choice needs a label.');
      return;
    }
    if (cleanedItems.some((item) => item.label.length > MAX_FORM_OPTION_LENGTH)) {
      setError(`Labels must be ${MAX_FORM_OPTION_LENGTH} characters or fewer.`);
      return;
    }
    const seen = new Set<string>();
    for (const item of cleanedItems) {
      const key = item.label.toLowerCase();
      if (seen.has(key)) {
        setError(`Duplicate choice: "${item.label}".`);
        return;
      }
      seen.add(key);
    }

    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const saved = await replaceFormOptions(token, activeGroup, cleanedItems);
      setRows(toRows(saved));
      setDirty(false);
      onGroupSaved(activeGroup, saved);
      setStatus(`Saved ${FORM_OPTION_GROUP_LABELS[activeGroup]} choices.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save choices.');
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-admin-gray-900/40 backdrop-blur-sm sm:items-center sm:p-4"
      role="presentation"
      onClick={(e) => {
        e.stopPropagation();
        if (!dirty) onClose();
      }}
      onSubmit={(e) => {
        // Never allow submit events to bubble into an ancestor React form tree.
        e.stopPropagation();
      }}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl sm:max-w-2xl sm:rounded-2xl sm:border sm:border-admin-gray-200"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3.5 sm:px-6">
          <div className="min-w-0">
            <h2
              id={titleId}
              className="font-headline text-title-lg text-admin-gray-900"
            >
              Edit choices
            </h2>
            <p className="mt-0.5 text-sm text-admin-gray-600">
              Treks keep the words they already use.
            </p>
          </div>
          <button
            type="button"
            aria-label="Close choices editor"
            onClick={onClose}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>

        <div
          role="tablist"
          aria-label="Choice groups"
          className="flex shrink-0 gap-1 overflow-x-auto border-b border-admin-gray-200 px-4 py-2 sm:px-6"
        >
          {FORM_OPTION_GROUPS.map((grp) => {
            const active = grp === activeGroup;
            return (
              <button
                key={grp}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => switchGroup(grp)}
                className={`min-h-[44px] shrink-0 whitespace-nowrap rounded-lg px-3 font-label text-label-sm transition-colors ${
                  active
                    ? 'bg-admin-green-700 text-white'
                    : 'text-admin-gray-700 hover:bg-admin-gray-100'
                }`}
              >
                {FORM_OPTION_GROUP_LABELS[grp]}
              </button>
            );
          })}
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-4 py-4 sm:px-6">
          {error && (
            <p
              role="alert"
              className="rounded-xl border border-error/40 bg-error-container/40 px-3 py-2 text-sm text-error"
            >
              {error}
            </p>
          )}
          {status && (
            <p
              role="status"
              className="rounded-xl border border-admin-green-700/30 bg-admin-green-50 px-3 py-2 text-sm text-admin-green-800"
            >
              {status}
            </p>
          )}

          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              type="text"
              aria-label={`New ${FORM_OPTION_GROUP_LABELS[activeGroup]} choice`}
              maxLength={MAX_FORM_OPTION_LENGTH}
              value={newLabel}
              placeholder={`Add a ${FORM_OPTION_GROUP_LABELS[activeGroup].toLowerCase()} choice…`}
              onChange={(e) => setNewLabel(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  e.stopPropagation();
                  handleAdd();
                }
              }}
              className="studio-raw min-h-[44px] flex-1 rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
            />
            <button
              type="button"
              onClick={handleAdd}
              className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-900 hover:bg-admin-gray-100"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add
            </button>
          </div>

          {!isLoaded ? (
            <p role="status" className="rounded-xl border border-dashed border-admin-gray-200 px-4 py-6 text-center text-sm text-admin-gray-600">
              {loadFailed ? 'The saved choices could not be loaded. Close this and try again.' : 'Loading choices…'}
            </p>
          ) : rows.length === 0 ? (
            <p className="rounded-xl border border-dashed border-admin-gray-200 px-4 py-6 text-center text-sm text-admin-gray-500">
              No saved choices in this list yet.
            </p>
          ) : (
            <ul className="space-y-2">
              {rows.map((row, idx) => (
                <li
                  key={row.rowKey}
                  className={`flex flex-col gap-2 rounded-xl border p-2.5 sm:flex-row sm:items-center ${
                    row.isActive
                      ? 'border-admin-gray-200 bg-white'
                      : 'border-admin-gray-200 bg-admin-gray-50 opacity-80'
                  }`}
                >
                  <input
                    type="text"
                    aria-label={`${FORM_OPTION_GROUP_LABELS[activeGroup]} choice ${idx + 1}`}
                    maxLength={MAX_FORM_OPTION_LENGTH}
                    value={row.label}
                    onChange={(e) => {
                      const val = e.target.value;
                      setRows((prev) =>
                        prev.map((item, i) => (i === idx ? { ...item, label: val } : item)),
                      );
                      setDirty(true);
                      setStatus(null);
                    }}
                    className="studio-raw min-h-[44px] flex-1 rounded-lg border border-admin-gray-200 bg-white px-2.5 text-base md:text-sm text-admin-gray-900"
                  />
                  <div className="flex flex-wrap items-center gap-1.5">
                    <label className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-200 bg-white px-2.5 text-xs font-medium text-admin-gray-700">
                      <input
                        type="checkbox"
                        checked={row.isActive}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setRows((prev) =>
                            prev.map((item, i) =>
                              i === idx ? { ...item, isActive: checked } : item,
                            ),
                          );
                          setDirty(true);
                          setStatus(null);
                        }}
                      />
                      {row.isActive ? 'On' : 'Off'}
                    </label>
                    <button
                      type="button"
                      disabled={idx === 0}
                      onClick={() => moveRow(idx, -1)}
                      aria-label={`Move ${row.label || 'choice'} up`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 disabled:opacity-30"
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      disabled={idx === rows.length - 1}
                      onClick={() => moveRow(idx, 1)}
                      aria-label={`Move ${row.label || 'choice'} down`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100 disabled:opacity-30"
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRows((prev) => prev.filter((_, i) => i !== idx));
                        setDirty(true);
                        setStatus(null);
                      }}
                      aria-label={`Remove ${row.label || 'choice'}`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-lg border border-rose-200 bg-rose-50 text-rose-700 hover:bg-rose-100"
                    >
                      <Trash2 className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="flex flex-wrap items-center justify-end gap-2 border-t border-admin-gray-200 bg-white px-4 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] rounded-full border border-admin-gray-200 bg-white px-4 font-label text-label-md text-admin-gray-900"
          >
            {dirty ? 'Close without saving' : 'Close'}
          </button>
          <button
            type="button"
            disabled={busy || !isLoaded}
            onClick={() => void handleSave()}
            className="min-h-[44px] rounded-full bg-admin-green-700 px-5 font-label text-label-md text-white disabled:opacity-60"
          >
            {busy ? 'Saving…' : 'Save choices'}
          </button>
        </footer>
      </div>
    </div>,
    document.body,
  );
}

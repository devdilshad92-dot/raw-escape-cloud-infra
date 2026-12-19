import { ChevronLeft, ChevronRight, Plus, Search, Star, X } from 'lucide-react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { useFormOptionShortcuts } from '../../../hooks/useFormOptionShortcuts';
import {
  MAX_FORM_OPTION_LENGTH,
  type FormOptionGroup,
  type FormOptionItem,
} from '../../../types/trekForm';
import { hasMealsConflict } from '../../../utils/elevationProfile';

interface OrderedOption {
  label: string;
  group: 'favourites' | 'recents' | 'all';
  isFavourite: boolean;
}

function buildOrderedOptions(
  options: FormOptionItem[],
  favourites: string[],
  recents: string[],
  query: string,
  excludeLower?: Set<string>,
): OrderedOption[] {
  const activeLabels = options.filter((opt) => opt.isActive).map((opt) => opt.label);
  const q = query.trim().toLowerCase();
  const matches = (label: string) => {
    const lower = label.toLowerCase();
    if (excludeLower?.has(lower)) return false;
    return !q || lower.includes(q);
  };

  const seen = new Set<string>();
  const ordered: OrderedOption[] = [];

  const favLower = new Set(favourites.map((f) => f.toLowerCase()));
  const recLower = new Set(recents.map((r) => r.toLowerCase()));

  const pushUnique = (label: string, group: OrderedOption['group']) => {
    const lower = label.toLowerCase();
    if (seen.has(lower) || !matches(label)) return;
    seen.add(lower);
    ordered.push({ label, group, isFavourite: favLower.has(lower) });
  };

  const activeByLower = new Map(activeLabels.map((l) => [l.toLowerCase(), l]));

  for (const fav of favourites) {
    const canonical = activeByLower.get(fav.toLowerCase()) ?? fav;
    if (activeByLower.has(fav.toLowerCase())) pushUnique(canonical, 'favourites');
  }
  for (const rec of recents) {
    const canonical = activeByLower.get(rec.toLowerCase());
    if (canonical && recLower.has(rec.toLowerCase())) pushUnique(canonical, 'recents');
  }
  for (const label of activeLabels) {
    pushUnique(label, 'all');
  }
  return ordered;
}

export interface OptionMultiSelectProps {
  label: string;
  group: FormOptionGroup;
  value: string[];
  onChange: (next: string[]) => void;
  options: FormOptionItem[];
  optionsLoaded?: boolean;
  optionsError?: boolean;
  onRequestOptions?: () => void;
  onSaveGlobalOption?: (label: string) => Promise<FormOptionItem | null>;
  onOpenManager?: () => void;
  adminId?: string;
  maxItems?: number;
  maxLength?: number;
  placeholder?: string;
  helpText?: string;
  id?: string;
  disabled?: boolean;
}

/**
 * Accessible multi-select ARIA combobox with chips, reorder, custom values,
 * per-admin local favourites/recents, and optional global save.
 */
export function OptionMultiSelect({
  label,
  group,
  value,
  onChange,
  options,
  optionsError = false,
  onRequestOptions,
  onSaveGlobalOption,
  onOpenManager,
  adminId,
  maxItems = 8,
  maxLength = 60,
  placeholder = 'Search or add…',
  helpText,
  id,
  disabled = false,
}: OptionMultiSelectProps) {
  const generatedId = useId();
  const inputId = id ?? `${generatedId}-input`;
  const labelId = `${generatedId}-label`;
  const listboxId = `${generatedId}-listbox`;
  const helpId = `${generatedId}-help`;

  const { favourites, recents, toggleFavourite, addRecent } = useFormOptionShortcuts(
    group,
    adminId,
  );

  const [query, setQuery] = useState('');
  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [globalFeedback, setGlobalFeedback] = useState<string | null>(null);
  const [globalError, setGlobalError] = useState<string | null>(null);

  const wrapperRef = useRef<HTMLDivElement>(null);

  const selectedLower = useMemo(() => new Set(value.map((v) => v.toLowerCase())), [value]);
  const ordered = useMemo(
    () => buildOrderedOptions(options, favourites, recents, query, selectedLower),
    [options, favourites, recents, query, selectedLower],
  );

  const trimmedQuery = query.trim().replace(/\s+/g, ' ');
  const exactInActive = useMemo(
    () => options.some((o) => o.isActive && o.label.toLowerCase() === trimmedQuery.toLowerCase()),
    [options, trimmedQuery],
  );
  const exactSelected = trimmedQuery !== '' && selectedLower.has(trimmedQuery.toLowerCase());
  const canAddCustom =
    trimmedQuery.length > 0 &&
    trimmedQuery.length <= maxLength &&
    !exactSelected &&
    !ordered.some((o) => o.label.toLowerCase() === trimmedQuery.toLowerCase()) &&
    value.length < maxItems;
  const canSaveGlobal =
    Boolean(onSaveGlobalOption) &&
    trimmedQuery.length > 0 &&
    trimmedQuery.length <= Math.min(maxLength, MAX_FORM_OPTION_LENGTH) &&
    !exactInActive;

  // Register Escape on window in capture phase (like LocationPicker) so only the list closes.
  useEffect(() => {
    if (!isOpen) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !wrapperRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      setActiveIndex(-1);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isOpen]);

  const addValue = useCallback(
    (rawLabel: string) => {
      const cleaned = rawLabel.trim().replace(/\s+/g, ' ');
      if (!cleaned || cleaned.length > maxLength) return;
      if (value.some((v) => v.toLowerCase() === cleaned.toLowerCase())) return;
      if (value.length >= maxItems) return;
      onChange([...value, cleaned]);
      addRecent(cleaned);
      setQuery('');
      setActiveIndex(-1);
      setGlobalError(null);
    },
    [value, maxItems, maxLength, onChange, addRecent],
  );

  const removeValue = (idx: number) => {
    onChange(value.filter((_, i) => i !== idx));
  };

  const moveValue = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= value.length) return;
    const next = [...value];
    const [moved] = next.splice(idx, 1);
    next.splice(target, 0, moved);
    onChange(next);
  };

  const handleSaveGlobal = async () => {
    if (!onSaveGlobalOption || !canSaveGlobal || savingGlobal) return;
    setSavingGlobal(true);
    setGlobalError(null);
    setGlobalFeedback(null);
    try {
      const saved = await onSaveGlobalOption(trimmedQuery);
      const labelToAdd = saved?.label ?? trimmedQuery;
      if (value.length < maxItems && !selectedLower.has(labelToAdd.toLowerCase())) {
        onChange([...value, labelToAdd]);
        addRecent(labelToAdd);
      }
      setQuery('');
      setActiveIndex(-1);
      setGlobalFeedback(`Saved "${labelToAdd}" to the shared list.`);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Could not save choice.');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    onRequestOptions?.();
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        handleOpen();
        setActiveIndex(ordered.length > 0 ? 0 : -1);
      } else if (ordered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % ordered.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        handleOpen();
        setActiveIndex(ordered.length > 0 ? ordered.length - 1 : -1);
      } else if (ordered.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? ordered.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === 'Home' && isOpen && ordered.length > 0) {
      e.preventDefault();
      setActiveIndex(0);
      return;
    }
    if (e.key === 'End' && isOpen && ordered.length > 0) {
      e.preventDefault();
      setActiveIndex(ordered.length - 1);
      return;
    }
    if (e.key === 'Enter') {
      // Enter must NEVER submit the surrounding trek form.
      e.preventDefault();
      e.stopPropagation();
      if (isOpen && activeIndex >= 0 && activeIndex < ordered.length) {
        addValue(ordered[activeIndex].label);
      } else if (canAddCustom) {
        addValue(trimmedQuery);
      }
    }
  };

  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < ordered.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  const mealsConflict = group === 'MEAL' && hasMealsConflict(value);

  return (
    <div
      ref={wrapperRef}
      onBlur={(e) => {
        if (e.relatedTarget && !wrapperRef.current?.contains(e.relatedTarget)) {
          setIsOpen(false);
          setActiveIndex(-1);
        }
      }}
      className="flex w-full min-w-0 flex-col gap-1.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label
          id={labelId}
          htmlFor={inputId}
          className="font-label text-label-sm font-medium text-admin-gray-700"
        >
          {label}
        </label>
        {onOpenManager && (
          <button
            type="button"
            onClick={onOpenManager}
            className="min-h-[44px] px-1 font-label text-label-sm text-admin-green-700 hover:underline"
          >
            Edit choices
          </button>
        )}
      </div>

      {value.length > 0 && (
        <ul aria-label={`${label} selected`} className="flex flex-wrap gap-1.5">
          {value.map((chip, idx) => (
            <li
              key={`${chip.toLowerCase()}-${idx}`}
              className="inline-flex min-h-[44px] items-center gap-0.5 rounded-full border border-admin-gray-300 bg-admin-gray-50 pl-3 pr-1 text-sm text-admin-gray-900"
            >
              <span className="break-words pr-1 font-medium">{chip}</span>
              <button
                type="button"
                disabled={disabled || idx === 0}
                onClick={() => moveValue(idx, -1)}
                aria-label={`Move ${chip} left`}
                className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-full text-admin-gray-600 hover:bg-admin-gray-200 disabled:opacity-30"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={disabled || idx === value.length - 1}
                onClick={() => moveValue(idx, 1)}
                aria-label={`Move ${chip} right`}
                className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-full text-admin-gray-600 hover:bg-admin-gray-200 disabled:opacity-30"
              >
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => removeValue(idx)}
                aria-label={`Remove ${chip}`}
                className="inline-flex h-9 w-9 sm:h-8 sm:w-8 items-center justify-center rounded-full text-admin-gray-600 hover:bg-error-container hover:text-error disabled:opacity-30"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}

      <div className="relative w-full min-w-0">
        <div className="relative flex w-full items-center">
          <Search
            className="pointer-events-none absolute left-3 h-4 w-4 text-admin-gray-400"
            aria-hidden="true"
          />
          <input
            id={inputId}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={isOpen}
            aria-controls={listboxId}
            aria-activedescendant={activeOptionId}
            aria-describedby={helpText ? helpId : undefined}
            disabled={disabled}
            maxLength={maxLength}
            value={query}
            placeholder={value.length >= maxItems ? `Maximum ${maxItems} selected` : placeholder}
            onFocus={handleOpen}
            onChange={(e) => {
              setQuery(e.target.value);
              setGlobalFeedback(null);
              setGlobalError(null);
              if (!isOpen) handleOpen();
              setActiveIndex(-1);
            }}
            onKeyDown={handleKeyDown}
            className="studio-raw min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white pl-9 pr-3 text-base text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20 disabled:opacity-60"
          />
        </div>

        {isOpen && (
          <div className="absolute left-0 right-0 z-40 mt-1 max-h-64 w-full overflow-y-auto overflow-x-hidden rounded-xl border border-admin-gray-200 bg-white shadow-lg">
            {optionsError && (
              <p className="border-b border-admin-gray-100 px-3 py-2 text-xs text-admin-gray-600">
                Could not load shared choices. You can still type and add your own.
              </p>
            )}

            <ul id={listboxId} role="listbox" aria-labelledby={labelId} className="py-1">
              {ordered.map((opt, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={opt.label.toLowerCase()}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={isActive}
                    className={`flex min-h-[44px] items-center justify-between gap-2 px-3 py-1.5 text-sm ${
                      isActive
                        ? 'bg-admin-green-50 text-admin-gray-900'
                        : 'text-admin-gray-900 hover:bg-admin-gray-50'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={value.length >= maxItems}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => addValue(opt.label)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="flex min-h-[44px] flex-1 items-center gap-2 text-left disabled:opacity-50"
                    >
                      <span className="break-words">{opt.label}</span>
                      {opt.group === 'favourites' && (
                        <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-champagne-ink">
                          Fav
                        </span>
                      )}
                      {opt.group === 'recents' && (
                        <span className="font-mono text-[10px] uppercase tracking-[0.04em] text-admin-gray-500">
                          Recent
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-pressed={opt.isFavourite}
                      aria-label={
                        opt.isFavourite
                          ? `Remove ${opt.label} from favourites`
                          : `Add ${opt.label} to favourites`
                      }
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavourite(opt.label);
                      }}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-admin-gray-500 hover:bg-admin-gray-100"
                    >
                      <Star
                        className={`h-4 w-4 ${opt.isFavourite ? 'fill-amber-500 text-amber-500' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}

              {ordered.length === 0 && !canAddCustom && !optionsError && (
                <li className="px-3 py-2 text-sm text-admin-gray-500">
                  {trimmedQuery ? 'No matching choices.' : 'Type to search or add a custom choice.'}
                </li>
              )}
            </ul>

            {(canAddCustom || canSaveGlobal) && (
              <div className="flex flex-col gap-1 border-t border-admin-gray-100 p-2">
                {canAddCustom && (
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => addValue(trimmedQuery)}
                    className="flex min-h-[44px] w-full items-center gap-1.5 rounded-lg border border-dashed border-admin-gray-300 bg-admin-gray-50 px-3 text-left text-sm font-medium text-admin-gray-900 hover:border-admin-green-700"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Add &ldquo;{trimmedQuery}&rdquo;</span>
                  </button>
                )}
                {canSaveGlobal && (
                  <button
                    type="button"
                    disabled={savingGlobal}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => void handleSaveGlobal()}
                    className="flex min-h-[44px] w-full items-center gap-1.5 rounded-lg border border-admin-green-700/40 bg-admin-green-50 px-3 text-left text-sm font-semibold text-admin-green-800 hover:bg-admin-green-100 disabled:opacity-60"
                  >
                    <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>
                      {savingGlobal ? 'Saving…' : 'Save to the list for everyone'}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}

        {!isOpen && <ul id={listboxId} role="listbox" hidden className="hidden" />}
      </div>

      {globalFeedback && (
        <p role="status" className="text-xs text-admin-green-800">
          {globalFeedback}
        </p>
      )}
      {globalError && (
        <p role="alert" className="text-xs text-error">
          {globalError}
        </p>
      )}
      {mealsConflict && (
        <p
          role="status"
          className="rounded-lg border border-warning/40 bg-warning-container/60 px-2.5 py-1.5 text-xs text-on-warning-container"
        >
          &ldquo;No meals&rdquo; is selected alongside other meals. Double-check this day.
        </p>
      )}
      {helpText && (
        <p id={helpId} className="text-xs text-admin-gray-500">
          {helpText}
        </p>
      )}
    </div>
  );
}

export interface OptionSingleComboboxProps {
  label: string;
  hideLabel?: boolean;
  group: FormOptionGroup;
  value: string;
  onChange: (next: string) => void;
  options: FormOptionItem[];
  optionsError?: boolean;
  onRequestOptions?: () => void;
  onSaveGlobalOption?: (label: string) => Promise<FormOptionItem | null>;
  adminId?: string;
  maxLength?: number;
  placeholder?: string;
  required?: boolean;
  id?: string;
  className?: string;
  disabled?: boolean;
}

/**
 * Single-value accessible combobox with suggestions. Free text is always allowed
 * and current values not in the shared list are kept intact.
 */
export function OptionSingleCombobox({
  label,
  hideLabel = false,
  group,
  value,
  onChange,
  options,
  optionsError = false,
  onRequestOptions,
  onSaveGlobalOption,
  adminId,
  maxLength = 60,
  placeholder,
  required = false,
  id,
  className = '',
  disabled = false,
}: OptionSingleComboboxProps) {
  const generatedId = useId();
  const inputId = id ?? `${generatedId}-input`;
  const labelId = `${generatedId}-label`;
  const listboxId = `${generatedId}-listbox`;

  const { favourites, recents, toggleFavourite, addRecent } = useFormOptionShortcuts(
    group,
    adminId,
  );

  const [isOpen, setIsOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  /** Search only once something is typed; the saved value must not hide the other choices. */
  const [isTyping, setIsTyping] = useState(false);
  const [savingGlobal, setSavingGlobal] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const wrapperRef = useRef<HTMLDivElement>(null);

  const ordered = useMemo(
    () => buildOrderedOptions(options, favourites, recents, isTyping ? value : ''),
    [options, favourites, recents, value, isTyping],
  );

  const trimmedValue = value.trim().replace(/\s+/g, ' ');
  const exactInActive = useMemo(
    () => options.some((o) => o.isActive && o.label.toLowerCase() === trimmedValue.toLowerCase()),
    [options, trimmedValue],
  );
  const canSaveGlobal =
    Boolean(onSaveGlobalOption) &&
    trimmedValue.length > 0 &&
    trimmedValue.length <= MAX_FORM_OPTION_LENGTH &&
    !exactInActive;

  useEffect(() => {
    if (!isOpen) return undefined;
    const onEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || !wrapperRef.current?.contains(document.activeElement)) return;
      event.preventDefault();
      event.stopPropagation();
      setIsOpen(false);
      setActiveIndex(-1);
    };
    window.addEventListener('keydown', onEscape, true);
    return () => window.removeEventListener('keydown', onEscape, true);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapperRef.current?.contains(event.target as Node)) {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onPointerDown);
    return () => document.removeEventListener('mousedown', onPointerDown);
  }, [isOpen]);

  const handleOpen = () => {
    if (disabled) return;
    setIsOpen(true);
    setIsTyping(false);
    onRequestOptions?.();
  };

  const pick = (labelToPick: string) => {
    onChange(labelToPick);
    addRecent(labelToPick);
    setIsOpen(false);
    setActiveIndex(-1);
    setGlobalError(null);
  };

  const handleSaveGlobal = async () => {
    if (!onSaveGlobalOption || !canSaveGlobal || savingGlobal) return;
    setSavingGlobal(true);
    setGlobalError(null);
    try {
      const saved = await onSaveGlobalOption(trimmedValue);
      if (saved?.label) {
        onChange(saved.label);
        addRecent(saved.label);
      }
      setIsOpen(false);
    } catch (err) {
      setGlobalError(err instanceof Error ? err.message : 'Could not save choice.');
    } finally {
      setSavingGlobal(false);
    }
  };

  const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (disabled) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (!isOpen) {
        handleOpen();
        setActiveIndex(ordered.length > 0 ? 0 : -1);
      } else if (ordered.length > 0) {
        setActiveIndex((prev) => (prev + 1) % ordered.length);
      }
      return;
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!isOpen) {
        handleOpen();
        setActiveIndex(ordered.length > 0 ? ordered.length - 1 : -1);
      } else if (ordered.length > 0) {
        setActiveIndex((prev) => (prev <= 0 ? ordered.length - 1 : prev - 1));
      }
      return;
    }
    if (e.key === 'Enter' && isOpen) {
      e.preventDefault();
      e.stopPropagation();
      if (activeIndex >= 0 && activeIndex < ordered.length) {
        pick(ordered[activeIndex].label);
      } else {
        setIsOpen(false);
        setActiveIndex(-1);
      }
    }
  };

  const activeOptionId =
    isOpen && activeIndex >= 0 && activeIndex < ordered.length
      ? `${listboxId}-opt-${activeIndex}`
      : undefined;

  return (
    <div
      ref={wrapperRef}
      onBlur={(e) => {
        if (e.relatedTarget && !wrapperRef.current?.contains(e.relatedTarget)) {
          setIsOpen(false);
          setActiveIndex(-1);
        }
      }}
      className={`relative flex w-full min-w-0 flex-col gap-1 ${className}`.trim()}
    >
      <label
        id={labelId}
        htmlFor={inputId}
        className={hideLabel ? 'sr-only' : 'font-label text-label-sm text-admin-gray-500'}
      >
        {label}
      </label>
      <input
        id={inputId}
        type="text"
        role="combobox"
        aria-autocomplete="list"
        aria-expanded={isOpen}
        aria-controls={listboxId}
        aria-activedescendant={activeOptionId}
        required={required}
        disabled={disabled}
        maxLength={maxLength}
        value={value}
        placeholder={placeholder}
        onFocus={handleOpen}
        onChange={(e) => {
          onChange(e.target.value);
          setGlobalError(null);
          if (!isOpen) handleOpen();
          setIsTyping(true);
          setActiveIndex(-1);
        }}
        onKeyDown={handleKeyDown}
        className="studio-raw min-h-[44px] w-full rounded-md border border-admin-gray-200 bg-white px-2.5 text-base md:text-body-md text-admin-gray-900 placeholder:text-admin-gray-400 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-700/20 disabled:opacity-60"
      />
      {isOpen && (ordered.length > 0 || canSaveGlobal || optionsError) && (
        <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 w-full overflow-y-auto overflow-x-hidden rounded-xl border border-admin-gray-200 bg-white shadow-lg">
          {optionsError && (
            <p className="border-b border-admin-gray-100 px-3 py-2 text-xs text-admin-gray-600">
              Suggestions unavailable. Free text is still saved.
            </p>
          )}
          {ordered.length > 0 && (
            <ul id={listboxId} role="listbox" aria-labelledby={labelId} className="py-1">
              {ordered.map((opt, idx) => {
                const isActive = idx === activeIndex;
                return (
                  <li
                    key={opt.label.toLowerCase()}
                    id={`${listboxId}-opt-${idx}`}
                    role="option"
                    aria-selected={isActive || value.toLowerCase() === opt.label.toLowerCase()}
                    className={`flex min-h-[44px] items-center justify-between gap-2 px-3 py-1 text-sm ${
                      isActive ? 'bg-admin-green-50' : 'hover:bg-admin-gray-50'
                    }`}
                  >
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => pick(opt.label)}
                      onMouseEnter={() => setActiveIndex(idx)}
                      className="flex min-h-[44px] flex-1 items-center gap-2 text-left text-admin-gray-900"
                    >
                      <span className="break-words">{opt.label}</span>
                      {opt.group === 'favourites' && (
                        <span className="font-mono text-[10px] uppercase text-champagne-ink">
                          Fav
                        </span>
                      )}
                      {opt.group === 'recents' && (
                        <span className="font-mono text-[10px] uppercase text-admin-gray-500">
                          Recent
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      aria-pressed={opt.isFavourite}
                      aria-label={
                        opt.isFavourite
                          ? `Remove ${opt.label} from favourites`
                          : `Add ${opt.label} to favourites`
                      }
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                      }}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleFavourite(opt.label);
                      }}
                      className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-admin-gray-500 hover:bg-admin-gray-100"
                    >
                      <Star
                        className={`h-4 w-4 ${opt.isFavourite ? 'fill-amber-500 text-amber-500' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {canSaveGlobal && (
            <div className="border-t border-admin-gray-100 p-2">
              <button
                type="button"
                disabled={savingGlobal}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handleSaveGlobal()}
                className="flex min-h-[44px] w-full items-center gap-1.5 rounded-lg border border-admin-green-700/40 bg-admin-green-50 px-3 text-left text-sm font-semibold text-admin-green-800 hover:bg-admin-green-100 disabled:opacity-60"
              >
                <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{savingGlobal ? 'Saving…' : 'Save to the list for everyone'}</span>
              </button>
            </div>
          )}
        </div>
      )}
      {!isOpen && <ul id={listboxId} role="listbox" hidden className="hidden" />}
      {globalError && (
        <p role="alert" className="text-xs text-error">
          {globalError}
        </p>
      )}
    </div>
  );
}

import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { fetchOperationsSettings, updateOperationsSettings } from '../../../services/departuresApi';
import type { ChecklistItem, OperationsConfig } from '../../../types/departures';

interface OperationsSettingsEditorProps {
  getToken: () => Promise<string | null>;
  onSaved?: () => void;
  /** Only super admin may edit the expense approval threshold; ops sees it read-only and omits it on save. */
  canEditExpenseThreshold?: boolean;
}

const INPUT_CLASS =
  'min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900 focus:border-admin-green-700 focus:outline-none focus:ring-2 focus:ring-admin-green-600/30';

function slugifyKey(label: string, existingKeys: Set<string>): string {
  const base = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 34);
  const root = base.length >= 2 ? base : 'check_item';
  let candidate = root;
  let i = 2;
  while (existingKeys.has(candidate)) {
    candidate = `${root.slice(0, 36)}_${i}`;
    i += 1;
  }
  return candidate;
}

export function OperationsSettingsEditor({
  getToken,
  onSaved,
  canEditExpenseThreshold = false,
}: OperationsSettingsEditorProps) {
  const [config, setConfig] = useState<OperationsConfig | null>(null);
  const [thresholdInput, setThresholdInput] = useState('');
  const [newLabel, setNewLabel] = useState('');
  const [newMandatory, setNewMandatory] = useState(true);
  const [isLoading, setIsLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const loaded = await fetchOperationsSettings(token);
      setConfig(loaded);
      setThresholdInput(
        loaded.expenseApprovalThresholdInr != null
          ? String(loaded.expenseApprovalThresholdInr)
          : '',
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load settings.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken]);

  useEffect(() => {
    void load();
  }, [load]);

  if (isLoading) {
    return (
      <div
        aria-busy="true"
        aria-label="Loading operations settings"
        className="h-40 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
      />
    );
  }

  if (!config) {
    return (
      <div role="alert" className="studio-card flex items-center justify-between gap-3">
        <span className="text-sm text-danger-ink">{error ?? 'Settings unavailable.'}</span>
        <button
          type="button"
          onClick={() => void load()}
          className="min-h-[44px] rounded-lg border border-admin-gray-300 bg-white px-4 text-sm font-semibold"
        >
          Retry
        </button>
      </div>
    );
  }

  const updateItem = (index: number, patch: Partial<ChecklistItem>) => {
    setConfig((prev) => {
      if (!prev) return prev;
      const next = prev.checklist.map((item, idx) => (idx === index ? { ...item, ...patch } : item));
      return { ...prev, checklist: next };
    });
  };

  const moveItem = (index: number, delta: -1 | 1) => {
    setConfig((prev) => {
      if (!prev) return prev;
      const target = index + delta;
      if (target < 0 || target >= prev.checklist.length) return prev;
      const next = [...prev.checklist];
      const [moved] = next.splice(index, 1);
      next.splice(target, 0, moved);
      return { ...prev, checklist: next };
    });
  };

  const removeItem = (index: number) => {
    setConfig((prev) =>
      prev ? { ...prev, checklist: prev.checklist.filter((_, idx) => idx !== index) } : prev,
    );
  };

  const addItem = () => {
    const trimmed = newLabel.trim();
    if (trimmed.length < 2) {
      setError('Checklist item label must be at least 2 characters.');
      return;
    }
    setError(null);
    setConfig((prev) => {
      if (!prev) return prev;
      const existing = new Set(prev.checklist.map((c) => c.key));
      const key = slugifyKey(trimmed, existing);
      return {
        ...prev,
        checklist: [...prev.checklist, { key, label: trimmed, mandatory: newMandatory }],
      };
    });
    setNewLabel('');
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!config) return;
    setError(null);
    setNotice(null);
    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const { expenseApprovalThresholdInr: _ignored, ...rest } = config;
      void _ignored;
      let payload: OperationsConfig;
      if (canEditExpenseThreshold) {
        const trimmed = thresholdInput.trim();
        let parsedThreshold: number | null = null;
        if (trimmed !== '') {
          if (!/^\d+$/.test(trimmed)) {
            setError('Expense approval threshold must be a whole number in ₹, or empty for off.');
            setIsSaving(false);
            return;
          }
          parsedThreshold = Number.parseInt(trimmed, 10);
        }
        payload = { ...rest, expenseApprovalThresholdInr: parsedThreshold };
      } else {
        // Ops sees the threshold read-only and MUST omit it when saving.
        payload = rest;
      }
      const saved = await updateOperationsSettings(token, payload);
      setConfig(saved);
      setThresholdInput(
        saved.expenseApprovalThresholdInr != null
          ? String(saved.expenseApprovalThresholdInr)
          : '',
      );
      setNotice('Checklist and alert settings saved.');
      onSaved?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save settings.');
    } finally {
      setIsSaving(false);
    }
  };

  return (
    <form onSubmit={(e) => void handleSubmit(e)} className="studio-card flex flex-col gap-6">
      <div>
        <h3 className="font-admin-sans text-base font-semibold text-admin-gray-900">
          Checklist &amp; alert settings
        </h3>
        <p className="mt-1 text-sm text-admin-gray-500">
          Existing checklist keys stay unchanged so completed departures keep their history.
        </p>
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-error-container bg-error-container/30 px-4 py-2.5 text-sm text-danger-ink"
        >
          {error}
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="rounded-xl border border-admin-green-200 bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800"
        >
          {notice}
        </p>
      )}

      <div className="flex flex-col gap-3">
        <h4 className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-admin-gray-600">
          Checklist items ({config.checklist.length}/20)
        </h4>
        <ul className="flex flex-col gap-2">
          {config.checklist.map((item, idx) => (
            <li
              key={item.key}
              className="flex flex-col gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3 sm:flex-row sm:items-center"
            >
              <input
                type="text"
                aria-label={`Checklist label for ${item.key}`}
                value={item.label}
                minLength={2}
                maxLength={80}
                onChange={(e) => updateItem(idx, { label: e.target.value })}
                className={`${INPUT_CLASS} flex-1`}
              />
              <span className="font-mono text-[11px] text-admin-gray-500 shrink-0">{item.key}</span>
              <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-700 shrink-0">
                <input
                  type="checkbox"
                  checked={item.mandatory}
                  onChange={(e) => updateItem(idx, { mandatory: e.target.checked })}
                  className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-700"
                />
                Mandatory
              </label>
              <div className="flex items-center gap-1 shrink-0">
                <button
                  type="button"
                  aria-label={`Move ${item.label} up`}
                  disabled={idx === 0}
                  onClick={() => moveItem(idx, -1)}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 disabled:opacity-40"
                >
                  <ArrowUp className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Move ${item.label} down`}
                  disabled={idx === config.checklist.length - 1}
                  onClick={() => moveItem(idx, 1)}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-700 disabled:opacity-40"
                >
                  <ArrowDown className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  aria-label={`Remove ${item.label}`}
                  onClick={() => removeItem(idx)}
                  className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-danger-ink hover:bg-error-container/30"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </li>
          ))}
        </ul>

        <div className="flex flex-col gap-2 rounded-xl border border-dashed border-admin-gray-300 p-3 sm:flex-row sm:items-center">
          <input
            type="text"
            placeholder="New checklist item label…"
            value={newLabel}
            maxLength={80}
            onChange={(e) => setNewLabel(e.target.value)}
            className={`${INPUT_CLASS} flex-1`}
          />
          <label className="inline-flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-700">
            <input
              type="checkbox"
              checked={newMandatory}
              onChange={(e) => setNewMandatory(e.target.checked)}
              className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-700"
            />
            Mandatory
          </label>
          <button
            type="button"
            disabled={config.checklist.length >= 20}
            onClick={addItem}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-green-700 bg-white px-4 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-50 disabled:opacity-50"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Add</span>
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Default minimum seats
          <input
            type="number"
            min={1}
            max={500}
            value={config.defaultMinSeats ?? ''}
            onChange={(e) =>
              setConfig((prev) =>
                prev
                  ? {
                      ...prev,
                      defaultMinSeats: e.target.value ? Number.parseInt(e.target.value, 10) : null,
                    }
                  : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Leader alert days
          <input
            type="number"
            min={1}
            max={60}
            value={config.leaderAlertDays}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, leaderAlertDays: Number.parseInt(e.target.value, 10) || 1 } : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Readiness alert days
          <input
            type="number"
            min={1}
            max={60}
            value={config.readinessAlertDays}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, readinessAlertDays: Number.parseInt(e.target.value, 10) || 1 } : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Balance alert days
          <input
            type="number"
            min={1}
            max={60}
            value={config.balanceAlertDays}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, balanceAlertDays: Number.parseInt(e.target.value, 10) || 1 } : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Details alert days
          <input
            type="number"
            min={1}
            max={60}
            value={config.detailsAlertDays}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, detailsAlertDays: Number.parseInt(e.target.value, 10) || 1 } : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Min seats alert days
          <input
            type="number"
            min={1}
            max={60}
            value={config.minSeatsAlertDays}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, minSeatsAlertDays: Number.parseInt(e.target.value, 10) || 1 } : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <label className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          Stale lead alert (hours)
          <input
            type="number"
            min={1}
            max={336}
            value={config.leadStaleHours}
            onChange={(e) =>
              setConfig((prev) =>
                prev ? { ...prev, leadStaleHours: Number.parseInt(e.target.value, 10) || 1 } : prev,
              )
            }
            className={`${INPUT_CLASS} tabular-nums`}
          />
        </label>
        <div className="flex flex-col gap-1.5 text-sm font-semibold text-admin-gray-800">
          <label htmlFor="ops-expense-threshold">
            Expense approval threshold (₹)
          </label>
          {canEditExpenseThreshold ? (
            <input
              id="ops-expense-threshold"
              type="text"
              inputMode="numeric"
              placeholder="Off (empty)"
              value={thresholdInput}
              onChange={(e) => setThresholdInput(e.target.value)}
              className={`${INPUT_CLASS} tabular-nums`}
            />
          ) : (
            <div
              id="ops-expense-threshold"
              aria-readonly="true"
              className="flex min-h-[44px] items-center rounded-xl border border-admin-gray-200 bg-admin-gray-100 px-3 text-base font-normal text-admin-gray-700 tabular-nums"
            >
              {config.expenseApprovalThresholdInr != null
                ? `₹${config.expenseApprovalThresholdInr.toLocaleString('en-IN')}`
                : 'Off'}
            </div>
          )}
          <span className="text-xs font-normal text-admin-gray-500">
            {canEditExpenseThreshold
              ? 'Leave empty to turn approvals off. Non-finance expenses above this amount need finance approval.'
              : 'Only super admins can change this threshold.'}
          </span>
        </div>
      </div>

      <div>
        <button
          type="submit"
          disabled={isSaving}
          className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-6 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
        >
          {isSaving ? 'Saving…' : 'Save settings'}
        </button>
      </div>
    </form>
  );
}

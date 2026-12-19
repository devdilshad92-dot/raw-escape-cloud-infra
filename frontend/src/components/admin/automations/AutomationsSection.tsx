import { useCallback, useEffect, useRef, useState } from 'react';
import { Eye, Plus, RefreshCw, Trash2, X } from 'lucide-react';
import { useFocusTrap } from '../../../hooks/useFocusTrap';
import {
  createAutomationRule,
  deleteAutomationRule,
  dryRunAutomationRule,
  fetchAutomationMeta,
  fetchAutomationRules,
  fetchAutomationRuns,
  updateAutomationRule,
} from '../../../services/analyticsAutomationApi';
import { ApiError } from '../../../services/apiError';
import { fetchTaskAssignees } from '../../../services/productivityApi';
import type { TaskAssigneeOption } from '../../../types/productivity';
import type {
  AutomationAction,
  AutomationDryRunResponse,
  AutomationMeta,
  AutomationRule,
  AutomationRun,
  AutomationRunStatus,
  AutomationTrigger,
} from '../../../types/analyticsAutomation';
import {
  DEPARTURE_WIDE_TRIGGERS,
  RUN_STATUS_LABELS,
  STAFF_ROLE_LABELS,
  TASK_PRIORITY_LABELS,
  subjectLabel,
} from '../../../utils/analyticsLabels';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';
import {
  ADMIN_TABLE_TH,
  ADMIN_TABLE_THEAD_ROW,
  RT_TABLE,
  RT_TBODY,
  RT_TD,
  RT_TD_TITLE,
  RT_THEAD,
  RT_TR,
  RT_WRAP,
} from '../AdminFormPrimitives';

type TargetRole =
  'operations_manager' | 'finance_manager' | 'super_admin' | 'content_manager' | 'trek_leader';

interface AutomationsSectionProps {
  getToken: () => Promise<string | null>;
  canManage: boolean;
}

export function AutomationsSection({ getToken, canManage }: AutomationsSectionProps) {
  const [meta, setMeta] = useState<AutomationMeta | null>(null);
  const [rules, setRules] = useState<AutomationRule[]>([]);
  const [runs, setRuns] = useState<AutomationRun[]>([]);
  const [statusFilter, setStatusFilter] = useState<AutomationRunStatus | ''>('');

  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionErr, setActionErr] = useState<string | null>(null);
  const [actionMsg, setActionMsg] = useState<string | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  // Rule editor dialog
  const [isEditorOpen, setIsEditorOpen] = useState(false);
  const [editingRule, setEditingRule] = useState<AutomationRule | null>(null);
  const [name, setName] = useState('');
  const [trigger, setTrigger] = useState<AutomationTrigger>('LEAD_STALE');
  const [hoursStr, setHoursStr] = useState('24');
  const [daysStr, setDaysStr] = useState('3');
  const [action, setAction] = useState<AutomationAction>('CREATE_TASK');
  const [actionTitle, setActionTitle] = useState('');
  const [actionDetails, setActionDetails] = useState('');
  const [priority, setPriority] = useState<'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL'>('MEDIUM');
  const [targetRole, setTargetRole] = useState<TargetRole | ''>('operations_manager');
  const [assigneeId, setAssigneeId] = useState('');
  const [staff, setStaff] = useState<TaskAssigneeOption[]>([]);
  const [tag, setTag] = useState('');
  const [isActive, setIsActive] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Dry run dialog
  const [dryRunResult, setDryRunResult] = useState<AutomationDryRunResponse | null>(null);
  const [dryRunRuleName, setDryRunRuleName] = useState('');
  const [dryRunLoadingId, setDryRunLoadingId] = useState<string | null>(null);

  const editorRef = useRef<HTMLDivElement>(null);
  const dryRunRef = useRef<HTMLDivElement>(null);
  useFocusTrap(isEditorOpen, editorRef, () => setIsEditorOpen(false));
  useFocusTrap(dryRunResult !== null, dryRunRef, () => setDryRunResult(null));

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Your session expired. Please sign in again.');
        const [metaRes, rulesRes, runsRes] = await Promise.all([
          fetchAutomationMeta(token, signal),
          fetchAutomationRules(token, signal),
          fetchAutomationRuns(token, { status: statusFilter, limit: 100 }, signal),
        ]);
        if (signal?.aborted) return;
        setMeta(metaRes);
        setRules(rulesRes);
        setRuns(runsRes);
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof ApiError ? err.message : 'Unable to load automations.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, statusFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  useEffect(() => {
    if (!canManage) return undefined;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const list = await fetchTaskAssignees(token, controller.signal);
        if (!controller.signal.aborted) setStaff(list);
      } catch {
        // The picker keeps its "nobody" choice; rules can still target a role.
      }
    })();
    return () => controller.abort();
  }, [canManage, getToken]);

  const triggerLabel = (val: string) => meta?.triggers.find((t) => t.value === val)?.label ?? val;
  const actionLabel = (val: string) => meta?.actions.find((a) => a.value === val)?.label ?? val;

  const selectedTriggerMeta = meta?.triggers.find((t) => t.value === trigger);

  const openCreate = () => {
    setEditingRule(null);
    setName('');
    setTrigger('LEAD_STALE');
    setHoursStr('24');
    setDaysStr('3');
    setAction('CREATE_TASK');
    setActionTitle('');
    setActionDetails('');
    setPriority('MEDIUM');
    setTargetRole('operations_manager');
    setAssigneeId('');
    setTag('');
    setIsActive(false);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const openEdit = (rule: AutomationRule) => {
    setEditingRule(rule);
    setName(rule.name);
    setTrigger(rule.trigger);
    setHoursStr(String(rule.conditions.hours ?? 24));
    setDaysStr(String(rule.conditions.days ?? 3));
    setAction(rule.action);
    setActionTitle(rule.actionConfig.title ?? '');
    setActionDetails(rule.actionConfig.details ?? '');
    setPriority(rule.actionConfig.priority ?? 'MEDIUM');
    setTargetRole(
      rule.actionConfig.targetRole ??
        (rule.actionConfig.assigneeAdminId ? '' : 'operations_manager'),
    );
    setAssigneeId(rule.actionConfig.assigneeAdminId ?? '');
    setTag(rule.actionConfig.tag ?? '');
    setIsActive(rule.isActive);
    setFormError(null);
    setIsEditorOpen(true);
  };

  const handleSaveRule = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Rule name is required.');
      return;
    }

    const conditions: { hours?: number; days?: number } = {};
    if (selectedTriggerMeta?.conditionField === 'hours') {
      const h = Number(hoursStr);
      if (!Number.isInteger(h) || h < 1 || h > 720) {
        setFormError('Hours must be a whole number between 1 and 720.');
        return;
      }
      conditions.hours = h;
    } else if (selectedTriggerMeta?.conditionField === 'days') {
      const d = Number(daysStr);
      if (!Number.isInteger(d) || d < 0 || d > 90) {
        setFormError('Days must be a whole number between 0 and 90.');
        return;
      }
      conditions.days = d;
    }

    const actionConfig: Record<string, unknown> = {};
    if (action === 'CREATE_TASK') {
      if (!actionTitle.trim()) {
        setFormError('Task title is required.');
        return;
      }
      actionConfig.title = actionTitle.trim();
      if (actionDetails.trim()) actionConfig.details = actionDetails.trim();
      actionConfig.priority = priority;
      if (assigneeId) actionConfig.assigneeAdminId = assigneeId;
    } else if (action === 'NOTIFY_STAFF') {
      if (!actionTitle.trim()) {
        setFormError('Notification message is required.');
        return;
      }
      actionConfig.title = actionTitle.trim();
      if (!targetRole && !assigneeId) {
        setFormError('Choose a role or a person to notify.');
        return;
      }
      if (targetRole) actionConfig.targetRole = targetRole;
      if (assigneeId) actionConfig.assigneeAdminId = assigneeId;
    } else if (action === 'ADD_CUSTOMER_TAG') {
      if (DEPARTURE_WIDE_TRIGGERS.includes(trigger)) {
        setFormError('A customer tag needs a lead or booking trigger.');
        return;
      }
      if (!tag.trim()) {
        setFormError('Tag name is required.');
        return;
      }
      actionConfig.tag = tag.trim();
    }

    setIsSaving(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const payload = {
        name: trimmedName,
        trigger,
        conditions,
        action,
        actionConfig,
        isActive,
      };
      if (editingRule) {
        await updateAutomationRule(token, editingRule.id, payload);
        setActionMsg('Rule updated.');
      } else {
        await createAutomationRule(token, payload);
        setActionMsg('Rule created.');
      }
      setIsEditorOpen(false);
      await loadAll();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Unable to save rule.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggle = async (rule: AutomationRule) => {
    setTogglingId(rule.id);
    setActionErr(null);
    setActionMsg(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await updateAutomationRule(token, rule.id, { isActive: !rule.isActive });
      setActionMsg(`Rule "${rule.name}" ${!rule.isActive ? 'activated' : 'paused'}.`);
      await loadAll();
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : 'Unable to toggle rule.');
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (rule: AutomationRule) => {
    if (!window.confirm(`Delete automation rule "${rule.name}"?`)) return;
    setActionErr(null);
    setActionMsg(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      await deleteAutomationRule(token, rule.id);
      setActionMsg('Rule deleted.');
      await loadAll();
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : 'Unable to delete rule.');
    }
  };

  const handleDryRun = async (rule: AutomationRule) => {
    setDryRunLoadingId(rule.id);
    setActionErr(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired.');
      const res = await dryRunAutomationRule(token, rule.id);
      setDryRunRuleName(rule.name);
      setDryRunResult(res);
    } catch (err) {
      setActionErr(err instanceof ApiError ? err.message : 'Unable to preview rule.');
    } finally {
      setDryRunLoadingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      {/* Header & warning */}
      <section className="studio-card flex flex-col gap-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-label text-[11px] font-semibold uppercase tracking-[0.14em] text-admin-green-800">
              Internal Workflows
            </p>
            <h2 className="font-headline text-headline-md text-admin-gray-900">Automations</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => void loadAll()}
              disabled={isLoading}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50"
            >
              <RefreshCw className="h-4 w-4" aria-hidden />
              Refresh
            </button>
            {canManage && (
              <button
                type="button"
                onClick={openCreate}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white hover:bg-admin-green-800"
              >
                <Plus className="h-4 w-4" aria-hidden />
                New rule
              </button>
            )}
          </div>
        </div>

        <div
          role="note"
          className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900"
        >
          <strong>Scheduled worker required:</strong> Active rules run only while the scheduled
          worker is set up (
          <code className="font-mono text-xs">python -m app.workers.automations</code>, recommended{' '}
          {(meta?.recommendedInterval ?? 'every 5 to 10 minutes').toLowerCase()}).
          <span className="ml-1">
            Rules last checked:{' '}
            <strong>{meta?.lastRunAt ? formatDateTimeIst(meta.lastRunAt) : 'never'}</strong>
          </span>
        </div>

        {!canManage && (
          <p className="text-sm text-admin-gray-600">
            Read-only view for Operations Manager. Only a Super Admin can create, edit, or toggle
            automation rules.
          </p>
        )}

        {actionMsg && (
          <p role="status" className="rounded-xl bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
            {actionMsg}
          </p>
        )}
        {actionErr && (
          <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
            {actionErr}
          </p>
        )}
      </section>

      {isLoading && !meta ? (
        <div
          aria-busy="true"
          className="studio-card flex min-h-[160px] items-center justify-center text-sm text-admin-gray-500"
        >
          Loading automations…
        </div>
      ) : error ? (
        <div role="alert" className="studio-card flex flex-col items-start gap-3">
          <p className="text-sm text-rose-800">{error}</p>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white"
          >
            Retry
          </button>
        </div>
      ) : (
        <>
          {/* Rules list */}
          <section className="studio-card flex flex-col gap-3">
            <h3 className="font-headline text-lg text-admin-gray-900">Rules ({rules.length})</h3>
            {rules.length === 0 ? (
              <p className="text-sm text-admin-gray-500">No automation rules configured yet.</p>
            ) : (
              <ul className="flex flex-col gap-3">
                {rules.map((rule) => (
                  <li
                    key={rule.id}
                    className="flex flex-col gap-3 rounded-xl border border-admin-gray-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex flex-col gap-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium text-admin-gray-900">{rule.name}</span>
                        <span
                          className={`rounded-full px-2 py-0.5 text-xs font-medium ${
                            rule.isActive
                              ? 'bg-emerald-100 text-emerald-800'
                              : 'bg-admin-gray-100 text-admin-gray-700'
                          }`}
                        >
                          {rule.isActive ? 'Active' : 'Paused'}
                        </span>
                      </div>
                      <p className="text-sm text-admin-gray-600">
                        When <strong>{triggerLabel(rule.trigger)}</strong>
                        {rule.conditions.hours ? ` (${rule.conditions.hours}h)` : ''}
                        {rule.conditions.days !== undefined && rule.conditions.days !== null
                          ? ` (${rule.conditions.days}d)`
                          : ''}
                        {' → '}
                        <strong>{actionLabel(rule.action)}</strong>
                      </p>
                      {rule.isActive && (
                        <p className="text-xs text-admin-gray-500">
                          Last checked:{' '}
                          {rule.lastCheckedAt ? formatDateTimeIst(rule.lastCheckedAt) : 'not yet'}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                      {canManage && (
                        <button
                          type="button"
                          role="switch"
                          aria-checked={rule.isActive}
                          aria-label={`Toggle ${rule.name}`}
                          disabled={togglingId === rule.id}
                          onClick={() => void handleToggle(rule)}
                          className="min-h-[44px] rounded-xl border border-admin-gray-200 px-2.5 text-sm sm:px-3 font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50"
                        >
                          {rule.isActive ? 'Pause' : 'Activate'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={dryRunLoadingId === rule.id}
                        onClick={() => void handleDryRun(rule)}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-gray-200 px-2.5 text-sm sm:px-3 font-medium text-admin-gray-800 hover:bg-admin-gray-100 disabled:opacity-50"
                      >
                        <Eye className="h-4 w-4" aria-hidden />
                        Preview
                      </button>
                      {canManage && (
                        <>
                          <button
                            type="button"
                            onClick={() => openEdit(rule)}
                            className="min-h-[44px] rounded-xl border border-admin-gray-200 px-2.5 text-sm sm:px-3 font-medium text-admin-gray-800 hover:bg-admin-gray-100"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${rule.name}`}
                            onClick={() => void handleDelete(rule)}
                            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-rose-200 text-rose-700 hover:bg-rose-50"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden />
                          </button>
                        </>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          {/* Run history */}
          <section className="studio-card flex flex-col gap-3">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
              <h3 className="font-headline text-lg text-admin-gray-900">Run history</h3>
              <div className="flex items-center gap-2">
                <label htmlFor="run-status-filter" className="text-sm text-admin-gray-700">
                  Status
                </label>
                <select
                  id="run-status-filter"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value as AutomationRunStatus | '')}
                  className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
                >
                  <option value="">All</option>
                  <option value="DONE">Completed</option>
                  <option value="FAILED">Failed</option>
                  <option value="SKIPPED">Skipped</option>
                </select>
              </div>
            </div>

            {runs.length === 0 ? (
              <p className="text-sm text-admin-gray-500">No automation runs recorded yet.</p>
            ) : (
              <div className={RT_WRAP}>
                <table className={`${RT_TABLE} text-sm`}>
                  <thead className={RT_THEAD}>
                    <tr className={ADMIN_TABLE_THEAD_ROW}>
                      <th className={ADMIN_TABLE_TH}>Time (IST)</th>
                      <th className={ADMIN_TABLE_TH}>Rule</th>
                      <th className={ADMIN_TABLE_TH}>Subject</th>
                      <th className={ADMIN_TABLE_TH}>Status</th>
                      <th className={`${ADMIN_TABLE_TH} text-right`}>Attempts</th>
                      <th className={ADMIN_TABLE_TH}>Error</th>
                    </tr>
                  </thead>
                  <tbody className={RT_TBODY}>
                    {runs.map((run) => (
                      <tr key={run.id} className={RT_TR}>
                        <td className={`${RT_TD_TITLE} whitespace-nowrap font-medium`}>
                          {formatDateTimeIst(run.createdAt)}
                        </td>
                        <td data-label="Rule" className={RT_TD}>
                          {run.ruleName ?? 'Deleted rule'}
                        </td>
                        <td data-label="Subject" className={RT_TD}>
                          {subjectLabel(run.subjectType)} {run.subjectId.slice(0, 8)}
                        </td>
                        <td data-label="Status" className={RT_TD}>
                          {RUN_STATUS_LABELS[run.status] ?? run.status}
                        </td>
                        <td data-label="Attempts" className={`${RT_TD} tabular-nums md:text-right`}>
                          {run.attempts}
                        </td>
                        <td data-label="Error" className={`${RT_TD} text-rose-700`}>
                          {run.errorCode ?? '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {/* Create / Edit Rule Dialog */}
      {isEditorOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setIsEditorOpen(false)}
        >
          <div
            ref={editorRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="rule-editor-title"
            className="flex max-h-[90vh] w-full max-w-lg flex-col gap-4 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 id="rule-editor-title" className="font-headline text-xl text-admin-gray-900">
                {editingRule ? 'Edit rule' : 'New automation rule'}
              </h3>
              <button
                type="button"
                aria-label="Close"
                onClick={() => setIsEditorOpen(false)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-admin-gray-100"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveRule(e)} className="flex flex-col gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="rule-name" className="text-sm font-medium text-admin-gray-700">
                  Rule name
                </label>
                <input
                  id="rule-name"
                  type="text"
                  maxLength={120}
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-200 px-3 text-base"
                />
              </div>

              <div className="flex flex-col gap-1">
                <label htmlFor="rule-trigger" className="text-sm font-medium text-admin-gray-700">
                  Trigger
                </label>
                <select
                  id="rule-trigger"
                  value={trigger}
                  onChange={(e) => setTrigger(e.target.value as AutomationTrigger)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
                >
                  {(meta?.triggers ?? []).map((t) => (
                    <option key={t.value} value={t.value}>
                      {t.label}
                    </option>
                  ))}
                </select>
                {selectedTriggerMeta?.description && (
                  <p className="text-xs text-admin-gray-500">{selectedTriggerMeta.description}</p>
                )}
              </div>

              {selectedTriggerMeta?.conditionField === 'hours' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="rule-hours" className="text-sm font-medium text-admin-gray-700">
                    Hours without update (1–720)
                  </label>
                  <input
                    id="rule-hours"
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={720}
                    value={hoursStr}
                    onChange={(e) => setHoursStr(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-3 text-base"
                  />
                </div>
              )}

              {selectedTriggerMeta?.conditionField === 'days' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="rule-days" className="text-sm font-medium text-admin-gray-700">
                    Days before departure (0–90)
                  </label>
                  <input
                    id="rule-days"
                    type="number"
                    inputMode="numeric"
                    min={0}
                    max={90}
                    value={daysStr}
                    onChange={(e) => setDaysStr(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-3 text-base"
                  />
                </div>
              )}

              <div className="flex flex-col gap-1">
                <label htmlFor="rule-action" className="text-sm font-medium text-admin-gray-700">
                  Action (safe internal actions only)
                </label>
                <select
                  id="rule-action"
                  value={action}
                  onChange={(e) => setAction(e.target.value as AutomationAction)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
                >
                  {(meta?.actions ?? []).map((a) => (
                    <option
                      key={a.value}
                      value={a.value}
                      disabled={
                        a.value === 'ADD_CUSTOMER_TAG' && DEPARTURE_WIDE_TRIGGERS.includes(trigger)
                      }
                    >
                      {a.label}
                    </option>
                  ))}
                </select>
              </div>

              {(action === 'CREATE_TASK' || action === 'NOTIFY_STAFF') && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="rule-title" className="text-sm font-medium text-admin-gray-700">
                    {action === 'CREATE_TASK' ? 'Task title' : 'Notification message'}
                  </label>
                  <input
                    id="rule-title"
                    type="text"
                    maxLength={160}
                    value={actionTitle}
                    onChange={(e) => setActionTitle(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-3 text-base"
                  />
                </div>
              )}

              {action === 'CREATE_TASK' && (
                <>
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="rule-details"
                      className="text-sm font-medium text-admin-gray-700"
                    >
                      Task details (optional)
                    </label>
                    <textarea
                      id="rule-details"
                      maxLength={1000}
                      rows={2}
                      value={actionDetails}
                      onChange={(e) => setActionDetails(e.target.value)}
                      className="rounded-xl border border-admin-gray-200 px-3 py-2 text-base"
                    />
                  </div>
                  <div className="flex flex-col gap-1">
                    <label
                      htmlFor="rule-priority"
                      className="text-sm font-medium text-admin-gray-700"
                    >
                      Priority
                    </label>
                    <select
                      id="rule-priority"
                      value={priority}
                      onChange={(e) =>
                        setPriority(e.target.value as 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL')
                      }
                      className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
                    >
                      {Object.entries(TASK_PRIORITY_LABELS).map(([k, label]) => (
                        <option key={k} value={k}>
                          {label}
                        </option>
                      ))}
                    </select>
                  </div>
                </>
              )}

              {action === 'NOTIFY_STAFF' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="rule-role" className="text-sm font-medium text-admin-gray-700">
                    Notify role
                  </label>
                  <select
                    id="rule-role"
                    value={targetRole}
                    onChange={(e) => setTargetRole(e.target.value as TargetRole | '')}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
                  >
                    <option value="">No role, one person only</option>
                    {Object.entries(STAFF_ROLE_LABELS).map(([k, label]) => (
                      <option key={k} value={k}>
                        {label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {(action === 'CREATE_TASK' || action === 'NOTIFY_STAFF') && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="rule-person" className="text-sm font-medium text-admin-gray-700">
                    {action === 'CREATE_TASK' ? 'Assign to (optional)' : 'Also notify (optional)'}
                  </label>
                  <select
                    id="rule-person"
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 bg-white px-3 text-base"
                  >
                    <option value="">Nobody</option>
                    {assigneeId && !staff.some((person) => person.id === assigneeId) && (
                      <option value={assigneeId}>Current person (not in the active list)</option>
                    )}
                    {staff.map((person) => (
                      <option key={person.id} value={person.id}>
                        {person.fullName}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {action === 'ADD_CUSTOMER_TAG' && (
                <div className="flex flex-col gap-1">
                  <label htmlFor="rule-tag" className="text-sm font-medium text-admin-gray-700">
                    Customer tag
                  </label>
                  <input
                    id="rule-tag"
                    type="text"
                    maxLength={24}
                    value={tag}
                    onChange={(e) => setTag(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-200 px-3 text-base"
                  />
                </div>
              )}

              <label className="studio-raw flex min-h-[44px] items-center gap-2 text-sm text-admin-gray-800">
                <input
                  type="checkbox"
                  checked={isActive}
                  onChange={(e) => setIsActive(e.target.checked)}
                  className="h-4 w-4"
                />
                Active (off by default when creating a new rule)
              </label>

              {formError && (
                <p role="alert" className="rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-800">
                  {formError}
                </p>
              )}

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsEditorOpen(false)}
                  className="min-h-[44px] rounded-xl border border-admin-gray-200 px-4 text-sm font-medium text-admin-gray-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSaving}
                  className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-medium text-white disabled:opacity-50"
                >
                  {isSaving ? 'Saving…' : editingRule ? 'Save changes' : 'Create rule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dry Run Preview Dialog */}
      {dryRunResult && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setDryRunResult(null)}
        >
          <div
            ref={dryRunRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dry-run-title"
            className="flex max-h-[85vh] w-full max-w-lg flex-col gap-3 overflow-y-auto rounded-2xl bg-white p-5 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 id="dry-run-title" className="font-headline text-xl text-admin-gray-900">
                Dry-run preview: {dryRunRuleName}
              </h3>
              <button
                type="button"
                aria-label="Close preview"
                onClick={() => setDryRunResult(null)}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl hover:bg-admin-gray-100"
              >
                <X className="h-5 w-5" aria-hidden />
              </button>
            </div>
            <p className="text-sm text-admin-gray-600">
              {dryRunResult.count >= 200 ? 'At least ' : ''}
              {dryRunResult.count} waiting for this rule right now. Nothing was changed.
            </p>
            {dryRunResult.subjects.length === 0 ? (
              <p className="py-4 text-sm text-admin-gray-500">Nothing currently matches.</p>
            ) : (
              <ul className="flex flex-col gap-2">
                {dryRunResult.subjects.map((sub) => (
                  <li
                    key={sub.dedupeKey}
                    className="rounded-xl border border-admin-gray-200 px-3 py-2 text-sm text-admin-gray-800"
                  >
                    <p className="font-medium">{sub.label}</p>
                    <p className="font-mono text-xs text-admin-gray-500">
                      {subjectLabel(sub.subjectType)} · {sub.subjectId.slice(0, 8)}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

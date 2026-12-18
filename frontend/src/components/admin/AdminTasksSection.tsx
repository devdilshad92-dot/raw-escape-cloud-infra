import { CheckCircle2, Circle, ExternalLink, Pencil, Plus, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  createStaffTask,
  deleteStaffTask,
  fetchStaffTasks,
  fetchTaskAssignees,
  updateStaffTask,
} from '../../services/productivityApi';
import type { AdminBatch } from '../../types/admin';
import type {
  StaffTask,
  TaskAssigneeOption,
  TaskPriority,
  TaskStatus,
} from '../../types/productivity';
import { formatIsoDate, todayIst } from '../../utils/batchLifecycle';

interface AdminTasksSectionProps {
  currentAdminId: string;
  canManageAllTasks: boolean;
  batches: AdminBatch[];
  getToken: () => Promise<string | null>;
  onOpenDeparture?: (batchId: string) => void;
}

const PRIORITIES: TaskPriority[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const PRIORITY_LABELS: Record<TaskPriority, string> = {
  LOW: 'Low',
  MEDIUM: 'Medium',
  HIGH: 'High',
  CRITICAL: 'Critical',
};
const STATUS_LABELS: Record<TaskStatus, string> = {
  OPEN: 'Open',
  IN_PROGRESS: 'In progress',
  DONE: 'Done',
};

function priorityBadgeClass(priority: TaskPriority): string {
  switch (priority) {
    case 'CRITICAL':
      return 'border-rose-300 bg-rose-50 text-rose-800';
    case 'HIGH':
      return 'border-amber-300 bg-amber-50 text-amber-800';
    case 'MEDIUM':
      return 'border-admin-gray-300 bg-admin-gray-50 text-admin-gray-700';
    case 'LOW':
      return 'border-admin-gray-200 bg-white text-admin-gray-500';
  }
}

export function AdminTasksSection({
  currentAdminId,
  canManageAllTasks,
  batches,
  getToken,
  onOpenDeparture,
}: AdminTasksSectionProps) {
  const [scope, setScope] = useState<'mine' | 'all'>('mine');
  const [statusFilter, setStatusFilter] = useState<'open' | 'done'>('open');
  const [tasks, setTasks] = useState<StaffTask[]>([]);
  const [assignees, setAssignees] = useState<TaskAssigneeOption[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  // Create / edit form state
  const [formOpen, setFormOpen] = useState(false);
  const [editingTask, setEditingTask] = useState<StaffTask | null>(null);
  const [title, setTitle] = useState('');
  const [details, setDetails] = useState('');
  const [priority, setPriority] = useState<TaskPriority>('MEDIUM');
  const [statusValue, setStatusValue] = useState<TaskStatus>('OPEN');
  const [dueDate, setDueDate] = useState('');
  const [assigneeId, setAssigneeId] = useState('');
  const [batchId, setBatchId] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const today = todayIst();
  const batchesById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);

  const loadTasks = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired.');
        const effectiveScope = canManageAllTasks ? scope : 'mine';
        const rows = await fetchStaffTasks(
          token,
          { scope: effectiveScope, status: statusFilter },
          signal,
        );
        setTasks(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load tasks.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [getToken, canManageAllTasks, scope, statusFilter],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadTasks(controller.signal);
    return () => controller.abort();
  }, [loadTasks]);

  useEffect(() => {
    if (!canManageAllTasks) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const token = await getToken();
        if (!token) return;
        const rows = await fetchTaskAssignees(token, controller.signal);
        if (Array.isArray(rows)) setAssignees(rows);
      } catch {
        // Optional dropdown data.
      }
    })();
    return () => controller.abort();
  }, [canManageAllTasks, getToken]);

  // The form sits above the list, so bring it into view when opened from a task further down.
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (formOpen) formRef.current?.scrollIntoView?.({ block: 'center' });
  }, [formOpen, editingTask]);

  const openCreateForm = () => {
    setEditingTask(null);
    setTitle('');
    setDetails('');
    setPriority('MEDIUM');
    setStatusValue('OPEN');
    setDueDate('');
    setAssigneeId('');
    setBatchId('');
    setError(null);
    setFormOpen(true);
  };

  const openEditForm = (task: StaffTask) => {
    setEditingTask(task);
    setTitle(task.title);
    setDetails(task.details ?? '');
    setPriority(task.priority);
    setStatusValue(task.status);
    setDueDate(task.dueDate ?? '');
    setAssigneeId(task.assigneeAdminId ?? '');
    setBatchId(task.batchId ?? '');
    setError(null);
    setFormOpen(true);
  };

  const closeForm = () => {
    setFormOpen(false);
    setEditingTask(null);
  };

  const canEditAllFields = (task: StaffTask | null) =>
    !task || canManageAllTasks || task.createdByAdminId === currentAdminId;

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!title.trim()) return;
    setIsSaving(true);
    setError(null);
    setFeedback(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      if (editingTask) {
        const fullEdit = canEditAllFields(editingTask);
        await updateStaffTask(
          token,
          editingTask.id,
          fullEdit
            ? {
                title: title.trim(),
                details: details.trim() || null,
                priority,
                status: statusValue,
                dueDate: dueDate || null,
                ...(canManageAllTasks ? { assigneeAdminId: assigneeId || null } : {}),
              }
            : { status: statusValue },
        );
        setFeedback('Task updated.');
      } else {
        await createStaffTask(token, {
          title: title.trim(),
          details: details.trim() || null,
          priority,
          dueDate: dueDate || null,
          ...(canManageAllTasks && assigneeId ? { assigneeAdminId: assigneeId } : {}),
          ...(batchId ? { batchId } : {}),
        });
        setFeedback('Task created.');
      }
      closeForm();
      await loadTasks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save task.');
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleDone = async (task: StaffTask) => {
    setBusyId(task.id);
    setError(null);
    setFeedback(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const nextStatus: TaskStatus = task.status === 'DONE' ? 'OPEN' : 'DONE';
      await updateStaffTask(token, task.id, { status: nextStatus });
      setFeedback(nextStatus === 'DONE' ? 'Task marked done.' : 'Task reopened.');
      await loadTasks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to update task.');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (task: StaffTask) => {
    if (!window.confirm(`Delete task "${task.title}"?`)) return;
    setBusyId(task.id);
    setError(null);
    setFeedback(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      await deleteStaffTask(token, task.id);
      setFeedback('Task deleted.');
      if (editingTask?.id === task.id) closeForm();
      await loadTasks();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to delete task.');
    } finally {
      setBusyId(null);
    }
  };

  const fullEdit = canEditAllFields(editingTask);

  return (
    <section aria-labelledby="tasks-heading" className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 id="tasks-heading" className="font-admin-display text-[22px] leading-7 font-bold text-admin-gray-900">
            Tasks
          </h2>
          <p className="text-sm text-admin-gray-500">
            Track follow-ups, checklists, and handovers linked to departures.
          </p>
        </div>
        <button
          type="button"
          onClick={openCreateForm}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800"
        >
          <Plus className="h-4 w-4" aria-hidden="true" />
          <span>New task</span>
        </button>
      </div>

      {/* Filters */}
      <div className="flex flex-wrap items-center gap-2">
        {canManageAllTasks && (
          <div role="tablist" aria-label="Task scope" className="flex rounded-full border border-admin-gray-200 bg-white p-1">
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'mine'}
              onClick={() => setScope('mine')}
              className={`min-h-[44px] md:min-h-[36px] rounded-full px-4 text-xs font-semibold ${
                scope === 'mine' ? 'bg-admin-green-700 text-white' : 'text-admin-gray-700'
              }`}
            >
              My tasks
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === 'all'}
              onClick={() => setScope('all')}
              className={`min-h-[44px] md:min-h-[36px] rounded-full px-4 text-xs font-semibold ${
                scope === 'all' ? 'bg-admin-green-700 text-white' : 'text-admin-gray-700'
              }`}
            >
              All
            </button>
          </div>
        )}

        <div role="tablist" aria-label="Task status" className="flex rounded-full border border-admin-gray-200 bg-white p-1">
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'open'}
            onClick={() => setStatusFilter('open')}
            className={`min-h-[44px] md:min-h-[36px] rounded-full px-4 text-xs font-semibold ${
              statusFilter === 'open' ? 'bg-admin-green-700 text-white' : 'text-admin-gray-700'
            }`}
          >
            Open
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={statusFilter === 'done'}
            onClick={() => setStatusFilter('done')}
            className={`min-h-[44px] md:min-h-[36px] rounded-full px-4 text-xs font-semibold ${
              statusFilter === 'done' ? 'bg-admin-green-700 text-white' : 'text-admin-gray-700'
            }`}
          >
            Done
          </button>
        </div>
      </div>

      {feedback && (
        <p role="status" className="rounded-xl bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800">
          {feedback}
        </p>
      )}
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-rose-50 px-4 py-2.5 text-sm text-rose-800"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadTasks()}
            className="min-h-[44px] rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {/* Create / Edit form */}
      {formOpen && (
        <form
          ref={formRef}
          onSubmit={(e) => void handleSubmit(e)}
          aria-label={editingTask ? 'Edit task' : 'Create task'}
          className="studio-card space-y-3"
        >
          <h3 className="text-base font-semibold text-admin-gray-900">
            {editingTask ? 'Edit task' : 'New task'}
          </h3>
          {fullEdit && (
            <>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-admin-gray-700">Title</span>
                <input
                  type="text"
                  required
                  maxLength={160}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="e.g. Confirm forest permit list"
                  className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-admin-gray-700">
                  Details (optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={4000}
                  value={details}
                  onChange={(e) => setDetails(e.target.value)}
                  className="rounded-xl border border-admin-gray-300 bg-white px-3 py-2 text-base"
                />
              </label>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-admin-gray-700">Priority</span>
                  <select
                    value={priority}
                    onChange={(e) => setPriority(e.target.value as TaskPriority)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                  >
                    {PRIORITIES.map((p) => (
                      <option key={p} value={p}>
                        {PRIORITY_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-admin-gray-700">
                    Due date (optional)
                  </span>
                  <input
                    type="date"
                    value={dueDate}
                    onChange={(e) => setDueDate(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base font-mono"
                  />
                </label>
              </div>
              {canManageAllTasks && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-admin-gray-700">Assignee</span>
                  <select
                    value={assigneeId}
                    onChange={(e) => setAssigneeId(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                  >
                    <option value="">{editingTask ? 'Unassigned' : 'Assign to me'}</option>
                    {assignees.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.fullName} ({a.role.replace('_', ' ')})
                      </option>
                    ))}
                  </select>
                </label>
              )}
              {!editingTask && batches.length > 0 && (
                <label className="flex flex-col gap-1">
                  <span className="text-xs font-semibold text-admin-gray-700">
                    Linked batch (optional)
                  </span>
                  <select
                    value={batchId}
                    onChange={(e) => setBatchId(e.target.value)}
                    className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
                  >
                    <option value="">No linked batch</option>
                    {batches.map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.batchCode} ({formatIsoDate(b.startDate)})
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}

          {editingTask && (
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-admin-gray-700">Status</span>
              <select
                value={statusValue}
                onChange={(e) => setStatusValue(e.target.value as TaskStatus)}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base"
              >
                {(['OPEN', 'IN_PROGRESS', 'DONE'] as TaskStatus[]).map((s) => (
                  <option key={s} value={s}>
                    {STATUS_LABELS[s]}
                  </option>
                ))}
              </select>
            </label>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={isSaving}
              className="min-h-[44px] rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white disabled:opacity-50"
            >
              {isSaving ? 'Saving…' : editingTask ? 'Save task' : 'Create task'}
            </button>
            <button
              type="button"
              onClick={closeForm}
              className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {/* Task list */}
      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading tasks"
          className="h-40 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : tasks.length === 0 ? (
        <div className="studio-card py-10 text-center text-sm text-admin-gray-500">
          No {statusFilter} tasks found.
        </div>
      ) : (
        <ul className="grid grid-cols-1 gap-3">
          {tasks.map((task) => {
            const isDone = task.status === 'DONE';
            const isOverdue = Boolean(task.dueDate && task.dueDate < today && !isDone);
            const linkedBatch = task.batchId ? batchesById.get(task.batchId) : undefined;
            const canDelete = canManageAllTasks || task.createdByAdminId === currentAdminId;

            return (
              <li
                key={task.id}
                className={`studio-card flex flex-col gap-2.5 ${
                  isOverdue ? 'border-rose-300 bg-rose-50/40' : ''
                }`}
              >
                <div className="flex items-start gap-3">
                  <button
                    type="button"
                    disabled={busyId === task.id}
                    onClick={() => void handleToggleDone(task)}
                    aria-label={isDone ? `Reopen ${task.title}` : `Mark ${task.title} done`}
                    className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-green-700 hover:bg-admin-green-50 disabled:opacity-50"
                  >
                    {isDone ? (
                      <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
                    ) : (
                      <Circle className="h-5 w-5" aria-hidden="true" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3
                        className={`text-sm font-semibold break-words ${
                          isDone ? 'text-admin-gray-500 line-through' : 'text-admin-gray-900'
                        }`}
                      >
                        {task.title}
                      </h3>
                      <span
                        className={`inline-flex items-center rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase ${priorityBadgeClass(
                          task.priority,
                        )}`}
                      >
                        {PRIORITY_LABELS[task.priority]}
                      </span>
                      {isOverdue && (
                        <span className="inline-flex items-center rounded-full border border-rose-300 bg-rose-100 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-rose-800">
                          Overdue
                        </span>
                      )}
                    </div>

                    {task.details && (
                      <p className="text-sm text-admin-gray-600 whitespace-pre-wrap break-words">
                        {task.details}
                      </p>
                    )}

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-admin-gray-500">
                      {task.dueDate && (
                        <span className={`font-mono tabular-nums ${isOverdue ? 'font-semibold text-rose-800' : ''}`}>
                          Due {formatIsoDate(task.dueDate)}
                        </span>
                      )}
                      {task.assigneeName && <span>Assignee: {task.assigneeName}</span>}
                      {task.status === 'IN_PROGRESS' && (
                        <span className="font-semibold text-admin-green-800">In progress</span>
                      )}
                    </div>

                    {task.batchId && onOpenDeparture && (
                      <button
                        type="button"
                        onClick={() => onOpenDeparture(task.batchId as string)}
                        className="mt-1 inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-green-700/30 bg-admin-green-50 px-3 text-xs font-semibold text-admin-green-800"
                      >
                        <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>
                          Open departure{linkedBatch ? ` · ${linkedBatch.batchCode}` : ''}
                        </span>
                      </button>
                    )}
                  </div>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => openEditForm(task)}
                      aria-label={`Edit ${task.title}`}
                      className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
                    >
                      <Pencil className="h-4 w-4" aria-hidden="true" />
                    </button>
                    {canDelete && (
                      <button
                        type="button"
                        disabled={busyId === task.id}
                        onClick={() => void handleDelete(task)}
                        aria-label={`Delete ${task.title}`}
                        className="inline-flex h-11 w-11 items-center justify-center rounded-xl border border-admin-gray-200 bg-white text-rose-700 hover:bg-rose-50 disabled:opacity-50"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

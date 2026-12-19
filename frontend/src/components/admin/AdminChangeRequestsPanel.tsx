import { useCallback, useEffect, useState } from 'react';
import {
  fetchAdminChangeRequests,
  updateAdminChangeRequest,
} from '../../services/cmsDepthApi';
import type {
  AdminChangeRequestItem,
  ChangeRequestDecision,
  ChangeRequestKind,
  ChangeRequestStatus,
} from '../../types/cmsDepth';
import { formatDateTimeIst, formatIsoDate } from '../../utils/batchLifecycle';
import { ADMIN_FIELD_INPUT, ADMIN_FIELD_LABEL } from './AdminFormPrimitives';

interface AdminChangeRequestsPanelProps {
  getToken: () => Promise<string | null>;
}

const KIND_LABELS: Record<ChangeRequestKind, string> = {
  DATE_CHANGE: 'Date change',
  CANCELLATION: 'Cancellation',
  DETAILS: 'Update details',
  OTHER: 'Other',
};

const STATUS_LABELS: Record<ChangeRequestStatus, string> = {
  OPEN: 'Open',
  APPROVED: 'Approved',
  DECLINED: 'Declined',
  DONE: 'Done',
};

const DECISIONS: { status: ChangeRequestDecision; label: string; className: string }[] = [
  {
    status: 'APPROVED',
    label: 'Approve',
    className: 'bg-admin-green-800 text-white hover:bg-admin-green-900',
  },
  {
    status: 'DONE',
    label: 'Mark done',
    className: 'border border-admin-gray-300 bg-white text-admin-gray-800 hover:bg-admin-gray-50',
  },
  {
    status: 'DECLINED',
    label: 'Decline',
    className: 'border border-red-200 bg-red-50 text-red-700 hover:bg-red-100',
  },
];

/**
 * Operations queue for customer-submitted change requests inside the Bookings tab.
 */
export function AdminChangeRequestsPanel({ getToken }: AdminChangeRequestsPanelProps) {
  const [items, setItems] = useState<AdminChangeRequestItem[]>([]);
  const [statusFilter, setStatusFilter] = useState<'ALL' | ChangeRequestStatus>('OPEN');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [savingId, setSavingId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const loadRequests = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const list = await fetchAdminChangeRequests(token, {
        status: statusFilter === 'ALL' ? undefined : statusFilter,
      });
      setItems(list);
      setNotes((prev) => {
        const next = { ...prev };
        for (const item of list) {
          if (next[item.id] === undefined) next[item.id] = item.staffNote ?? '';
        }
        return next;
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load change requests.');
    } finally {
      setIsLoading(false);
    }
  }, [getToken, statusFilter]);

  useEffect(() => {
    void loadRequests();
  }, [loadRequests]);

  const handleDecision = async (item: AdminChangeRequestItem, decision: ChangeRequestDecision) => {
    setSavingId(item.id);
    setActionError(null);
    try {
      const token = await getToken();
      if (!token) return;
      const updated = await updateAdminChangeRequest(token, item.id, {
        status: decision,
        staffNote: (notes[item.id] ?? '').trim() || null,
      });
      setItems((prev) => {
        const mapped = prev.map((r) => (r.id === updated.id ? updated : r));
        return statusFilter === 'ALL'
          ? mapped
          : mapped.filter((r) => r.status === statusFilter);
      });
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Unable to update change request.');
    } finally {
      setSavingId(null);
    }
  };

  return (
    <section
      aria-labelledby="change-requests-heading"
      className="studio-card flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 id="change-requests-heading" className="text-lg font-semibold text-admin-gray-900">
            Change requests queue
          </h3>
          <p className="text-xs text-admin-gray-500">
            Sent by travellers from My Trips. Approving only answers the customer: make the change on
            the booking itself.
          </p>
        </div>
        <select
          aria-label="Filter change requests by status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ALL' | ChangeRequestStatus)}
          className={`${ADMIN_FIELD_INPUT} min-h-[44px] text-base`}
        >
          <option value="OPEN">Open</option>
          <option value="APPROVED">Approved</option>
          <option value="DECLINED">Declined</option>
          <option value="DONE">Done</option>
          <option value="ALL">All statuses</option>
        </select>
      </div>

      {actionError && (
        <p role="alert" className="rounded-xl bg-red-50 px-3.5 py-2 text-sm text-red-700">
          {actionError}
        </p>
      )}

      {isLoading ? (
        <div role="status" className="h-20 animate-pulse rounded-xl bg-admin-gray-100" />
      ) : error ? (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">
          <p className="mb-2">{error}</p>
          <button
            type="button"
            onClick={() => void loadRequests()}
            className="min-h-[44px] rounded-lg border border-red-300 bg-white px-4 text-sm font-medium"
          >
            Retry
          </button>
        </div>
      ) : items.length === 0 ? (
        <p className="rounded-xl border border-dashed border-admin-gray-300 p-6 text-center text-sm text-admin-gray-500">
          No {statusFilter === 'ALL' ? '' : `${STATUS_LABELS[statusFilter].toLowerCase()} `}change
          requests.
        </p>
      ) : (
        <ul className="flex flex-col gap-3">
          {items.map((item) => {
            const busy = savingId === item.id;
            return (
              <li
                key={item.id}
                className="rounded-2xl border border-admin-gray-200 bg-white p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-mono text-xs font-semibold text-admin-green-800">
                      {item.publicReference} · {item.batchCode}
                    </p>
                    <p className="text-sm font-semibold text-admin-gray-900">
                      {item.leadName} — {item.tripTitle} ({formatIsoDate(item.startDate)})
                    </p>
                    <p className="text-xs text-admin-gray-500">
                      {KIND_LABELS[item.kind]} · Sent {formatDateTimeIst(item.createdAt)}
                    </p>
                  </div>
                  <span className="rounded-full border border-admin-gray-200 bg-admin-gray-50 px-2.5 py-0.5 text-xs font-medium text-admin-gray-700">
                    {STATUS_LABELS[item.status]}
                  </span>
                </div>

                <p className="rounded-xl bg-admin-gray-50 p-3 text-sm text-admin-gray-800">
                  {item.message}
                </p>

                <label className="flex flex-col gap-1">
                  <span className={ADMIN_FIELD_LABEL}>Reply to customer</span>
                  <textarea
                    rows={2}
                    maxLength={500}
                    value={notes[item.id] ?? ''}
                    onChange={(e) =>
                      setNotes((prev) => ({ ...prev, [item.id]: e.target.value }))
                    }
                    placeholder="Optional reply shown to the customer in My Trips"
                    className={`${ADMIN_FIELD_INPUT} min-h-[60px] py-2 text-base`}
                  />
                </label>

                <div className="flex flex-wrap gap-2">
                  {DECISIONS.map(({ status, label, className }) => (
                    <button
                      key={status}
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDecision(item, status)}
                      className={`min-h-[44px] rounded-lg px-3.5 text-sm font-medium disabled:opacity-50 ${className}`}
                    >
                      {item.status === status ? 'Save reply' : label}
                    </button>
                  ))}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

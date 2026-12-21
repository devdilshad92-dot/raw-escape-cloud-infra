import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getOrganization,
  listOrganizations,
  updateOrganization,
  type OrganizationDetail,
  type OrganizationKind,
  type OrganizationSummary,
} from '../../../services/organizationsApi';
import { formatPaiseInr } from '../../../utils/analyticsLabels';
import { statusBadgeClass } from '../AdminFormPrimitives';
import { KIND_LABEL, ORG_INPUT } from '../../../utils/organizationUi';
import { OrganizationPicker } from './OrganizationPicker';
import { OrganizationTimeline } from './OrganizationTimeline';

interface AdminOrganizationsSectionProps {
  getToken: () => Promise<string | null>;
  /** Operations and super admin edit; finance only reads. */
  canManage: boolean;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** Directory of colleges and companies, with each one's bookings and collections. */
export function AdminOrganizationsSection({ getToken, canManage }: AdminOrganizationsSectionProps) {
  const [query, setQuery] = useState('');
  const [kind, setKind] = useState<OrganizationKind | ''>('');
  const [rows, setRows] = useState<OrganizationSummary[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void (async () => {
        try {
          const token = await getToken();
          if (!token) return;
          const list = await listOrganizations(token, { q: query, kind }, controller.signal);
          if (!controller.signal.aborted) {
            setRows(Array.isArray(list) ? list : []);
            setLoadError(null);
          }
        } catch (err) {
          if (!controller.signal.aborted) {
            setLoadError(err instanceof Error ? err.message : 'Could not load organizations.');
          }
        }
      })();
    }, 250);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [query, kind, getToken, reloadKey]);

  return (
    <section aria-labelledby="orgs-heading" className="space-y-4">
      <div>
        <h2 id="orgs-heading" className="text-lg font-semibold text-admin-gray-900">
          Organizations
        </h2>
        <p className="text-sm text-admin-gray-600">
          Colleges and companies that book groups, with their enquiries, quotations and bookings.
        </p>
      </div>

      {canManage && (
        <div className="studio-card">
          <OrganizationPicker
            getToken={getToken}
            value={null}
            label="Find or add an organization"
            onChange={(org) => {
              if (!org) return;
              setQuery(org.name);
              setKind('');
              setSelectedId(org.id);
              setReloadKey((k) => k + 1);
            }}
          />
        </div>
      )}

      <div className="grid gap-2 sm:grid-cols-[1fr_12rem]">
        <label className="block space-y-1">
          <span className="text-xs font-medium text-admin-gray-700">Filter by name</span>
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            className={ORG_INPUT}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-xs font-medium text-admin-gray-700">Type</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as OrganizationKind | '')}
            className={ORG_INPUT}
          >
            <option value="">All</option>
            <option value="COLLEGE">Colleges</option>
            <option value="COMPANY">Companies</option>
          </select>
        </label>
      </div>

      {loadError && (
        <p role="alert" className="text-sm text-rose-800">
          {loadError}
        </p>
      )}
      {rows === null && !loadError && (
        <p className="text-sm text-admin-gray-600" role="status">
          Loading organizations…
        </p>
      )}
      {rows !== null && rows.length === 0 && (
        <p className="text-sm text-admin-gray-600">No organizations yet.</p>
      )}
      {rows !== null && rows.length > 0 && (
        <ul aria-label="Organizations" className="space-y-2">
          {rows.map((org) => (
            <li key={org.id}>
              <button
                type="button"
                aria-expanded={selectedId === org.id}
                onClick={() => setSelectedId((id) => (id === org.id ? null : org.id))}
                className="flex min-h-[44px] w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-admin-gray-200 bg-white p-3 text-left hover:bg-admin-gray-50"
              >
                <span>
                  <span className="block text-sm font-semibold text-admin-gray-900">{org.name}</span>
                  <span className="text-xs text-admin-gray-600">
                    {KIND_LABEL[org.kind]}
                    {org.city ? ` · ${org.city}` : ''}
                  </span>
                </span>
                <span className="text-xs tabular-nums text-admin-gray-700">
                  {plural(org.leadCount, 'enquiry', 'enquiries')} ·{' '}
                  {plural(org.quotationCount, 'quote', 'quotes')} ·{' '}
                  {plural(org.bookingCount, 'booking', 'bookings')}
                </span>
              </button>
              {selectedId === org.id && (
                <OrganizationDetailPanel
                  orgId={org.id}
                  getToken={getToken}
                  canManage={canManage}
                  onSaved={() => setReloadKey((k) => k + 1)}
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function OrganizationDetailPanel({
  orgId,
  getToken,
  canManage,
  onSaved,
}: {
  orgId: string;
  getToken: () => Promise<string | null>;
  canManage: boolean;
  onSaved: () => void;
}) {
  const [detail, setDetail] = useState<OrganizationDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const inFlight = useRef(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      try {
        const token = await getToken();
        if (!token) return;
        const data = await getOrganization(token, orgId, signal);
        if (signal?.aborted) return;
        setDetail(data);
        setNotes(data.notes ?? '');
      } catch (err) {
        if (!signal?.aborted) {
          setError(err instanceof Error ? err.message : 'Could not load the organization.');
        }
      }
    },
    [getToken, orgId],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const saveNotes = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setError(null);
    setNotice(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const data = await updateOrganization(token, orgId, { notes: notes.trim() || null });
      setDetail(data);
      setNotice('Notes saved.');
      onSaved();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the organization.');
    } finally {
      inFlight.current = false;
      setSaving(false);
    }
  };

  if (error && !detail) {
    return (
      <p role="alert" className="mt-2 text-sm text-rose-800">
        {error}
      </p>
    );
  }
  if (!detail) {
    return (
      <p role="status" className="mt-2 text-sm text-admin-gray-600">
        Loading…
      </p>
    );
  }

  return (
    <div className="mt-2 space-y-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
      <dl className="grid grid-cols-3 gap-2 text-center">
        <div>
          <dt className="text-xs text-admin-gray-600">Seats travelling</dt>
          <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
            {detail.seatsBooked}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-admin-gray-600">Collected</dt>
          <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
            {formatPaiseInr(detail.capturedPaise)}
          </dd>
        </div>
        <div>
          <dt className="text-xs text-admin-gray-600">Refunded</dt>
          <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
            {formatPaiseInr(detail.refundedPaise)}
          </dd>
        </div>
      </dl>

      {detail.bookings.length === 0 ? (
        <p className="text-sm text-admin-gray-600">No bookings yet.</p>
      ) : (
        <ul aria-label={`Bookings for ${detail.name}`} className="space-y-1">
          {detail.bookings.map((b) => (
            <li
              key={b.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white p-2 text-sm"
            >
              <span>
                <span className="font-mono text-xs text-admin-gray-700">{b.publicReference}</span>{' '}
                <span className="text-admin-gray-900">{b.tripTitle ?? 'Trip'}</span>
                <span className="text-xs text-admin-gray-600">
                  {b.startDate ? ` · ${b.startDate}` : ''}
                  {b.coordinatorName ? ` · ${b.coordinatorName}` : ''}
                </span>
              </span>
              <span className="flex items-center gap-2">
                <span className="text-xs tabular-nums text-admin-gray-700">{b.seatCount} seats</span>
                <span className={statusBadgeClass(b.status)}>{b.status}</span>
              </span>
            </li>
          ))}
        </ul>
      )}

      <OrganizationTimeline orgId={orgId} getToken={getToken} canAddNotes={canManage} />

      {canManage ? (
        <div className="space-y-2">
          <label className="block space-y-1">
            <span className="text-xs font-medium text-admin-gray-700">Notes</span>
            <textarea
              value={notes}
              maxLength={2000}
              rows={3}
              onChange={(e) => setNotes(e.target.value)}
              className={`${ORG_INPUT} py-2`}
            />
          </label>
          <button
            type="button"
            disabled={saving}
            onClick={() => void saveNotes()}
            className="min-h-[44px] rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50"
          >
            {saving ? 'Saving…' : 'Save notes'}
          </button>
        </div>
      ) : (
        detail.notes && <p className="text-sm text-admin-gray-700">{detail.notes}</p>
      )}
      {error && (
        <p role="alert" className="text-sm text-rose-800">
          {error}
        </p>
      )}
      {notice && (
        <p role="status" className="text-sm font-medium text-admin-green-800">
          {notice}
        </p>
      )}
    </div>
  );
}

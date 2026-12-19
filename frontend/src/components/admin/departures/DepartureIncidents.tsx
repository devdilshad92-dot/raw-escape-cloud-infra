import { AlertTriangle, CheckCircle2, Plus, ShieldAlert, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { createIncident, fetchIncidents, resolveIncident } from '../../../services/fieldOpsApi';
import type { DepartureDetailResponse } from '../../../types/departures';
import type {
  IncidentCategory,
  IncidentReport,
  IncidentSeverity,
} from '../../../types/fieldOps';
import { formatDateTimeIst } from '../../../utils/batchLifecycle';

const SEVERITIES: IncidentSeverity[] = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'];
const CATEGORIES: Array<{ value: IncidentCategory; label: string }> = [
  { value: 'INJURY', label: 'Injury' },
  { value: 'ILLNESS', label: 'Illness' },
  { value: 'WEATHER', label: 'Weather' },
  { value: 'VEHICLE', label: 'Vehicle' },
  { value: 'LOST_PROPERTY', label: 'Lost property' },
  { value: 'CONDUCT', label: 'Conduct' },
  { value: 'OTHER', label: 'Other' },
];

const SEVERITY_BADGE: Record<IncidentSeverity, string> = {
  LOW: 'bg-admin-gray-100 text-admin-gray-700',
  MEDIUM: 'bg-warning-container text-warning',
  HIGH: 'bg-error-container text-danger-ink',
  CRITICAL: 'bg-danger-ink text-white',
};

/** India time for a `datetime-local` input, whatever zone the phone is set to. */
function nowIstInput(): string {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 16);
}

interface DepartureIncidentsProps {
  departure: DepartureDetailResponse;
  canResolve: boolean;
  getToken: () => Promise<string | null>;
  onCountChanged?: () => Promise<void>;
}

export function DepartureIncidents({
  departure,
  canResolve,
  getToken,
  onCountChanged,
}: DepartureIncidentsProps) {
  const [incidents, setIncidents] = useState<IncidentReport[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState<string | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const [severity, setSeverity] = useState<IncidentSeverity>('MEDIUM');
  const [category, setCategory] = useState<IncidentCategory>('OTHER');
  const [occurredAt, setOccurredAt] = useState(nowIstInput);
  const [bookingId, setBookingId] = useState('');
  const [summary, setSummary] = useState('');
  const [details, setDetails] = useState('');
  const [actionTaken, setActionTaken] = useState('');

  const [resolvingId, setResolvingId] = useState<string | null>(null);
  const [resolveNote, setResolveNote] = useState('');
  const [resolvingBusy, setResolvingBusy] = useState(false);

  const bookings = useMemo(() => {
    const out: Array<{ id: string; label: string }> = [];
    for (const g of departure.pickupGroups) {
      for (const b of g.bookings) {
        out.push({ id: b.id, label: `${b.publicReference} · ${b.leadName}` });
      }
    }
    return out;
  }, [departure.pickupGroups]);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setIsLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Session expired. Please sign in again.');
        const rows = await fetchIncidents(token, departure.batchId, signal);
        setIncidents(rows);
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setError(err instanceof Error ? err.message : 'Unable to load incidents.');
      } finally {
        if (!signal?.aborted) setIsLoading(false);
      }
    },
    [departure.batchId, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const resetForm = () => {
    setFormOpen(false);
    setFormError(null);
    setSeverity('MEDIUM');
    setCategory('OTHER');
    setOccurredAt(nowIstInput());
    setBookingId('');
    setSummary('');
    setDetails('');
    setActionTaken('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setSubmitting(true);
    setFormError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      const isoTime = new Date(`${occurredAt.slice(0, 16)}:00+05:30`).toISOString();
      await createIncident(token, departure.batchId, {
        bookingId: bookingId || null,
        severity,
        category,
        occurredAt: isoTime,
        summary: summary.trim(),
        details: details.trim(),
        actionTaken: actionTaken.trim() || null,
      });
      resetForm();
      await load();
      await onCountChanged?.();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : 'Unable to report incident.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleResolve = async (incidentId: string) => {
    if (resolvingBusy) return;
    setResolvingBusy(true);
    setResolveError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Please sign in again.');
      await resolveIncident(token, departure.batchId, incidentId, resolveNote.trim() || null);
      setResolvingId(null);
      setResolveNote('');
      await load();
      await onCountChanged?.();
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Unable to resolve incident.');
    } finally {
      setResolvingBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ShieldAlert className="h-5 w-5 text-admin-green-700" aria-hidden="true" />
          <h3 className="font-admin-sans text-lg font-bold text-admin-gray-900">
            Incidents
          </h3>
        </div>
        {!formOpen && (
          <button
            type="button"
            onClick={() => setFormOpen(true)}
            className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600"
          >
            <Plus className="h-4 w-4" aria-hidden="true" />
            <span>Report incident</span>
          </button>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-error-container bg-error-container/40 px-4 py-3 text-sm text-danger-ink"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void load()}
            className="min-h-[44px] rounded-lg border border-danger-ink/30 bg-white px-3 text-xs font-semibold"
          >
            Retry
          </button>
        </div>
      )}

      {formOpen && (
        <form onSubmit={(e) => void handleSubmit(e)} className="studio-card flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <h4 className="font-semibold text-admin-gray-900">Log field incident</h4>
            <button
              type="button"
              aria-label="Close incident form"
              onClick={resetForm}
              className="inline-flex h-[44px] w-[44px] items-center justify-center rounded-xl border border-admin-gray-200 text-admin-gray-600"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
          <p className="text-xs text-admin-gray-600">
            High and critical reports alert the operations team straight away. The alert shows only
            the departure and severity.
          </p>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
              <span>Severity</span>
              <select
                value={severity}
                onChange={(e) => setSeverity(e.target.value as IncidentSeverity)}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              >
                {SEVERITIES.map((sev) => (
                  <option key={sev} value={sev}>
                    {sev.charAt(0) + sev.slice(1).toLowerCase()}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
              <span>Category</span>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as IncidentCategory)}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat.value} value={cat.value}>
                    {cat.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
              <span>When it happened (India time)</span>
              <input
                type="datetime-local"
                required
                max={nowIstInput()}
                value={occurredAt}
                onChange={(e) => setOccurredAt(e.target.value)}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
              <span>Related booking (optional)</span>
              <select
                value={bookingId}
                onChange={(e) => setBookingId(e.target.value)}
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              >
                <option value="">None</option>
                {bookings.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800 sm:col-span-2">
              <span>Summary</span>
              <input
                type="text"
                required
                minLength={3}
                maxLength={200}
                value={summary}
                onChange={(e) => setSummary(e.target.value)}
                placeholder="Short one-line summary"
                className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800 sm:col-span-2">
              <span>Details</span>
              <textarea
                required
                minLength={3}
                maxLength={4000}
                rows={3}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                className="rounded-xl border border-admin-gray-300 bg-white p-3 text-base text-admin-gray-900"
              />
            </label>
            <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800 sm:col-span-2">
              <span>Action taken (optional)</span>
              <textarea
                maxLength={2000}
                rows={2}
                value={actionTaken}
                onChange={(e) => setActionTaken(e.target.value)}
                className="rounded-xl border border-admin-gray-300 bg-white p-3 text-base text-admin-gray-900"
              />
            </label>
          </div>
          {formError && (
            <p
              role="alert"
              className="rounded-xl border border-error-container bg-error-container/40 px-3 py-2 text-sm text-danger-ink"
            >
              {formError}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-5 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
            >
              {submitting ? 'Submitting…' : 'Submit incident'}
            </button>
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-700"
            >
              Cancel
            </button>
          </div>
        </form>
      )}

      {isLoading ? (
        <div
          aria-busy="true"
          aria-label="Loading incidents"
          className="h-32 rounded-2xl border border-admin-gray-200 bg-white animate-pulse"
        />
      ) : incidents.length === 0 ? (
        <div className="studio-card py-8 text-center text-sm text-admin-gray-600">
          No incidents reported for this departure.
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          {incidents.map((incident) => {
            const isOpen = incident.status === 'OPEN';
            return (
              <article
                key={incident.id}
                className="flex flex-col gap-2.5 rounded-2xl border border-admin-gray-200 bg-white p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${SEVERITY_BADGE[incident.severity]}`}
                    >
                      <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                      {incident.severity}
                    </span>
                    <span className="rounded-full bg-admin-gray-100 px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase text-admin-gray-700">
                      {incident.category.replace('_', ' ')}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase ${
                        isOpen
                          ? 'bg-warning-container text-warning'
                          : 'bg-admin-green-100 text-admin-green-700'
                      }`}
                    >
                      {!isOpen && <CheckCircle2 className="h-3 w-3" aria-hidden="true" />}
                      {incident.status}
                    </span>
                  </div>
                  <span className="font-mono text-xs text-admin-gray-500">
                    {formatDateTimeIst(incident.occurredAt)}
                  </span>
                </div>

                <h4 className="font-semibold text-admin-gray-900">{incident.summary}</h4>
                <p className="whitespace-pre-wrap text-sm text-admin-gray-700">{incident.details}</p>

                {incident.actionTaken && (
                  <p className="rounded-lg bg-admin-gray-50 px-3 py-2 text-sm text-admin-gray-700">
                    <span className="font-semibold">Action taken:</span> {incident.actionTaken}
                  </p>
                )}

                <p className="text-xs text-admin-gray-500">
                  Reported by {incident.reportedByName ?? 'staff'}
                  {incident.resolvedAt
                    ? ` · Resolved by ${incident.resolvedByName ?? 'ops'} on ${formatDateTimeIst(incident.resolvedAt)}`
                    : ''}
                </p>

                {canResolve && isOpen && resolvingId !== incident.id && (
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setResolvingId(incident.id);
                        setResolveError(null);
                        setResolveNote(incident.actionTaken ?? '');
                      }}
                      className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-admin-green-700 bg-white px-4 text-sm font-semibold text-admin-green-800 hover:bg-admin-green-50"
                    >
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                      <span>Resolve incident</span>
                    </button>
                  </div>
                )}

                {canResolve && isOpen && resolvingId === incident.id && (
                  <div className="flex flex-col gap-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                    <label className="flex flex-col gap-1 text-sm font-medium text-admin-gray-800">
                      <span>Resolution note (optional)</span>
                      <textarea
                        maxLength={2000}
                        rows={2}
                        value={resolveNote}
                        onChange={(e) => setResolveNote(e.target.value)}
                        className="rounded-xl border border-admin-gray-300 bg-white p-2.5 text-base text-admin-gray-900"
                      />
                    </label>
                    {resolveError && (
                      <p role="alert" className="text-sm text-danger-ink">
                        {resolveError}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-2">
                      <button
                        type="button"
                        disabled={resolvingBusy}
                        onClick={() => void handleResolve(incident.id)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
                      >
                        {resolvingBusy ? 'Resolving…' : 'Confirm resolve'}
                      </button>
                      <button
                        type="button"
                        disabled={resolvingBusy}
                        onClick={() => setResolvingId(null)}
                        className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}

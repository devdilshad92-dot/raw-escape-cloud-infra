import { Check, Copy, Download, Link2, RefreshCw } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  createAdminInvitations,
  createCoordinatorInvitations,
  fetchAdminGroupProgress,
  fetchCoordinatorGroupProgress,
  listAdminInvitations,
  listCoordinatorInvitations,
  revokeAdminInvitation,
  revokeCoordinatorInvitation,
} from '../../../services/invitationsApi';
import type {
  AdminInvitation,
  GroupProgress,
  InvitationCreated,
  InvitationStatus,
} from '../../../types/admin';
import { formatIsoDate } from '../../../utils/batchLifecycle';

type PanelProps =
  | {
      mode: 'admin';
      bookingId: string;
      seatCount: number;
      getToken: () => Promise<string | null>;
    }
  | {
      mode: 'coordinator';
      publicReference: string;
      shareToken: string;
      seatCount: number;
    };

const PAGE_SIZE = 25;
const EXPIRY_OPTIONS = [3, 7, 14, 30] as const;

const STATUS_STYLE: Record<InvitationStatus, string> = {
  PENDING: 'border-amber-300 bg-amber-50 text-amber-800',
  COMPLETED: 'border-emerald-300 bg-emerald-50 text-emerald-800',
  EXPIRED: 'border-slate-300 bg-slate-100 text-slate-700',
  REVOKED: 'border-rose-300 bg-rose-50 text-rose-800',
};

function buildInviteUrl(urlToken: string): string {
  return `${window.location.origin}/join#t=${urlToken}`;
}

function escapeCsvCell(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`;
  return value;
}

export function GroupInvitationsPanel(props: PanelProps) {
  const { mode, seatCount } = props;
  const isAdmin = mode === 'admin';
  const adminBookingId = isAdmin ? props.bookingId : '';
  const adminGetToken = isAdmin ? props.getToken : undefined;
  const coordRef = !isAdmin ? props.publicReference : '';
  const coordToken = !isAdmin ? props.shareToken : '';

  const [progress, setProgress] = useState<GroupProgress | null>(null);
  const [invitations, setInvitations] = useState<AdminInvitation[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [countInput, setCountInput] = useState('1');
  const [countTouched, setCountTouched] = useState(false);
  const [expiresInDays, setExpiresInDays] = useState<number>(7);
  const [creating, setCreating] = useState(false);

  // Kept strictly in component memory so links are shown once and never persisted in storage.
  const [createdBatch, setCreatedBatch] = useState<InvitationCreated[] | null>(null);
  const [copied, setCopied] = useState(false);

  const [page, setPage] = useState(1);
  const [confirmRevokeId, setConfirmRevokeId] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  const loadAll = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        if (isAdmin && adminGetToken) {
          const accessToken = await adminGetToken();
          if (!accessToken) throw new Error('Your session has expired. Please sign in again.');
          const [prog, list] = await Promise.all([
            fetchAdminGroupProgress(accessToken, adminBookingId, signal),
            listAdminInvitations(accessToken, adminBookingId, signal),
          ]);
          setProgress(prog);
          setInvitations(Array.isArray(list) ? list : []);
        } else {
          const [prog, list] = await Promise.all([
            fetchCoordinatorGroupProgress(coordRef, coordToken, signal),
            listCoordinatorInvitations(coordRef, coordToken, signal),
          ]);
          setProgress(prog);
          setInvitations(Array.isArray(list) ? list : []);
        }
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load group invitations.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [isAdmin, adminGetToken, adminBookingId, coordRef, coordToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadAll(controller.signal);
    return () => controller.abort();
  }, [loadAll]);

  const openSlots = useMemo(() => {
    if (!progress) return seatCount;
    return Math.max(0, progress.seats - progress.named - progress.invitationPending);
  }, [progress, seatCount]);

  useEffect(() => {
    if (!countTouched && progress) {
      setCountInput(String(Math.max(1, Math.min(openSlots, 500))));
    }
  }, [countTouched, openSlots, progress]);

  const totalPages = Math.max(1, Math.ceil(invitations.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = invitations.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const createdLines = useMemo(() => {
    if (!createdBatch) return '';
    return createdBatch.map((item) => buildInviteUrl(item.urlToken)).join('\n');
  }, [createdBatch]);

  const handleCreate = async (event: FormEvent) => {
    event.preventDefault();
    const parsed = Number.parseInt(countInput, 10);
    if (!Number.isFinite(parsed) || parsed < 1 || parsed > Math.min(openSlots, 500)) {
      setError(`Enter a number between 1 and ${Math.min(openSlots, 500)}.`);
      return;
    }
    setCreating(true);
    setError(null);
    setCopied(false);
    try {
      const payload = { count: parsed, expiresInDays };
      const res =
        isAdmin && adminGetToken
          ? await (async () => {
              const accessToken = await adminGetToken();
              if (!accessToken) throw new Error('Your session has expired. Please sign in again.');
              return createAdminInvitations(accessToken, adminBookingId, payload);
            })()
          : await createCoordinatorInvitations(coordRef, coordToken, payload);
      setCreatedBatch(res.items);
      setCountTouched(false);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create invitation links.');
    } finally {
      setCreating(false);
    }
  };

  const handleCopyAll = async () => {
    if (!createdLines) return;
    try {
      await navigator.clipboard.writeText(createdLines);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setError('Could not copy automatically. Select the links box and copy manually.');
    }
  };

  const handleDownloadCsv = () => {
    if (!createdBatch || createdBatch.length === 0) return;
    const rows = [
      'label,link',
      ...createdBatch.map(
        (item) => `${escapeCsvCell(item.label ?? '')},${escapeCsvCell(buildInviteUrl(item.urlToken))}`,
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'participant-invitations.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleRevoke = async (invitationId: string) => {
    setRevokingId(invitationId);
    setError(null);
    try {
      const updated =
        isAdmin && adminGetToken
          ? await (async () => {
              const accessToken = await adminGetToken();
              if (!accessToken) throw new Error('Your session has expired. Please sign in again.');
              return revokeAdminInvitation(accessToken, adminBookingId, invitationId);
            })()
          : await revokeCoordinatorInvitationsWrapper(coordRef, coordToken, invitationId);
      setInvitations((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
      setConfirmRevokeId(null);
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to revoke invitation.');
    } finally {
      setRevokingId(null);
    }
  };

  const cardClass = isAdmin
    ? 'studio-card space-y-4'
    : 'space-y-4 rounded-2xl border border-champagne/40 bg-white p-4 shadow-sm sm:p-5';
  const headingClass = isAdmin
    ? 'text-sm font-semibold text-admin-gray-900'
    : 'font-headline text-lg font-semibold text-primary';
  const tileClass = isAdmin
    ? 'rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 py-2.5'
    : 'rounded-xl border border-champagne/30 bg-surface px-3 py-2.5';
  const primaryBtnClass = isAdmin
    ? 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50'
    : 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-primary px-4 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-50';
  const secondaryBtnClass = isAdmin
    ? 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50'
    : 'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-champagne/50 bg-white px-3 text-sm font-medium text-primary hover:bg-surface disabled:opacity-50';

  return (
    <section aria-label="Group participant invitations" className={cardClass}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className={headingClass}>
            {isAdmin ? 'Group invitations & progress' : 'Invite your group'}
          </h3>
          <p className={isAdmin ? 'text-xs text-admin-gray-500' : 'text-sm text-on-surface-variant'}>
            Send each participant a private link so they only fill in their own details.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className={secondaryBtnClass}
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
          <span>Refresh</span>
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      )}

      {loading && !progress && (
        <p aria-busy="true" className="text-sm text-admin-gray-500">
          Loading group progress…
        </p>
      )}

      {progress && (
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Named</dt>
            <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
              {progress.named}/{progress.seats}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Invites pending</dt>
            <dd className="text-base font-semibold tabular-nums text-amber-800">
              {progress.invitationPending}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Completed</dt>
            <dd className="text-base font-semibold tabular-nums text-emerald-800">
              {progress.invitationCompleted}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Expired</dt>
            <dd className="text-base font-semibold tabular-nums text-slate-700">
              {progress.invitationExpired}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Waivers</dt>
            <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
              {progress.waiversSigned}/{progress.seats}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Emergency contacts</dt>
            <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
              {progress.emergencyContacts}/{progress.seats}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Checked in</dt>
            <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
              {progress.checkedIn}/{progress.seats}
            </dd>
          </div>
          <div className={tileClass}>
            <dt className="text-xs font-medium text-admin-gray-500">Balance due</dt>
            <dd className="text-base font-semibold tabular-nums text-admin-gray-900">
              ₹{progress.balanceDueInr.toLocaleString('en-IN')}
            </dd>
          </div>
        </dl>
      )}

      <form onSubmit={(e) => void handleCreate(e)} className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:items-end">
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-admin-gray-700">
            Links to create ({openSlots} open)
          </span>
          <input
            type="number"
            min={1}
            max={Math.max(1, Math.min(openSlots, 500))}
            step={1}
            value={countInput}
            onChange={(e) => {
              setCountTouched(true);
              setCountInput(e.target.value);
            }}
            disabled={openSlots === 0 || creating}
            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base tabular-nums text-admin-gray-900"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs font-semibold text-admin-gray-700">Link expires in</span>
          <select
            value={expiresInDays}
            onChange={(e) => setExpiresInDays(Number(e.target.value))}
            disabled={openSlots === 0 || creating}
            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
          >
            {EXPIRY_OPTIONS.map((days) => (
              <option key={days} value={days}>
                {days} days
              </option>
            ))}
          </select>
        </label>
        <button
          type="submit"
          disabled={openSlots === 0 || creating}
          className={primaryBtnClass}
        >
          <Link2 className="h-4 w-4" aria-hidden="true" />
          <span>{creating ? 'Creating…' : 'Create links'}</span>
        </button>
      </form>

      {createdBatch && createdBatch.length > 0 && (
        <div
          role="region"
          aria-label="New invitation links"
          className="space-y-3 rounded-xl border border-amber-300 bg-amber-50 p-3.5"
        >
          <div className="space-y-0.5">
            <p className="text-sm font-semibold text-amber-900">
              {createdBatch.length} new {createdBatch.length === 1 ? 'link' : 'links'} created — copy them now
            </p>
            <p className="text-xs text-amber-800">
              For privacy, these links are shown only once and are never saved in your browser.
            </p>
          </div>
          <textarea
            readOnly
            aria-label="Generated invitation links"
            rows={Math.min(8, Math.max(2, createdBatch.length))}
            value={createdLines}
            className="w-full rounded-lg border border-amber-300 bg-white p-2.5 font-mono text-xs text-admin-gray-900"
          />
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void handleCopyAll()} className={secondaryBtnClass}>
              {copied ? <Check className="h-4 w-4" aria-hidden="true" /> : <Copy className="h-4 w-4" aria-hidden="true" />}
              <span>{copied ? 'Copied' : 'Copy all'}</span>
            </button>
            <button type="button" onClick={handleDownloadCsv} className={secondaryBtnClass}>
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download CSV</span>
            </button>
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <h4 className="text-xs font-semibold uppercase tracking-wide text-admin-gray-600">
            Sent invitations ({invitations.length})
          </h4>
          {totalPages > 1 && (
            <span className="text-xs tabular-nums text-admin-gray-500">
              Page {safePage} of {totalPages}
            </span>
          )}
        </div>

        {invitations.length === 0 ? (
          <p className="rounded-xl border border-dashed border-admin-gray-300 px-3 py-4 text-center text-sm text-admin-gray-500">
            No participant links created yet.
          </p>
        ) : (
          <ul className="divide-y divide-admin-gray-200 rounded-xl border border-admin-gray-200 bg-white">
            {pageItems.map((inv) => {
              const isConfirming = confirmRevokeId === inv.id;
              return (
                <li key={inv.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-sm">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-admin-gray-900">
                        {inv.travelerName || inv.label || 'Unnamed participant'}
                      </span>
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${STATUS_STYLE[inv.status]}`}
                      >
                        {inv.status}
                      </span>
                    </div>
                    <p className="text-xs text-admin-gray-500">
                      Expires {formatIsoDate(inv.expiresAt.slice(0, 10))}
                      {inv.opened ? ' · Opened' : ''}
                    </p>
                  </div>

                  {inv.status === 'PENDING' && (
                    <div className="flex items-center gap-2">
                      {isConfirming ? (
                        <>
                          <button
                            type="button"
                            disabled={revokingId === inv.id}
                            onClick={() => void handleRevoke(inv.id)}
                            className="min-h-[44px] rounded-xl bg-rose-600 px-3 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                          >
                            {revokingId === inv.id ? 'Revoking…' : 'Confirm revoke'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmRevokeId(null)}
                            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-medium text-admin-gray-700"
                          >
                            Cancel
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmRevokeId(inv.id)}
                          className="min-h-[44px] rounded-xl border border-rose-200 bg-white px-3 text-xs font-semibold text-rose-700 hover:bg-rose-50"
                        >
                          Revoke
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        {totalPages > 1 && (
          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setPage((p) => Math.max(1, p - 1))}
              className={secondaryBtnClass}
            >
              Previous
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              className={secondaryBtnClass}
            >
              Next
            </button>
          </div>
        )}
      </div>
    </section>
  );
}

function revokeCoordinatorInvitationsWrapper(
  publicReference: string,
  shareToken: string,
  invitationId: string,
): Promise<AdminInvitation> {
  return revokeCoordinatorInvitation(publicReference, shareToken, invitationId);
}

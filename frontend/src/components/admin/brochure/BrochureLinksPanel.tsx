import { useCallback, useEffect, useState } from 'react';
import { fetchAdminLeads } from '../../../services/adminCmsApi';
import { ApiError } from '../../../services/apiError';
import {
  createBrochureLink,
  fetchBrochureLinks,
  revokeBrochureLink,
} from '../../../services/brochureApi';
import type { AdminLead } from '../../../types/admin';
import type { AdminBrochureRequest, BrochureLink } from '../../../types/brochure';

const LABEL = 'flex flex-col gap-1 font-label text-label-md text-admin-gray-900';
const INPUT =
  'min-h-[44px] w-full rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-body text-body-md text-admin-gray-900';
const BUTTON =
  'inline-flex min-h-[44px] items-center justify-center rounded-md border border-admin-gray-200 bg-white px-gutter-sm font-label text-label-md text-admin-gray-900 disabled:opacity-60';
const STATE_LABEL = { ACTIVE: 'Working', EXPIRED: 'Expired', REVOKED: 'Stopped' } as const;

const day = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
const messageOf = (err: unknown, fallback: string): string =>
  err instanceof Error && err.message ? err.message : fallback;
const times = (count: number, word: string): string =>
  `${word} ${count} ${count === 1 ? 'time' : 'times'}`;

/** Make, copy and stop private links to the brochure as it looks now. */
export function BrochureLinksPanel({
  tripId,
  request,
  getToken,
}: {
  tripId: string;
  /** null while the form has mistakes. */
  request: AdminBrochureRequest | null;
  getToken: () => Promise<string | null>;
}) {
  const [links, setLinks] = useState<BrochureLink[]>([]);
  const [validDays, setValidDays] = useState(14);
  const [search, setSearch] = useState('');
  const [matches, setMatches] = useState<AdminLead[] | null>(null);
  const [lead, setLead] = useState<AdminLead | null>(null);
  const [created, setCreated] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);

  const withToken = useCallback(async (): Promise<string> => {
    const token = await getToken();
    if (!token) throw new Error('Your session has ended. Sign in again.');
    return token;
  }, [getToken]);

  const load = useCallback(async () => {
    try {
      setLinks(await fetchBrochureLinks(await withToken(), tripId));
      setLoadFailed(false);
    } catch {
      setLoadFailed(true);
    }
  }, [tripId, withToken]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (task: () => Promise<void>, fallback: string) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      await task();
    } catch (err) {
      setError(messageOf(err, fallback));
    } finally {
      setBusy(false);
    }
  };

  const findLeads = () =>
    run(async () => {
      try {
        setMatches((await fetchAdminLeads(await withToken(), { search })).slice(0, 5));
      } catch (err) {
        if (err instanceof ApiError && err.status === 403) {
          throw new Error('Your role cannot see enquiries. You can still make a link.', {
            cause: err,
          });
        }
        throw err;
      }
    }, 'Unable to search enquiries.');

  const create = () =>
    run(async () => {
      if (!request) return;
      const link = await createBrochureLink(await withToken(), tripId, {
        config: request,
        validDays,
        ...(lead ? { leadId: lead.id } : {}),
      });
      setCreated(`${window.location.origin}${link.path}`);
      setStatus('Link ready. Copy it now: it is shown only once.');
      await load();
    }, 'Unable to make the link.');

  const copy = () =>
    run(async () => {
      if (!created) return;
      if (!navigator.clipboard?.writeText) throw new Error('Select the link and copy it.');
      await navigator.clipboard.writeText(created);
      setStatus('Link copied.');
    }, 'Select the link and copy it.');

  const revoke = (id: string) =>
    run(async () => {
      await revokeBrochureLink(await withToken(), tripId, id);
      setConfirming(null);
      setStatus('The link no longer works.');
      await load();
    }, 'Unable to stop the link.');

  return (
    <section aria-labelledby="brochure-links" className="flex flex-col gap-gutter-sm">
      <h3 id="brochure-links" className="font-label text-label-lg text-admin-gray-900">
        Private link
      </h3>
      <p className="font-body text-body-sm text-admin-gray-600">
        Share this brochure as it looks now. Later edits do not change a link you already sent.
      </p>

      <label className={LABEL}>
        Works for
        <select
          value={validDays}
          onChange={(e) => setValidDays(Number(e.target.value))}
          className={INPUT}
        >
          {[3, 7, 14, 30, 90].map((days) => (
            <option key={days} value={days}>
              {days} days
            </option>
          ))}
        </select>
      </label>

      {lead ? (
        <div className="flex items-center justify-between gap-gutter-sm rounded-md bg-admin-gray-100 px-gutter-sm py-2">
          <p className="min-w-0 break-words font-body text-body-sm text-admin-gray-900">
            For the enquiry from {lead.fullName}
            {lead.organization ? `, ${lead.organization}` : ''}
          </p>
          <button type="button" onClick={() => setLead(null)} className={BUTTON}>
            Remove
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <label className={LABEL}>
            Enquiry (optional, for the revenue report)
            <input
              type="search"
              value={search}
              placeholder="Name, college or phone"
              onChange={(e) => setSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter') return;
                // The studio around this panel is itself a form.
                e.preventDefault();
                if (search.trim()) void findLeads();
              }}
              className={INPUT}
            />
          </label>
          <button
            type="button"
            disabled={busy || !search.trim()}
            onClick={() => void findLeads()}
            className={BUTTON}
          >
            Find enquiry
          </button>
          {matches?.length === 0 && (
            <p role="status" className="font-body text-body-sm text-admin-gray-600">
              No enquiry matches.
            </p>
          )}
          {matches?.map((match) => (
            <button
              key={match.id}
              type="button"
              onClick={() => {
                setLead(match);
                setMatches(null);
              }}
              className={`${BUTTON} !justify-start text-left`}
            >
              {match.fullName}
              {match.organization ? `, ${match.organization}` : ''}
            </button>
          ))}
        </div>
      )}

      <button
        type="button"
        disabled={busy || !request}
        onClick={() => void create()}
        className="min-h-[44px] rounded-md bg-admin-green-700 px-gutter-sm font-label text-label-md text-white disabled:opacity-60"
      >
        {busy ? 'Working…' : 'Make a private link'}
      </button>
      {!request && (
        <p className="font-body text-body-sm text-admin-gray-600">
          Fix the marked fields before making a link.
        </p>
      )}
      {created && (
        <div className="flex flex-col gap-2">
          <label className={LABEL}>
            New link
            <input readOnly value={created} onFocus={(e) => e.target.select()} className={INPUT} />
          </label>
          <button type="button" onClick={() => void copy()} className={BUTTON}>
            Copy link
          </button>
        </div>
      )}
      {error && (
        <p role="alert" className="font-body text-body-sm text-error">
          {error}
        </p>
      )}
      {status && (
        <p role="status" className="font-body text-body-sm text-admin-gray-900">
          {status}
        </p>
      )}

      {loadFailed && (
        <div className="flex items-center justify-between gap-gutter-sm">
          <p className="font-body text-body-sm text-admin-gray-600">
            Earlier links could not be loaded.
          </p>
          <button type="button" onClick={() => void load()} className={BUTTON}>
            Reload links
          </button>
        </div>
      )}

      {links.length > 0 && (
        <ul className="flex flex-col divide-y divide-admin-gray-200">
          {links.map((link) => {
            const name = link.preparedFor ?? 'Brochure without a client name';
            return (
              <li key={link.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
                <div className="min-w-0 flex-1 basis-48">
                  <p className="break-words font-label text-label-md text-admin-gray-900">{name}</p>
                  <p className="font-body text-body-sm text-admin-gray-600">
                    {STATE_LABEL[link.state]}
                    {link.state === 'ACTIVE' ? ` until ${day(link.expiresAt)}` : ''} ·{' '}
                    {times(link.openCount, 'opened')} · {times(link.downloadCount, 'downloaded')}
                    {link.hasEnquiry ? ' · linked to an enquiry' : ''}
                  </p>
                </div>
                {link.state === 'ACTIVE' &&
                  (confirming === link.id ? (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void revoke(link.id)}
                        className={`${BUTTON} !border-error !text-error`}
                      >
                        Stop now
                      </button>
                      <button type="button" onClick={() => setConfirming(null)} className={BUTTON}>
                        Keep
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      aria-label={`Stop the link for ${name}`}
                      onClick={() => setConfirming(link.id)}
                      className={BUTTON}
                    >
                      Stop link
                    </button>
                  ))}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

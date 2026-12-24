import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  createLinksForOwing,
  createShareLink,
  createSplitIdempotencyKey,
  endSplit,
  getSplit,
  recordSplitCollection,
  startSplit,
  type SharePaymentLink,
  type SplitCollectionPayload,
  type SplitPaymentMethod,
  type SplitSummary,
} from '../../../services/splitPaymentsApi';

interface SplitPaymentsPanelProps {
  bookingId: string;
  seatCount: number;
  balanceDueInr: number;
  tripTitle?: string;
  getToken: () => Promise<string | null>;
  onChanged?: () => Promise<void> | void;
}

const METHOD_OPTIONS: Array<{ value: SplitPaymentMethod; label: string }> = [
  { value: 'UPI', label: 'UPI' },
  { value: 'CASH', label: 'Cash' },
  { value: 'BANK_TRANSFER', label: 'Bank transfer' },
  { value: 'UPI_DIRECT', label: 'UPI (direct)' },
];

function formatRupees(amount: number): string {
  return `₹${amount.toLocaleString('en-IN')}`;
}

function formatLinkDate(iso: string): string {
  try {
    return new Intl.DateTimeFormat('en-IN', {
      day: 'numeric',
      month: 'short',
      timeZone: 'Asia/Kolkata',
    }).format(new Date(iso));
  } catch {
    return iso;
  }
}

export function SplitPaymentsPanel({
  bookingId,
  seatCount,
  balanceDueInr,
  tripTitle,
  getToken,
  onChanged,
}: SplitPaymentsPanelProps) {
  const [summary, setSummary] = useState<SplitSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [mode, setMode] = useState<'selected' | 'spread'>('selected');
  const [payerLabel, setPayerLabel] = useState('');
  const [method, setMethod] = useState<SplitPaymentMethod>('UPI');
  const [reference, setReference] = useState('');
  const [spreadInput, setSpreadInput] = useState('');
  const [confirmingEnd, setConfirmingEnd] = useState(false);
  const [shareLinks, setShareLinks] = useState<Record<string, SharePaymentLink>>({});
  const [bulkLinks, setBulkLinks] = useState<SharePaymentLink[]>([]);
  const [linkBusyId, setLinkBusyId] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Kept for the exact same form attempt so retries reuse the same Idempotency-Key.
  const attemptRef = useRef<{ signature: string; key: string } | null>(null);
  const inFlightRef = useRef(false);

  const load = useCallback(
    async (signal?: AbortSignal) => {
      setLoading(true);
      setError(null);
      try {
        const token = await getToken();
        if (!token) throw new Error('Your session has expired. Please sign in again.');
        const data = await getSplit(token, bookingId, signal);
        setSummary(data);
        setSelectedIds((prev) =>
          prev.filter((id) => data.shares.some((s) => s.id === id && s.dueInr > 0)),
        );
      } catch (err) {
        if (signal?.aborted) return;
        setError(err instanceof Error ? err.message : 'Could not load split payments.');
      } finally {
        if (!signal?.aborted) setLoading(false);
      }
    },
    [bookingId, getToken],
  );

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  const owingShares = useMemo(
    () => (summary ? summary.shares.filter((s) => s.dueInr > 0) : []),
    [summary],
  );

  const selectedTotal = useMemo(() => {
    if (!summary) return 0;
    const set = new Set(selectedIds);
    return summary.shares.reduce((sum, s) => (set.has(s.id) ? sum + s.dueInr : sum), 0);
  }, [summary, selectedIds]);

  const parsedSpread = useMemo(() => {
    const cleaned = spreadInput.replace(/[,\s₹]/g, '');
    const n = Number(cleaned);
    return Number.isInteger(n) && n > 0 ? n : 0;
  }, [spreadInput]);

  const submitTotal = mode === 'selected' ? selectedTotal : parsedSpread;

  const toggleShare = (id: string) => {
    setSelectedIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  };

  const selectAllOwing = () => {
    setSelectedIds(owingShares.map((s) => s.id));
  };

  const handleStart = async () => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const next = await startSplit(token, bookingId);
      setSummary(next);
      setSelectedIds([]);
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not start split payments.');
    } finally {
      setBusy(false);
    }
  };

  const handleEnd = async () => {
    setBusy(true);
    setError(null);
    setSuccess(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const next = await endSplit(token, bookingId);
      setSummary(next);
      setSelectedIds([]);
      setConfirmingEnd(false);
      setShareLinks({});
      setBulkLinks([]);
      attemptRef.current = null;
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not end split payments.');
    } finally {
      setBusy(false);
    }
  };

  const handleRecord = async (event: FormEvent) => {
    event.preventDefault();
    // A ref, not state: a fast second click must not send a second request.
    if (!summary || inFlightRef.current) return;
    setError(null);
    setSuccess(null);

    const payer = payerLabel.trim();
    if (payer.length < 2) {
      setError('Enter who paid (at least 2 characters).');
      return;
    }

    let payload: SplitCollectionPayload;
    if (mode === 'selected') {
      const selectedSet = new Set(selectedIds);
      const allocations = summary.shares
        .filter((s) => selectedSet.has(s.id) && s.dueInr > 0)
        .map((s) => ({ shareId: s.id, amountInr: s.dueInr }));
      if (allocations.length === 0) {
        setError('Select at least one traveller who still owes money.');
        return;
      }
      payload = {
        method,
        payerLabel: payer,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        allocations,
      };
    } else {
      if (parsedSpread <= 0) {
        setError('Enter a whole rupee amount greater than zero.');
        return;
      }
      payload = {
        method,
        payerLabel: payer,
        ...(reference.trim() ? { reference: reference.trim() } : {}),
        spreadAmountInr: parsedSpread,
      };
    }

    const signature = JSON.stringify({ bookingId, round: summary.splitRound, payload });
    if (!attemptRef.current || attemptRef.current.signature !== signature) {
      attemptRef.current = { signature, key: createSplitIdempotencyKey() };
    }
    const idempotencyKey = attemptRef.current.key;

    inFlightRef.current = true;
    setBusy(true);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const next = await recordSplitCollection(token, bookingId, payload, idempotencyKey);
      setSummary(next);
      setSelectedIds([]);
      setSpreadInput('');
      setReference('');
      attemptRef.current = null;
      setSuccess(`Recorded ${formatRupees(submitTotal)} from ${payer}`);
      await onChanged?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not record payment.');
    } finally {
      inFlightRef.current = false;
      setBusy(false);
    }
  };

  const copyText = async (text: string, key: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      setError('Could not copy to clipboard. Copy the link manually.');
    }
  };

  const handleCreateShareLink = async (shareId: string) => {
    setLinkBusyId(shareId);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const link = await createShareLink(token, bookingId, shareId);
      setShareLinks((prev) => ({ ...prev, [shareId]: link }));
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              shares: prev.shares.map((s) =>
                s.id === shareId
                  ? { ...s, linkActive: true, linkExpiresAt: link.expiresAt }
                  : s,
              ),
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create payment link.');
    } finally {
      setLinkBusyId(null);
    }
  };

  const handleCreateAllLinks = async () => {
    setLinkBusyId('__all__');
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has expired. Please sign in again.');
      const res = await createLinksForOwing(token, bookingId);
      setBulkLinks(res.links);
      const byId: Record<string, SharePaymentLink> = {};
      for (const link of res.links) {
        byId[link.shareId] = link;
      }
      setShareLinks((prev) => ({ ...prev, ...byId }));
      setSummary((prev) =>
        prev
          ? {
              ...prev,
              shares: prev.shares.map((s) =>
                byId[s.id]
                  ? { ...s, linkActive: true, linkExpiresAt: byId[s.id].expiresAt }
                  : s,
              ),
            }
          : prev,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create payment links.');
    } finally {
      setLinkBusyId(null);
    }
  };

  const tripName = tripTitle?.trim() || 'your trip';
  const displayBalance = summary ? summary.bookingBalanceDueInr : balanceDueInr;

  return (
    <section aria-label="Split payments" className="studio-card space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-sm font-semibold text-admin-gray-900">Split payments</h3>
          {summary?.active && summary.splitRound !== null && (
            <p className="text-xs text-admin-gray-500">
              Round {summary.splitRound}
              {summary.closedRounds > 0 ? ` · ${summary.closedRounds} earlier round(s) closed` : ''}
            </p>
          )}
        </div>
        {summary?.active && !confirmingEnd && (
          <button
            type="button"
            onClick={() => setConfirmingEnd(true)}
            disabled={busy}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
          >
            End split
          </button>
        )}
      </div>

      {error && (
        <p
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800"
        >
          {error}
        </p>
      )}

      {success && (
        <p
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800"
        >
          {success}
        </p>
      )}

      {loading && !summary && (
        <p aria-busy="true" className="text-sm text-admin-gray-500">
          Loading split payments…
        </p>
      )}

      {!loading && summary && !summary.active && (
        <div className="space-y-3">
          <p className="text-sm text-admin-gray-700">
            Divide the balance of <span className="tabular-nums font-medium">{formatRupees(displayBalance)}</span>{' '}
            across {seatCount} travellers so each payment is recorded against the right person.
          </p>
          <button
            type="button"
            onClick={() => void handleStart()}
            disabled={busy || displayBalance <= 0}
            className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50 sm:w-auto"
          >
            Split balance per traveller
          </button>
        </div>
      )}

      {summary && summary.active && (
        <div className="space-y-4">
          {confirmingEnd && (
            <div className="space-y-2 rounded-xl border border-amber-300 bg-amber-50 p-3">
              <p className="text-sm font-medium text-amber-900">
                End the split? Payments stay recorded.
              </p>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleEnd()}
                  disabled={busy}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-amber-800 px-4 text-sm font-semibold text-white hover:bg-amber-900 disabled:opacity-50"
                >
                  Confirm end split
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmingEnd(false)}
                  disabled={busy}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <dl className="grid grid-cols-3 gap-2">
            <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 py-2">
              <dt className="text-xs text-admin-gray-500">Amount</dt>
              <dd className="text-sm font-semibold tabular-nums text-admin-gray-900">
                {formatRupees(summary.totalAmountInr)}
              </dd>
            </div>
            <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 py-2">
              <dt className="text-xs text-admin-gray-500">Paid</dt>
              <dd className="text-sm font-semibold tabular-nums text-emerald-800">
                {formatRupees(summary.totalPaidInr)}
              </dd>
            </div>
            <div className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-3 py-2">
              <dt className="text-xs text-admin-gray-500">Still due</dt>
              <dd className="text-sm font-semibold tabular-nums text-amber-800">
                {formatRupees(summary.totalDueInr)}
              </dd>
            </div>
          </dl>

          <div className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h4 className="text-xs font-semibold uppercase tracking-wide text-admin-gray-600">
                Traveller shares
              </h4>
              {owingShares.length > 0 && (
                <div className="flex flex-wrap items-center gap-1">
                  <button
                    type="button"
                    disabled={busy || linkBusyId !== null}
                    onClick={() => void handleCreateAllLinks()}
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-admin-gray-300 bg-white px-2.5 text-xs font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
                  >
                    {linkBusyId === '__all__' ? 'Creating…' : 'Links for everyone who owes'}
                  </button>
                  <button
                    type="button"
                    onClick={selectAllOwing}
                    className="inline-flex min-h-[44px] items-center rounded-xl px-2.5 text-xs font-medium text-admin-green-700 hover:bg-admin-gray-50"
                  >
                    Select all owing
                  </button>
                </div>
              )}
            </div>

            {bulkLinks.length > 0 && (
              <div className="space-y-2 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold text-admin-gray-700">
                    Payment links ({bulkLinks.length})
                  </p>
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(
                        bulkLinks.map((l) => `${l.label} \u2013 ${l.url}`).join('\n'),
                        '__all__',
                      )
                    }
                    className="inline-flex min-h-[44px] items-center rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-medium text-admin-gray-800 hover:bg-admin-gray-50"
                  >
                    {copiedKey === '__all__' ? 'Copied all' : 'Copy all'}
                  </button>
                </div>
                <ul className="space-y-1 text-xs text-admin-gray-700">
                  {bulkLinks.map((link) => (
                    <li key={link.shareId} className="truncate font-mono">
                      <span className="font-sans font-medium text-admin-gray-900">
                        {link.label}
                      </span>{' '}
                      – {link.url}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <ul className="divide-y divide-admin-gray-200 rounded-xl border border-admin-gray-200 bg-white">
              {summary.shares.map((share) => {
                const isPaid = share.dueInr === 0;
                const checked = selectedIds.includes(share.id);
                const activeLink = shareLinks[share.id];
                const waHref = activeLink
                  ? `https://wa.me/?text=${encodeURIComponent(`Hi ${share.label}, here is your payment link for ${tripName}: ${activeLink.url}`)}`
                  : '';
                return (
                  <li key={share.id} className="space-y-2 px-3 py-2.5">
                    <div className="flex items-center justify-between gap-3">
                      <label className="flex min-h-[44px] min-w-0 flex-1 cursor-pointer items-center gap-3">
                        <input
                          type="checkbox"
                          aria-label={`Select ${share.label}`}
                          checked={checked}
                          disabled={isPaid || busy}
                          onChange={() => toggleShare(share.id)}
                          className="h-4 w-4 rounded border-admin-gray-300 text-admin-green-700 disabled:opacity-40"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium text-admin-gray-900">
                            {share.label}
                          </span>
                          <span className="block text-xs tabular-nums text-admin-gray-500">
                            Paid {formatRupees(share.paidInr)} of {formatRupees(share.amountInr)}
                          </span>
                        </span>
                      </label>
                      <div className="flex shrink-0 items-center gap-2">
                        {!isPaid && share.linkActive && share.linkExpiresAt && (
                          <span className="hidden rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 sm:inline-block">
                            {`Link active until ${formatLinkDate(share.linkExpiresAt)}`}
                          </span>
                        )}
                        <span
                          className={`rounded-full border px-2.5 py-1 text-xs font-medium tabular-nums ${
                            isPaid
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-amber-300 bg-amber-50 text-amber-800'
                          }`}
                        >
                          {isPaid ? 'Paid' : `${formatRupees(share.dueInr)} due`}
                        </span>
                      </div>
                    </div>

                    {!isPaid && (
                      <div className="space-y-2 pl-7">
                        {share.linkActive && share.linkExpiresAt && (
                          <span className="inline-block rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-800 sm:hidden">
                            {`Link active until ${formatLinkDate(share.linkExpiresAt)}`}
                          </span>
                        )}
                        {!activeLink ? (
                          <button
                            type="button"
                            aria-label={`Create payment link for ${share.label}`}
                            disabled={busy || linkBusyId !== null}
                            onClick={() => void handleCreateShareLink(share.id)}
                            className="inline-flex min-h-[44px] items-center rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50"
                          >
                            {linkBusyId === share.id ? 'Creating…' : 'Payment link'}
                          </button>
                        ) : (
                          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                            <input
                              type="text"
                              readOnly
                              aria-label={`Payment link for ${share.label}`}
                              value={activeLink.url}
                              className="min-h-[44px] min-w-0 flex-1 rounded-xl border border-admin-gray-300 bg-admin-gray-50 px-3 font-mono text-base text-admin-gray-800 sm:text-xs"
                            />
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => void copyText(activeLink.url, share.id)}
                                className="inline-flex min-h-[44px] items-center rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-medium text-admin-gray-800 hover:bg-admin-gray-50"
                              >
                                {copiedKey === share.id ? 'Copied' : 'Copy'}
                              </button>
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[44px] items-center rounded-xl border border-emerald-300 bg-emerald-50 px-3 text-xs font-medium text-emerald-900 hover:bg-emerald-100"
                              >
                                WhatsApp
                              </a>
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>

          {owingShares.length > 0 && (
            <form
              onSubmit={(e) => void handleRecord(e)}
              className="space-y-3 rounded-xl border border-admin-gray-200 bg-admin-gray-50 p-3.5"
            >
              <h4 className="text-sm font-semibold text-admin-gray-900">Record a payment</h4>

              <label className="block space-y-1">
                <span className="text-xs font-medium text-admin-gray-700">Who paid</span>
                <input
                  type="text"
                  required
                  value={payerLabel}
                  onChange={(e) => setPayerLabel(e.target.value)}
                  placeholder="Company name or traveller"
                  className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                />
              </label>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-admin-gray-700">How</span>
                  <select
                    value={method}
                    onChange={(e) => setMethod(e.target.value as SplitPaymentMethod)}
                    className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                  >
                    {METHOD_OPTIONS.map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="block space-y-1">
                  <span className="text-xs font-medium text-admin-gray-700">
                    Reference (optional)
                  </span>
                  <input
                    type="text"
                    value={reference}
                    onChange={(e) => setReference(e.target.value)}
                    placeholder="UTR or receipt no."
                    className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900"
                  />
                </label>
              </div>

              <fieldset className="space-y-2">
                <legend className="text-xs font-medium text-admin-gray-700">How to apply</legend>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-admin-gray-800">
                  <input
                    type="radio"
                    name="split-payment-mode"
                    checked={mode === 'selected'}
                    onChange={() => setMode('selected')}
                    className="h-4 w-4 text-admin-green-700"
                  />
                  <span>Pay the selected travellers&apos; full dues</span>
                </label>
                <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 text-sm text-admin-gray-800">
                  <input
                    type="radio"
                    name="split-payment-mode"
                    checked={mode === 'spread'}
                    onChange={() => setMode('spread')}
                    className="h-4 w-4 text-admin-green-700"
                  />
                  <span>Spread an amount across everyone who owes</span>
                </label>
              </fieldset>

              {mode === 'spread' && (
                <label className="block space-y-1">
                  <span className="text-xs font-medium text-admin-gray-700">Amount (₹)</span>
                  <input
                    type="number"
                    inputMode="numeric"
                    min={1}
                    max={summary.totalDueInr}
                    value={spreadInput}
                    onChange={(e) => setSpreadInput(e.target.value)}
                    placeholder="e.g. 5000"
                    className="min-h-[44px] w-full rounded-xl border border-admin-gray-300 bg-white px-3 text-base tabular-nums text-admin-gray-900"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={busy || submitTotal <= 0}
                className="inline-flex min-h-[44px] w-full items-center justify-center rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white hover:bg-admin-green-800 disabled:opacity-50"
              >
                {`Record ${formatRupees(submitTotal)}`}
              </button>
            </form>
          )}
        </div>
      )}
    </section>
  );
}

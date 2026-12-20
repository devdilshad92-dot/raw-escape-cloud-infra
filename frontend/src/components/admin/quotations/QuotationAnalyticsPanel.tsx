import { ChevronDown } from 'lucide-react';
import { useEffect, useId, useState } from 'react';
import { fetchQuotationAnalytics } from '../../../services/customersApi';
import type { QuotationAnalytics } from '../../../types/customers';
import { formatInr } from './quotationDraft';

const PERIODS = [
  { days: 30, label: 'Last 30 days' },
  { days: 90, label: 'Last 90 days' },
  { days: 365, label: 'Last 12 months' },
];

function share(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)}% of sent` : '';
}

function duration(hours: number | null): string {
  if (hours === null) return 'No data yet';
  if (hours < 1) return 'Under an hour';
  if (hours < 48) return `${Math.round(hours)} ${Math.round(hours) === 1 ? 'hour' : 'hours'}`;
  return `${Math.round(hours / 24)} days`;
}

/** How sent proposals do. Closed until asked for, so the list stays first on a phone. */
export function QuotationAnalyticsPanel({ getToken }: { getToken: () => Promise<string | null> }) {
  const panelId = useId();
  const [open, setOpen] = useState(false);
  const [days, setDays] = useState(90);
  const [attempt, setAttempt] = useState(0);
  const [data, setData] = useState<QuotationAnalytics | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setData(null);
    setError(null);
    void (async () => {
      try {
        const token = await getToken();
        if (!token) throw new Error('Administrator session expired. Please sign in again.');
        const next = await fetchQuotationAnalytics(token, days, controller.signal);
        if (!controller.signal.aborted) setData(next);
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err instanceof Error ? err.message : 'Unable to load proposal numbers.');
      }
    })();
    return () => controller.abort();
  }, [open, days, attempt, getToken]);

  const steps = data
    ? [
        { label: 'Sent', value: data.sent, note: '' },
        { label: 'Opened', value: data.opened, note: share(data.opened, data.sent) },
        { label: 'PDF downloaded', value: data.downloaded, note: share(data.downloaded, data.sent) },
        {
          label: 'Asked for changes',
          value: data.changesRequested,
          note: share(data.changesRequested, data.sent),
        },
        { label: 'Accepted', value: data.accepted, note: share(data.accepted, data.sent) },
        { label: 'Declined', value: data.declined, note: share(data.declined, data.sent) },
      ]
    : [];

  return (
    <div className="rounded-xl border border-admin-gray-200">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((prev) => !prev)}
        className="flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3.5 text-left font-label text-label-md text-admin-gray-900 hover:bg-admin-gray-100"
      >
        How proposals are doing
        <ChevronDown
          className={`h-4 w-4 shrink-0 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>
      <div id={panelId} hidden={!open} className="space-y-4 px-3.5 pb-4 pt-2">
        <label className="flex max-w-xs flex-col gap-1 font-label text-label-sm text-admin-gray-500">
          First sent in
          <select
            value={days}
            onChange={(e) => setDays(Number(e.target.value))}
            className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-3 text-base text-admin-gray-900"
          >
            {PERIODS.map((period) => (
              <option key={period.days} value={period.days}>
                {period.label}
              </option>
            ))}
          </select>
        </label>

        {error ? (
          <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-error">
            <span>{error}</span>
            <button
              type="button"
              onClick={() => setAttempt((prev) => prev + 1)}
              className="min-h-[44px] rounded-lg border border-admin-gray-200 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900"
            >
              Try again
            </button>
          </div>
        ) : !data ? (
          <p aria-busy="true" className="text-sm text-admin-gray-500">
            Loading proposal numbers…
          </p>
        ) : data.sent === 0 ? (
          <p className="text-sm text-admin-gray-500">No quotations were first sent in this period.</p>
        ) : (
          <>
            <dl className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3 lg:grid-cols-6">
              {steps.map((step) => (
                <div key={step.label} className="flex flex-col">
                  <dt className="text-xs text-admin-gray-500">{step.label}</dt>
                  <dd className="text-2xl font-semibold tabular-nums text-admin-gray-900">
                    {step.value}
                  </dd>
                  {step.note && (
                    <dd className="text-xs tabular-nums text-admin-gray-500">{step.note}</dd>
                  )}
                </div>
              ))}
            </dl>
            <dl className="grid grid-cols-1 gap-x-4 gap-y-2 border-t border-admin-gray-200 pt-3 text-sm sm:grid-cols-3">
              <div>
                <dt className="text-xs text-admin-gray-500">Accepted value</dt>
                <dd className="font-semibold tabular-nums text-admin-gray-900">
                  {formatInr(data.acceptedTotalInr)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-admin-gray-500">Usual time to open</dt>
                <dd className="font-semibold text-admin-gray-900">
                  {duration(data.medianHoursToOpen)}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-admin-gray-500">Usual time to accept</dt>
                <dd className="font-semibold text-admin-gray-900">
                  {duration(data.medianHoursToAccept)}
                </dd>
              </div>
            </dl>
            <p className="text-xs text-admin-gray-500">
              Opens and downloads come from customer links only. {data.acceptedOnline} of{' '}
              {data.accepted} accepted through the link. Accepted value is not money received.
            </p>
          </>
        )}
      </div>
    </div>
  );
}

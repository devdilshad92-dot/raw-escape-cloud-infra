import { RefreshCw } from 'lucide-react';
import { useId, useState, type ReactNode } from 'react';

export const INSIGHT_BTN =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-admin-gray-300 bg-white px-4 text-sm font-semibold text-admin-gray-800 hover:border-admin-green-700 hover:text-admin-green-800 disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-admin-green-600';
export const INSIGHT_PRIMARY =
  'inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-admin-green-700 px-4 text-sm font-semibold text-white disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-green-600';
export const INSIGHT_INPUT =
  'min-h-[44px] w-full min-w-0 rounded-xl border border-admin-gray-300 bg-white px-3 text-base text-admin-gray-900';
export const INSIGHT_LABEL = 'text-xs font-semibold text-admin-gray-700';

const BADGES = {
  good: 'bg-admin-green-100 text-admin-green-700',
  warn: 'bg-warning-container text-warning',
  bad: 'bg-error-container text-danger-ink',
  plain: 'bg-admin-gray-100 text-admin-gray-700',
} as const;

export function Badge({ tone, children }: { tone: keyof typeof BADGES; children: ReactNode }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full px-2.5 py-0.5 font-mono text-[11px] font-semibold uppercase tracking-[0.04em] ${BADGES[tone]}`}
    >
      {children}
    </span>
  );
}

export function Alert({ children }: { children: ReactNode }) {
  return (
    <p
      role="alert"
      className="rounded-xl border border-error-container bg-error-container/30 px-4 py-2.5 text-sm text-danger-ink"
    >
      {children}
    </p>
  );
}

export function Done({ children }: { children: ReactNode }) {
  return (
    <p
      role="status"
      className="rounded-xl border border-admin-green-200 bg-admin-green-50 px-4 py-2.5 text-sm text-admin-green-800"
    >
      {children}
    </p>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return (
    <p className="rounded-xl border border-admin-gray-200 bg-admin-gray-50 px-4 py-3 text-sm text-admin-gray-600">
      {children}
    </p>
  );
}

export function Figure({ label, value, bad }: { label: string; value: ReactNode; bad?: boolean }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs text-admin-gray-500">{label}</dt>
      <dd
        className={`break-words font-semibold tabular-nums ${bad ? 'text-danger-ink' : 'text-admin-gray-900'}`}
      >
        {value}
      </dd>
    </div>
  );
}

interface InsightSectionProps {
  title: string;
  description: string;
  calculatedAt?: string;
  isLoading: boolean;
  hasData: boolean;
  error: string | null;
  onRefresh: () => void;
  children: ReactNode;
}

/** Heading, refresh, loading and error states shared by every calculated section. */
export function InsightSection({
  title,
  description,
  calculatedAt,
  isLoading,
  hasData,
  error,
  onRefresh,
  children,
}: InsightSectionProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
          <h2 id={headingId} className="font-headline text-headline-sm text-admin-gray-900">
            {title}
          </h2>
          <p className="text-sm text-admin-gray-600">{description}</p>
          {calculatedAt && (
            <p className="font-mono text-xs text-admin-gray-500">
              Calculated{' '}
              {new Date(calculatedAt).toLocaleTimeString('en-IN', {
                hour: 'numeric',
                minute: '2-digit',
              })}
            </p>
          )}
        </div>
        <button type="button" disabled={isLoading} onClick={onRefresh} className={INSIGHT_BTN}>
          <RefreshCw
            className={`h-4 w-4 ${isLoading ? 'motion-safe:animate-spin' : ''}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>
      {error && <Alert>{error}</Alert>}
      {isLoading && !hasData ? (
        <div
          aria-busy="true"
          aria-label={`Loading ${title}`}
          className="h-40 rounded-2xl border border-admin-gray-200 bg-white motion-safe:animate-pulse"
        />
      ) : (
        hasData && children
      )}
    </section>
  );
}

/** A message staff can change and send themselves. Nothing is sent from here. */
export function MessageDraft({
  phone,
  text,
  label,
}: {
  phone: string | null;
  text: string;
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(text);
  const [copied, setCopied] = useState(false);
  const digits = (phone ?? '').replace(/\D+/g, '');

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(draft);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };

  if (!open) {
    return (
      <button
        type="button"
        aria-label={`Message ${label}`}
        onClick={() => {
          setDraft(text);
          setOpen(true);
        }}
        className={INSIGHT_BTN}
      >
        Message
      </button>
    );
  }
  return (
    <div className="flex w-full flex-col gap-2">
      <textarea
        aria-label={`Message to ${label}`}
        rows={4}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          setCopied(false);
        }}
        className="w-full rounded-xl border border-admin-gray-300 bg-white px-3 py-2 text-base text-admin-gray-900"
      />
      <div className="flex flex-wrap gap-2">
        {digits && (
          <a
            href={`https://wa.me/${digits}?text=${encodeURIComponent(draft)}`}
            target="_blank"
            rel="noopener noreferrer"
            className={INSIGHT_PRIMARY}
          >
            Open WhatsApp
          </a>
        )}
        <button type="button" onClick={() => void copy()} className={INSIGHT_BTN}>
          {copied ? 'Copied' : 'Copy'}
        </button>
        <button type="button" onClick={() => setOpen(false)} className={INSIGHT_BTN}>
          Close
        </button>
      </div>
    </div>
  );
}

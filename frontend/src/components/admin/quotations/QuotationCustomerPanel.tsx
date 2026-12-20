import { Copy, Download, Link2, MessageCircle, MessageSquareText, Trash2 } from 'lucide-react';
import { useState } from 'react';
import type { QuotationResponse } from '../../../types/customers';
import { formatIsoDate } from '../../../utils/batchLifecycle';
import { formatInr, hasActiveLink } from './quotationDraft';

const BUTTON =
  'inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-admin-gray-300 bg-white px-3 font-label text-xs font-semibold text-admin-gray-900 hover:bg-admin-gray-100 disabled:opacity-60 md:min-h-[36px]';

const formatMoment = (iso: string): string =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

interface QuotationCustomerPanelProps {
  quotation: QuotationResponse;
  /** Full link, known only right after it was created. */
  link: string | null;
  busy: boolean;
  onCreateLink: () => void;
  onRemoveLink: () => void;
  onSendLink: () => void;
  onDownloadRevision: (revision: number) => void;
}

/** Customer link, what the customer did with it, and the copies that were issued. */
export function QuotationCustomerPanel({
  quotation: q,
  link,
  busy,
  onCreateLink,
  onRemoveLink,
  onSendLink,
  onDownloadRevision,
}: QuotationCustomerPanelProps) {
  const [copyState, setCopyState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [confirmReplace, setConfirmReplace] = useState(false);
  const { activity } = q;
  const linkActive = hasActiveLink(q);

  if (q.versions.length === 0) {
    return q.status === 'DRAFT' ? null : (
      <p className="rounded-xl bg-admin-gray-50 px-3 py-2 text-xs text-admin-gray-600">
        Sent before copies were kept. The PDF is reprinted from today&apos;s details and marked as
        a reprint. Revise and send it again to keep a copy and share a link.
      </p>
    );
  }

  const copy = async () => {
    if (!link) return;
    try {
      await navigator.clipboard.writeText(link);
      setCopyState('copied');
    } catch {
      setCopyState('failed');
    }
  };

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-admin-gray-50 p-3">
      {activity.changeRequest && (
        <div className="rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <p className="flex items-center gap-1.5 font-semibold">
            <MessageSquareText className="h-4 w-4" aria-hidden="true" />
            Customer asked for changes
            {activity.changeRequestedAt ? ` · ${formatMoment(activity.changeRequestedAt)}` : ''}
          </p>
          <p className="mt-1 whitespace-pre-line break-words">{activity.changeRequest}</p>
        </div>
      )}

      {(linkActive || activity.openCount > 0) && (
        <p className="text-xs tabular-nums text-admin-gray-700">
          {activity.openCount === 0
            ? 'Customer has not opened the link yet.'
            : `Opened ${activity.openCount} time${activity.openCount === 1 ? '' : 's'}${
                activity.lastOpenedAt ? `, last ${formatMoment(activity.lastOpenedAt)}` : ''
              } · PDF downloaded ${activity.downloadCount} time${
                activity.downloadCount === 1 ? '' : 's'
              }`}
        </p>
      )}

      {link && (
        <div className="flex flex-col gap-2">
          <label className="flex flex-col gap-1 text-xs font-medium text-admin-gray-700">
            Private link for {q.reference}
            <input
              type="text"
              readOnly
              value={link}
              onFocus={(e) => e.target.select()}
              className="min-h-[44px] w-full rounded-lg border border-admin-gray-300 bg-white px-3 font-mono text-base text-admin-gray-900 md:text-xs"
            />
          </label>
          <p className="text-xs text-admin-gray-600">
            Anyone with this link can read and accept the quotation. It is shown only now; make a
            new one if you lose it.
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => void copy()} className={BUTTON}>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              {copyState === 'copied' ? 'Copied' : 'Copy link'}
            </button>
            <button type="button" onClick={onSendLink} className={BUTTON}>
              <MessageCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Send link on WhatsApp
            </button>
          </div>
          {copyState === 'failed' && (
            <p role="alert" className="text-xs text-error">
              Copying was blocked. Select the link and copy it yourself.
            </p>
          )}
        </div>
      )}

      {confirmReplace ? (
        <div className="flex flex-col gap-2 text-sm text-admin-gray-800">
          <p>The link you sent earlier will stop working. Make a new one?</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setConfirmReplace(false);
                setCopyState('idle');
                onCreateLink();
              }}
              className={BUTTON}
            >
              Yes, replace it
            </button>
            <button type="button" onClick={() => setConfirmReplace(false)} className={BUTTON}>
              Keep the old link
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => (linkActive ? setConfirmReplace(true) : onCreateLink())}
            className={BUTTON}
          >
            <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
            {linkActive ? 'Make a new link' : 'Create customer link'}
          </button>
          {linkActive && (
            <button type="button" disabled={busy} onClick={onRemoveLink} className={BUTTON}>
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Turn off link
            </button>
          )}
        </div>
      )}

      <details>
        <summary className="flex min-h-[44px] cursor-pointer items-center text-xs font-semibold text-admin-gray-800 md:min-h-[32px]">
          Issued copies ({q.versions.length})
        </summary>
        <ul className="flex flex-col gap-2">
          {q.versions.map((version) => (
            <li
              key={version.revision}
              className="flex flex-wrap items-center justify-between gap-2 text-xs tabular-nums text-admin-gray-700"
            >
              <span>
                Revision {version.revision} · {formatInr(version.totalInr)} · sent{' '}
                {formatMoment(version.issuedAt)} · valid until {formatIsoDate(version.validUntil)}
              </span>
              <button
                type="button"
                disabled={busy}
                aria-label={`Download revision ${version.revision} of ${q.reference}`}
                onClick={() => onDownloadRevision(version.revision)}
                className={BUTTON}
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                PDF
              </button>
            </li>
          ))}
        </ul>
      </details>
    </div>
  );
}

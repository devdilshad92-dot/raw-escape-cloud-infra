import { useEffect, useState } from 'react';
import { useEscapeKey } from '../../../hooks/useEscapeKey';
import { fetchAdminBrochurePreview } from '../../../services/brochureApi';
import type { AdminTrip } from '../../../types/admin';
import type { BrochureTemplateKey } from '../../../types/brochure';
import { CloseIcon } from '../../common/Icons';

const PREVIEW_DOCUMENT_WIDTH = 860;

interface BrochureHtmlPreviewDialogProps {
  /** Published (or selected) trip to render. */
  trip: AdminTrip;
  /** Template key to preview; `null` renders the trip's own saved brochure design. */
  template: BrochureTemplateKey | null;
  /** Display label shown in the dialog heading and accessible names. */
  label: string;
  getToken: () => Promise<string | null>;
  onClose: () => void;
}

/** Shared sandboxed HTML preview dialog for brochure editions in Brochure Studio. */
export function BrochureHtmlPreviewDialog({
  trip,
  template,
  label,
  getToken,
  onClose,
}: BrochureHtmlPreviewDialogProps) {
  const [html, setHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEscapeKey(true, onClose);

  useEffect(() => {
    const controller = new AbortController();
    setLoading(true);
    setError(null);
    setHtml(null);

    void (async () => {
      try {
        const token = await getToken();
        if (controller.signal.aborted) return;
        if (!token) {
          throw new Error('Your session has ended. Sign in again.');
        }
        const rendered = await fetchAdminBrochurePreview(
          token,
          trip.id,
          template ? { template } : {},
          controller.signal,
        );
        if (!controller.signal.aborted) setHtml(rendered);
      } catch (err) {
        if (!controller.signal.aborted) {
          setError(err instanceof Error ? err.message : 'Unable to render the preview.');
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();

    return () => controller.abort();
  }, [getToken, template, trip.id]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Preview ${label}`}
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-3 sm:p-6"
      onClick={onClose}
    >
      <div
        className="flex h-[85vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-admin-gray-200 bg-white shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-admin-gray-200 px-4 py-3">
          <div className="min-w-0">
            <h4 className="truncate font-semibold text-sm text-admin-gray-900">{label}</h4>
            <p className="truncate font-mono text-[12px] text-admin-gray-500">{trip.title}</p>
          </div>
          <button
            type="button"
            aria-label="Close preview"
            onClick={onClose}
            className="flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg border border-admin-gray-200 bg-white text-admin-gray-800 hover:bg-admin-gray-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-700"
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="relative flex-1 overflow-auto bg-admin-gray-100">
          {loading && (
            <p className="p-6 font-body text-body-md text-admin-gray-600">Preparing preview…</p>
          )}
          {error && (
            <p role="alert" className="p-6 font-body text-body-md text-error">
              {error}
            </p>
          )}
          {html && !loading && (
            <iframe
              title={`Brochure preview: ${label}`}
              sandbox=""
              srcDoc={html}
              style={{ width: PREVIEW_DOCUMENT_WIDTH }}
              className="mx-auto block h-full min-h-[36rem] border-0 bg-white"
            />
          )}
        </div>
      </div>
    </div>
  );
}

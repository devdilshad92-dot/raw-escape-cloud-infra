import { useEffect, useRef, useState } from 'react';
import { downloadAdminBrochure, type BrochureFile } from '../../../services/brochureApi';
import type { AdminBrochureRequest } from '../../../types/brochure';
import { PdfViewer } from './PdfViewer';
import { pdfButtonClass } from './pdfButtonClass';

export interface RenderedPrintPreview extends BrochureFile {
  requestKey: string;
}

interface PrintPreviewProps {
  tripId: string;
  requestKey: string | null;
  request: AdminBrochureRequest | null;
  getToken: () => Promise<string | null>;
  isActive: boolean;
  rendered: RenderedPrintPreview | null;
  onRendered: (file: RenderedPrintPreview | null) => void;
}

function errorMessage(err: unknown, fallback: string): string {
  return err instanceof Error && err.message ? err.message : fallback;
}

/** The PDF the server really generates. It renders on request only, never while typing. */
export function PrintPreview({
  tripId,
  requestKey,
  request,
  getToken,
  isActive,
  rendered,
  onRendered,
}: PrintPreviewProps) {
  const [isLoading, setIsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasAutoLoaded = useRef(false);
  const pending = useRef<AbortController | null>(null);

  useEffect(() => () => pending.current?.abort(), []);

  const renderPdf = async () => {
    if (!request || !requestKey) return;
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setIsLoading(true);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Your session has ended. Sign in again.');
      const file = await downloadAdminBrochure(token, tripId, request, controller.signal);
      // A newer request replaces this one, even if this answer arrives later.
      if (!controller.signal.aborted) onRendered({ ...file, requestKey });
    } catch (err) {
      if (!controller.signal.aborted) {
        setError(errorMessage(err, 'Unable to render the print preview.'));
      }
    } finally {
      if (!controller.signal.aborted) setIsLoading(false);
    }
  };
  const renderRef = useRef(renderPdf);
  useEffect(() => {
    renderRef.current = renderPdf;
  });

  useEffect(() => {
    if (!isActive || hasAutoLoaded.current || !requestKey) return;
    hasAutoLoaded.current = true;
    void renderRef.current();
  }, [isActive, requestKey]);

  const isOutOfDate = Boolean(rendered && rendered.requestKey !== requestKey);

  return (
    <div className="flex flex-1 min-h-0 flex-col">
      <div className="flex flex-wrap items-center gap-2 border-b border-admin-gray-200 bg-white px-3 py-2">
        <button
          type="button"
          disabled={!requestKey}
          onClick={() => void renderPdf()}
          className={pdfButtonClass}
        >
          {error ? 'Retry' : 'Refresh'}
        </button>
        <span aria-live="polite" className="font-label text-label-sm text-admin-gray-900">
          {isLoading ? (
            'Generating PDF…'
          ) : isOutOfDate ? (
            <span className="rounded bg-amber-100 px-2 py-1 text-amber-900">Out of date</span>
          ) : null}
        </span>
      </div>
      {error && (
        <p
          role="alert"
          className="m-gutter-md rounded-md bg-error-container px-gutter-md py-gutter-sm font-body text-body-sm text-on-error-container"
        >
          {error}
        </p>
      )}
      {rendered ? (
        <PdfViewer blob={rendered.blob} />
      ) : (
        !isLoading &&
        !error && (
          <p className="p-gutter-lg font-body text-body-md text-admin-gray-500">
            {requestKey
              ? 'Press Refresh to generate the PDF.'
              : 'Fix the highlighted fields to generate the PDF.'}
          </p>
        )
      )}
    </div>
  );
}

import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { useEffect, useRef, useState } from 'react';
import { pdfButtonClass } from './pdfButtonClass';

const ZOOM_STEP = 0.25;
const MIN_ZOOM = 0.5;
const MAX_ZOOM = 3;
const MAX_PIXEL_RATIO = 2;
const PAGE_PADDING_PX = 24;

/** PDF.js is large, so it loads only when someone opens a print preview. */
async function loadPdfJs() {
  const [pdfjs, worker] = await Promise.all([
    import('pdfjs-dist/legacy/build/pdf.mjs'),
    import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
  ]);
  pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
  return pdfjs;
}

function formatSize(bytes: number): string {
  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Shows one page of a PDF at a time, with paging and zoom. */
export function PdfViewer({ blob }: { blob: Blob }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [width, setWidth] = useState(0);
  const [failed, setFailed] = useState(false);
  const scrollRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const url = URL.createObjectURL(blob);
    setBlobUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [blob]);

  useEffect(() => {
    let cancelled = false;
    let task: PDFDocumentLoadingTask | null = null;
    setFailed(false);
    void (async () => {
      try {
        const [pdfjs, data] = await Promise.all([loadPdfJs(), blob.arrayBuffer()]);
        if (cancelled) return;
        task = pdfjs.getDocument({ data });
        const loaded = await task.promise;
        if (cancelled) return;
        setPdf(loaded);
        setPage((current) => Math.min(current, loaded.numPages));
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      setPdf(null);
      void task?.destroy();
    };
  }, [blob]);

  useEffect(() => {
    const element = scrollRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => setWidth(entry.contentRect.width));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!pdf || page > pdf.numPages) return;
    let cancelled = false;
    let task: RenderTask | null = null;
    void (async () => {
      try {
        const pdfPage = await pdf.getPage(page);
        const canvas = canvasRef.current;
        if (cancelled || !canvas) return;
        const base = pdfPage.getViewport({ scale: 1 });
        const fit = width > PAGE_PADDING_PX ? (width - PAGE_PADDING_PX) / base.width : 1;
        const cssScale = fit * zoom;
        const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO);
        const viewport = pdfPage.getViewport({ scale: cssScale * ratio });
        canvas.width = Math.floor(viewport.width);
        canvas.height = Math.floor(viewport.height);
        canvas.style.width = `${Math.floor(base.width * cssScale)}px`;
        canvas.style.height = `${Math.floor(base.height * cssScale)}px`;
        task = pdfPage.render({ canvas, viewport });
        await task.promise;
      } catch {
        // Cancelling a render for a newer page or zoom also lands here.
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
      task?.cancel();
    };
  }, [pdf, page, zoom, width]);

  const pageCount = pdf?.numPages ?? 0;
  const step = (delta: number) =>
    setZoom((current) => Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, current + delta)));

  return (
    <>
      <div
        role="group"
        aria-label="PDF controls"
        className="flex flex-wrap items-center gap-2 border-b border-admin-gray-200 bg-white px-3 py-2 font-label text-label-sm text-admin-gray-900"
      >
        <button type="button" aria-label="Previous page" disabled={!pdf || page <= 1} onClick={() => setPage(page - 1)} className={pdfButtonClass}>
          ‹
        </button>
        <span aria-live="polite" className="tabular-nums">
          {pdf ? `Page ${page} of ${pageCount}` : failed ? '' : 'Opening PDF…'}
        </span>
        <button type="button" aria-label="Next page" disabled={!pdf || page >= pageCount} onClick={() => setPage(page + 1)} className={pdfButtonClass}>
          ›
        </button>
        <button type="button" aria-label="Zoom out" disabled={!pdf || zoom <= MIN_ZOOM} onClick={() => step(-ZOOM_STEP)} className={pdfButtonClass}>
          −
        </button>
        <button type="button" aria-label="Zoom in" disabled={!pdf || zoom >= MAX_ZOOM} onClick={() => step(ZOOM_STEP)} className={pdfButtonClass}>
          +
        </button>
        <button type="button" disabled={!pdf || zoom === 1} onClick={() => setZoom(1)} className={pdfButtonClass}>
          Fit width
        </button>
        <span className="tabular-nums text-admin-gray-500">{formatSize(blob.size)}</span>
        {blobUrl && (
          <a href={blobUrl} target="_blank" rel="noopener" className={pdfButtonClass}>
            Open PDF
          </a>
        )}
      </div>
      {failed && (
        <p role="alert" className="m-gutter-md font-body text-body-sm text-error">
          This browser could not show the PDF here. Use Open PDF or Download PDF instead.
        </p>
      )}
      <div
        ref={scrollRef}
        tabIndex={0}
        role="region"
        aria-label="PDF page"
        className="flex-1 min-h-[20rem] overflow-auto p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-admin-green-600"
      >
        <canvas
          ref={canvasRef}
          role="img"
          aria-label={pdf ? `PDF page ${page} of ${pageCount}` : 'PDF page'}
          className="mx-auto block bg-white shadow"
        />
      </div>
    </>
  );
}

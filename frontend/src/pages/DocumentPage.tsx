import { Download, ExternalLink, FileText } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import { openSharedDocument } from '../services/billingApi';
import { saveBlob } from '../utils/download';

type LoadState = 'missing' | 'loading' | 'ready' | 'not_found' | 'network_error';

const readToken = (): string =>
  typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '').trim() : '';

/**
 * Public shared document page (`/document#<token>`).
 * Reads the token exclusively from `location.hash`, sends it only in the POST body,
 * and never stores it in URL query params, localStorage, or sessionStorage.
 */
export function DocumentPage() {
  const [token, setToken] = useState<string>(readToken);
  const [state, setState] = useState<LoadState>(token ? 'loading' : 'missing');
  const [blob, setBlob] = useState<Blob | null>(null);
  const [objectUrl, setObjectUrl] = useState<string | null>(null);

  // A second link opened in the same tab only changes the hash, without reloading the page.
  useEffect(() => {
    const onHashChange = () => setToken(readToken());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const loadDocument = useCallback(
    async (signal?: AbortSignal) => {
      if (!token) {
        setState('missing');
        return;
      }
      setState('loading');
      try {
        const pdfBlob = await openSharedDocument(token, signal);
        if (signal?.aborted) return;
        setBlob(pdfBlob);
        setObjectUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return URL.createObjectURL(pdfBlob);
        });
        setState('ready');
      } catch (err) {
        if (err instanceof DOMException && err.name === 'AbortError') return;
        if (err instanceof ApiError && (err.status === 404 || err.status === 422)) {
          setState('not_found');
          return;
        }
        setState('network_error');
      }
    },
    [token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void loadDocument(controller.signal);
    return () => controller.abort();
  }, [loadDocument]);

  useEffect(() => {
    return () => {
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [objectUrl]);

  const handleDownload = () => {
    if (!blob) return;
    saveBlob(blob, 'raw-escape-document.pdf');
  };

  return (
    <main className="min-h-screen bg-surface flex items-center justify-center px-4 py-12">
      <Seo
        title="Document | Raw Escape"
        description="View or download your shared Raw Escape document."
        noindex
      />
      <div className="w-full max-w-md rounded-2xl border border-champagne/40 bg-white p-6 shadow-sm sm:p-8 flex flex-col gap-5 text-center">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-surface text-primary">
          <FileText className="h-6 w-6" aria-hidden="true" />
        </div>
        <h1 className="font-display text-2xl font-semibold text-primary">
          Shared document
        </h1>

        {state === 'loading' && (
          <div role="status" aria-live="polite" className="flex flex-col items-center gap-3 text-sm text-on-surface-variant">
            <span className="h-7 w-7 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
            <p>Loading your document…</p>
          </div>
        )}

        {(state === 'missing' || state === 'not_found') && (
          <div role="alert" className="flex flex-col gap-2 text-sm text-on-surface-variant">
            <p className="font-semibold text-primary">This link is expired or not found.</p>
            <p>Ask our team to share a fresh link if you still need this document.</p>
          </div>
        )}

        {state === 'network_error' && (
          <div role="alert" className="flex flex-col gap-4 text-sm text-on-surface-variant">
            <p>We could not load this document. Check your connection and try again.</p>
            <button
              type="button"
              onClick={() => void loadDocument()}
              className="min-h-[44px] w-full rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-secondary"
            >
              Retry
            </button>
          </div>
        )}

        {state === 'ready' && objectUrl && (
          <div className="flex flex-col gap-3">
            <p className="text-sm text-on-surface-variant">
              Your PDF is ready to download or open.
            </p>
            <button
              type="button"
              onClick={handleDownload}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-secondary"
            >
              <Download className="h-4 w-4" aria-hidden="true" />
              <span>Download</span>
            </button>
            <a
              href={objectUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-primary/30 bg-white px-5 text-sm font-semibold text-primary hover:bg-surface"
            >
              <ExternalLink className="h-4 w-4" aria-hidden="true" />
              <span>Open</span>
            </a>
          </div>
        )}

        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center justify-center text-sm font-semibold text-primary underline underline-offset-4"
        >
          Back to Raw Escape
        </Link>
      </div>
    </main>
  );
}

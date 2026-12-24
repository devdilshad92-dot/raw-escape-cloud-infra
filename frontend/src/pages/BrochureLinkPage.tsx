import { Download } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import { downloadLinkedBrochure, openBrochureLink } from '../services/brochureLinkApi';
import type { PublicBrochureLink } from '../types/brochure';
import { saveBlob } from '../utils/download';

type LoadState = 'loading' | 'ready' | 'not_found' | 'network_error';

const PRIMARY =
  'inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-secondary disabled:opacity-60';

const readToken = (): string => window.location.hash.replace(/^#/, '').trim();
const isGone = (err: unknown): boolean =>
  err instanceof ApiError && (err.status === 404 || err.status === 422);
const size = (bytes: number): string =>
  bytes >= 1_000_000 ? `${(bytes / 1_000_000).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1000))} KB`;
const day = (iso: string): string =>
  new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });

/**
 * Private brochure page (`/brochure#<token>`). The token is read from the hash, sent only in
 * request bodies and never stored.
 */
export function BrochureLinkPage() {
  const [token, setToken] = useState(readToken);
  const [load, setLoad] = useState<LoadState>('loading');
  const [data, setData] = useState<PublicBrochureLink | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ error: boolean; text: string } | null>(null);

  useEffect(() => {
    const onHashChange = () => setToken(readToken());
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  const fetchLink = useCallback(
    async (signal?: AbortSignal) => {
      setMessage(null);
      if (!token) {
        setLoad('not_found');
        return;
      }
      setLoad('loading');
      try {
        const next = await openBrochureLink(token, signal);
        if (signal?.aborted) return;
        setData(next);
        setLoad('ready');
      } catch (err) {
        if (signal?.aborted) return;
        setLoad(isGone(err) ? 'not_found' : 'network_error');
      }
    },
    [token],
  );

  useEffect(() => {
    const controller = new AbortController();
    void fetchLink(controller.signal);
    return () => controller.abort();
  }, [fetchLink]);

  const download = async () => {
    if (busy || !data) return;
    setBusy(true);
    setMessage(null);
    try {
      saveBlob(await downloadLinkedBrochure(token), `${data.tripTitle} brochure.pdf`);
      setMessage({ error: false, text: 'Your brochure was downloaded.' });
    } catch (err) {
      if (isGone(err)) setLoad('not_found');
      else setMessage({ error: true, text: 'The download did not finish. Please try again.' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="flex min-h-screen items-center justify-center bg-surface px-4 py-12">
      <Seo title="Your brochure" description="Your private trip brochure." noindex />
      <div className="flex w-full max-w-md flex-col gap-5 rounded-2xl border border-champagne/40 bg-white p-6 shadow-sm sm:p-8">
        {load === 'ready' && data ? (
          <>
            <div>
              <p className="text-sm font-semibold text-champagne-ink">Trip brochure</p>
              <h1 className="mt-1 font-display text-3xl font-semibold text-primary">
                {data.tripTitle}
              </h1>
              {data.preparedFor && (
                <p className="mt-2 text-base text-on-surface-variant">
                  Prepared for {data.preparedFor}
                </p>
              )}
            </div>
            <button type="button" disabled={busy} onClick={() => void download()} className={PRIMARY}>
              <Download className="h-4 w-4" aria-hidden="true" />
              {busy ? 'Downloading…' : `Download PDF (${size(data.sizeBytes)})`}
            </button>
            {message && (
              <p
                role={message.error ? 'alert' : 'status'}
                className={`text-sm ${message.error ? 'text-error' : 'text-on-surface-variant'}`}
              >
                {message.text}
              </p>
            )}
            <p className="text-sm text-on-surface-variant">
              This link works until {day(data.expiresAt)}. Prices and seats are confirmed only when
              you book.
            </p>
          </>
        ) : (
          <>
            <h1 className="font-display text-2xl font-semibold text-primary">Your brochure</h1>
            {load === 'loading' && (
              <p role="status" className="text-sm text-on-surface-variant">
                Loading your brochure…
              </p>
            )}
            {load === 'not_found' && (
              <div role="alert" className="flex flex-col gap-2 text-sm text-on-surface-variant">
                <p className="font-semibold text-primary">
                  This link has expired or was replaced.
                </p>
                <p>Ask our team to share a fresh link.</p>
              </div>
            )}
            {load === 'network_error' && (
              <div role="alert" className="flex flex-col gap-4 text-sm text-on-surface-variant">
                <p>We could not load your brochure. Check your connection and try again.</p>
                <button type="button" onClick={() => void fetchLink()} className={PRIMARY}>
                  Retry
                </button>
              </div>
            )}
          </>
        )}
        <Link
          to="/"
          className="inline-flex min-h-[44px] items-center justify-center text-sm font-semibold text-primary underline underline-offset-4"
        >
          Visit the website
        </Link>
      </div>
    </main>
  );
}

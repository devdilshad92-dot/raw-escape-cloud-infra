import { CheckCircle2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import { submitMarketingOptOut } from '../services/loyaltyMessagingApi';

/**
 * Public marketing opt-out page (`/unsubscribe#<token>`).
 * Reads the HMAC-signed token from the URL fragment only so it is never sent in Referer/logs.
 */
export function UnsubscribePage() {
  const [status, setStatus] = useState<'idle' | 'loading' | 'done' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const token =
    typeof window !== 'undefined' ? window.location.hash.replace(/^#/, '').trim() : '';

  const handleUnsubscribe = async () => {
    if (!token || status === 'loading') return;
    setStatus('loading');
    setMessage(null);
    try {
      const res = await submitMarketingOptOut(token);
      setStatus('done');
      setMessage(res.message);
    } catch (err) {
      setStatus('error');
      const badLink = err instanceof ApiError && (err.status === 401 || err.status === 422);
      setMessage(
        badLink
          ? 'This unsubscribe link is not valid. Open the full link from your message, or contact us.'
          : 'We could not update your preference. Check your connection and try again.',
      );
    }
  };

  return (
    <main className="min-h-screen bg-surface flex items-center justify-center px-4 py-12">
      <Seo
        title="Unsubscribe | Raw Escape"
        description="Manage your marketing message preferences."
      />
      <div className="w-full max-w-md rounded-2xl border border-champagne/40 bg-white p-6 shadow-sm sm:p-8 flex flex-col gap-5 text-center">
        <h1 className="font-display text-2xl font-semibold text-primary">
          Marketing preferences
        </h1>

        {!token ? (
          <div role="alert" className="flex flex-col gap-3 text-sm text-on-surface-variant">
            <p>This unsubscribe link is incomplete.</p>
            <p>Open the full link from your message, or contact us.</p>
          </div>
        ) : status === 'done' ? (
          <div role="status" className="flex flex-col items-center gap-3 text-sm text-primary">
            <CheckCircle2 className="h-10 w-10 text-secondary" aria-hidden="true" />
            <p className="font-medium">{message || 'You have been unsubscribed from marketing messages.'}</p>
            <p className="text-on-surface-variant">
              You will still receive essential booking confirmations for trips you reserve.
            </p>
          </div>
        ) : (
          <div className="flex flex-col gap-4">
            <p className="text-sm text-on-surface-variant">
              Tap below to stop receiving offers and trip updates from Raw Escape.
            </p>
            {status === 'error' && message && (
              <p role="alert" className="rounded-xl border border-error/40 bg-error-container/30 p-3 text-sm text-error">
                {message}
              </p>
            )}
            <button
              type="button"
              disabled={status === 'loading'}
              onClick={() => void handleUnsubscribe()}
              className="min-h-[44px] w-full rounded-xl bg-primary px-5 text-sm font-semibold text-white hover:bg-secondary disabled:opacity-60"
            >
              {status === 'loading' ? 'Updating…' : 'Unsubscribe'}
            </button>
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

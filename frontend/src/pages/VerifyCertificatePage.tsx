import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import { verifyCertificate } from '../services/certificateApi';
import { fetchPublicServiceStatus, fetchPublicSettings } from '../services/landingApi';
import type { CertificateVerification } from '../types/certificate';
import type { PublicServiceStatus, SiteSettings } from '../types/landing';

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

type VerifyState =
  | { kind: 'idle' }
  | { kind: 'loading' }
  | { kind: 'valid'; certificate: CertificateVerification }
  | { kind: 'invalid' }
  | { kind: 'error'; message: string };

function formatDate(value: string): string {
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  }).format(new Date(value));
}

function formatDateRange(start: string, end: string): string {
  return start === end ? formatDate(start) : `${formatDate(start)} – ${formatDate(end)}`;
}

/**
 * Public certificate verification (/verify-certificate/:code), reached from the QR code
 * printed on every trek completion certificate.
 */
export function VerifyCertificatePage() {
  const { code = '' } = useParams<{ code?: string }>();
  const navigate = useNavigate();
  const [siteSettings, setSiteSettings] = useState<SiteSettings | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [isStatusDrawerOpen, setIsStatusDrawerOpen] = useState(false);
  const [input, setInput] = useState(code);
  const [state, setState] = useState<VerifyState>({ kind: code ? 'loading' : 'idle' });

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetchPublicSettings(controller.signal),
      fetchPublicServiceStatus(controller.signal),
    ])
      .then(([settings, status]) => {
        setSiteSettings(settings);
        setServiceStatus(status);
      })
      .catch(() => {
        // The shell is optional here; verification still works without it.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    setInput(code);
    if (!code) {
      setState({ kind: 'idle' });
      return;
    }
    const controller = new AbortController();
    setState({ kind: 'loading' });
    verifyCertificate(code, controller.signal)
      .then((certificate) => setState({ kind: 'valid', certificate }))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') {
          return;
        }
        if (err instanceof ApiError && err.status === 404) {
          setState({ kind: 'invalid' });
        } else if (err instanceof ApiError && err.status === 429) {
          setState({
            kind: 'error',
            message: 'Too many checks in a short time. Please try again in a minute.',
          });
        } else {
          setState({
            kind: 'error',
            message: 'We could not check this certificate right now. Please try again shortly.',
          });
        }
      });
    return () => controller.abort();
  }, [code]);

  const refreshStatus = useCallback(async () => {
    setServiceStatus(await fetchPublicServiceStatus());
  }, []);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const cleaned = input.trim().toUpperCase();
    if (cleaned) {
      navigate(`/verify-certificate/${encodeURIComponent(cleaned)}`);
    }
  };

  return (
    <div className="min-h-screen flex flex-col bg-surface text-on-surface">
      <Seo title="Verify a Certificate" siteTitle={siteSettings?.siteTitle} noindex />
      <Navbar
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />

      <main className="flex-1 w-full max-w-2xl mx-auto px-3.5 sm:px-page-margin md:px-gutter-xl py-6 md:py-gutter-xl space-y-6 md:space-y-0 md:flex md:flex-col md:gap-gutter-xl">
        <header className="flex flex-col gap-gutter-xs">
          <h1 className="font-headline text-headline-md text-on-surface">
            Verify a Completion Certificate
          </h1>
          <p className="font-body text-body-md text-on-surface-variant">
            Enter the code printed on the certificate, or scan its QR code.
          </p>
        </header>

        <form onSubmit={handleSubmit} className="flex flex-col sm:flex-row gap-gutter-sm">
          <label htmlFor="certificate-code" className="sr-only">
            Certificate code
          </label>
          <input
            id="certificate-code"
            value={input}
            onChange={(event) => setInput(event.target.value)}
            placeholder="ABCD-EFGH-JKMN"
            autoComplete="off"
            spellCheck={false}
            maxLength={32}
            className="flex-1 min-h-[48px] px-gutter-md rounded-md border border-outline bg-surface font-mono text-mono-md uppercase tracking-wider"
          />
          <button
            type="submit"
            className="min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors"
          >
            Verify
          </button>
        </form>

        <div aria-live="polite">
          {state.kind === 'loading' && (
            <div
              aria-busy="true"
              aria-label="Checking certificate"
              className="h-48 rounded-xl bg-surface-container-low border border-outline-variant animate-pulse"
            />
          )}

          {state.kind === 'valid' && (
            <section
              aria-label="Certificate details"
              data-testid="certificate-valid"
              className="rounded-xl border border-success/40 bg-success/10 p-3.5 sm:p-gutter-lg flex flex-col gap-gutter-md"
            >
              <p className="font-label text-label-lg text-success">✓ Genuine certificate</p>
              <div>
                <p className="font-headline text-headline-sm text-on-surface">
                  {state.certificate.travelerName}
                </p>
                <p className="font-body text-body-md text-on-surface-variant">
                  completed {state.certificate.tripTitle}
                </p>
              </div>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm font-body text-body-md">
                <div>
                  <dt className="font-label text-label-sm text-on-surface-variant">Dates</dt>
                  <dd>{formatDateRange(state.certificate.startDate, state.certificate.endDate)}</dd>
                </div>
                <div>
                  <dt className="font-label text-label-sm text-on-surface-variant">Duration</dt>
                  <dd>{state.certificate.durationLabel}</dd>
                </div>
                {state.certificate.maxAltitudeM ? (
                  <div>
                    <dt className="font-label text-label-sm text-on-surface-variant">
                      Highest point
                    </dt>
                    <dd>{state.certificate.maxAltitudeM.toLocaleString('en-IN')} m</dd>
                  </div>
                ) : null}
                <div>
                  <dt className="font-label text-label-sm text-on-surface-variant">Batch</dt>
                  <dd>{state.certificate.batchCode}</dd>
                </div>
                <div>
                  <dt className="font-label text-label-sm text-on-surface-variant">Issued</dt>
                  <dd>{formatDate(state.certificate.issuedAt)}</dd>
                </div>
                <div>
                  <dt className="font-label text-label-sm text-on-surface-variant">Code</dt>
                  <dd className="font-mono">{state.certificate.code}</dd>
                </div>
              </dl>
            </section>
          )}

          {state.kind === 'invalid' && (
            <div
              role="alert"
              className="rounded-xl border border-error/30 bg-error-container/40 p-3.5 sm:p-gutter-lg flex flex-col gap-gutter-xs"
            >
              <p className="font-headline text-title-lg text-on-surface">No certificate found</p>
              <p className="font-body text-body-md text-on-surface-variant">
                Check the code for typos. If it still does not match, the certificate was not
                issued by us.
              </p>
            </div>
          )}

          {state.kind === 'error' && (
            <p role="alert" className="font-body text-body-md text-error">
              {state.message}
            </p>
          )}
        </div>

        <Link to="/destinations" className="font-label text-label-lg text-primary underline">
          Explore our treks
        </Link>
      </main>

      <Footer
        siteSettings={siteSettings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusDrawerOpen(true)}
      />
      <ServiceStatusDrawer
        isOpen={isStatusDrawerOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusDrawerOpen(false)}
        onRefresh={refreshStatus}
      />
    </div>
  );
}

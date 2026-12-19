import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { ContentBlockRenderer } from '../components/public/ContentBlockRenderer';
import { Seo } from '../components/seo/Seo';
import { ApiError } from '../services/apiError';
import { fetchPublicPage, resolvePublicRedirect } from '../services/cmsDepthApi';
import {
  fetchPublicServiceStatus,
  fetchPublicSettings,
  fetchPublicTrips,
} from '../services/landingApi';
import type { PageKind, PublicContentPageDetail } from '../types/cmsDepth';
import type { PublicServiceStatus, SiteSettings, TripSummary } from '../types/landing';
import { formatDateTimeIst } from '../utils/batchLifecycle';

interface PublicContentPageProps {
  kind: PageKind;
}

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

/**
 * Public renderer for CMS landing pages (`/p/:slug`) and journal articles (`/journal/:slug`).
 * Resolves redirects ONLY after a 404 response.
 */
export function PublicContentPage({ kind }: PublicContentPageProps) {
  const { slug = '' } = useParams<{ slug: string }>();
  const location = useLocation();
  const navigate = useNavigate();

  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [isStatusOpen, setIsStatusOpen] = useState(false);

  const [page, setPage] = useState<PublicContentPageDetail | null>(null);
  const [catalogTrips, setCatalogTrips] = useState<TripSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [coverFailed, setCoverFailed] = useState(false);

  const refreshStatus = useCallback(async () => {
    setServiceStatus(INITIAL_STATUS);
    setServiceStatus(await fetchPublicServiceStatus());
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    Promise.all([
      fetchPublicSettings(controller.signal),
      fetchPublicServiceStatus(controller.signal),
    ])
      .then(([s, st]) => {
        setSettings(s);
        setServiceStatus(st);
      })
      .catch(() => {
        // Keep shell resilient.
      });
    return () => controller.abort();
  }, []);

  // Only the newest address may fill the page: a slow earlier answer must not replace it.
  const requestSeq = useRef(0);

  const loadPage = useCallback(async () => {
    const seq = ++requestSeq.current;
    const isStale = () => seq !== requestSeq.current;
    if (!slug) {
      setNotFound(true);
      setIsLoading(false);
      return;
    }
    setIsLoading(true);
    setError(null);
    setNotFound(false);
    setCoverFailed(false);
    try {
      const detail = await fetchPublicPage(kind, slug);
      if (isStale()) return;
      setPage(detail);
      // Only fetch public catalog if the page actually uses a trip_cards block.
      if (detail.blocks.some((b) => b.type === 'trip_cards')) {
        try {
          const catalog = await fetchPublicTrips();
          if (isStale()) return;
          setCatalogTrips(catalog);
        } catch {
          setCatalogTrips([]);
        }
      }
    } catch (err) {
      if (isStale()) return;
      setPage(null);
      if (err instanceof ApiError && err.status === 404) {
        const redirect = await resolvePublicRedirect(location.pathname);
        if (isStale()) return;
        if (redirect && redirect.toPath !== location.pathname) {
          navigate(redirect.toPath, { replace: true });
          return;
        }
        setNotFound(true);
      } else {
        setError(err instanceof Error ? err.message : 'Unable to load this page right now.');
      }
    } finally {
      if (!isStale()) setIsLoading(false);
    }
  }, [kind, slug, location.pathname, navigate]);

  useEffect(() => {
    void loadPage();
    return () => {
      requestSeq.current += 1;
    };
  }, [loadPage]);

  return (
    <div className="flex min-h-screen flex-col bg-background text-on-surface">
      <Seo
        title={page?.seoTitle || page?.title || (kind === 'ARTICLE' ? 'Journal' : 'Page')}
        description={page?.seoDescription || page?.excerpt || undefined}
        image={page?.seoImageUrl || page?.coverImageUrl || undefined}
        siteTitle={settings?.siteTitle}
        noindex={Boolean(page?.seoNoindex || notFound)}
      />
      <Navbar siteSettings={settings} />

      <main className="mx-auto w-full max-w-3xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        {isLoading ? (
          <div role="status" className="space-y-4">
            <div className="h-8 w-2/3 animate-pulse rounded-lg bg-primary/10" />
            <div className="h-56 w-full animate-pulse rounded-2xl bg-primary/10" />
            <div className="h-4 w-full animate-pulse rounded bg-primary/10" />
            <div className="h-4 w-5/6 animate-pulse rounded bg-primary/10" />
          </div>
        ) : notFound ? (
          <div className="rounded-3xl border border-champagne/40 bg-white p-8 text-center">
            <p className="text-xs font-semibold uppercase tracking-widest text-champagne-ink">
              404 · Not found
            </p>
            <h1 className="mt-2 font-headline text-3xl font-semibold text-primary">
              We couldn&apos;t find that page
            </h1>
            <p className="mt-2 text-sm text-on-surface-variant">
              It may have been moved or unpublished.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                to="/destinations"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
              >
                Explore trips
              </Link>
              <Link
                to="/journal"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-primary/20 bg-white px-6 text-sm font-semibold text-primary"
              >
                Read journal
              </Link>
            </div>
          </div>
        ) : error ? (
          <div role="alert" className="rounded-2xl border border-error/30 bg-error-container/30 p-6">
            <p className="mb-3 text-sm text-error">{error}</p>
            <button
              type="button"
              onClick={() => void loadPage()}
              className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-white"
            >
              Retry
            </button>
          </div>
        ) : page ? (
          <article className="flex flex-col gap-6">
            <header className="space-y-3">
              {kind === 'ARTICLE' && (
                <Link
                  to="/journal"
                  className="inline-flex min-h-[44px] items-center text-xs font-semibold uppercase tracking-widest text-champagne-ink hover:underline"
                >
                  ← Back to Journal
                </Link>
              )}
              <h1 className="font-headline text-3xl font-semibold leading-tight text-primary sm:text-4xl">
                {page.title}
              </h1>
              {page.excerpt && (
                <p className="font-body text-base text-on-surface-variant sm:text-lg">
                  {page.excerpt}
                </p>
              )}
              {kind === 'ARTICLE' && page.publishAt && (
                <p className="text-xs text-on-surface-variant">
                  Published {formatDateTimeIst(page.publishAt)}
                </p>
              )}
            </header>

            {page.coverImageUrl && !coverFailed && (
              <img
                src={page.coverImageUrl}
                alt={page.coverImageAlt || page.title}
                onError={() => setCoverFailed(true)}
                className="max-h-[460px] w-full rounded-3xl border border-champagne/30 object-cover"
              />
            )}

            <ContentBlockRenderer blocks={page.blocks} catalogTrips={catalogTrips} />
          </article>
        ) : null}
      </main>

      <Footer
        siteSettings={settings}
        serviceStatus={serviceStatus}
        onOpenStatusDrawer={() => setIsStatusOpen(true)}
      />
      <ServiceStatusDrawer
        isOpen={isStatusOpen}
        serviceStatus={serviceStatus}
        onClose={() => setIsStatusOpen(false)}
        onRefresh={() => void refreshStatus()}
      />
    </div>
  );
}

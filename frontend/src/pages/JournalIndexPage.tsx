import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { Seo } from '../components/seo/Seo';
import { fetchPublicArticles } from '../services/cmsDepthApi';
import { fetchPublicServiceStatus, fetchPublicSettings } from '../services/landingApi';
import type { PublicContentPageSummary } from '../types/cmsDepth';
import type { PublicServiceStatus, SiteSettings } from '../types/landing';
import { formatDateTimeIst } from '../utils/batchLifecycle';

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

/**
 * Public journal index (`/journal`) listing published articles.
 */
export function JournalIndexPage() {
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [isStatusOpen, setIsStatusOpen] = useState(false);

  const [articles, setArticles] = useState<PublicContentPageSummary[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});

  const refreshStatus = useCallback(async () => {
    setServiceStatus(INITIAL_STATUS);
    setServiceStatus(await fetchPublicServiceStatus());
  }, []);

  const loadArticles = useCallback(async () => {
    setIsLoading(true);
    setError(null);
    try {
      const list = await fetchPublicArticles();
      setArticles(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load journal articles.');
    } finally {
      setIsLoading(false);
    }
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
    void loadArticles();
    return () => controller.abort();
  }, [loadArticles]);

  return (
    <div className="flex min-h-screen flex-col bg-background text-on-surface">
      <Seo
        title="Journal & Trail Stories"
        description="Trail guides, packing advice, and stories from the mountains."
        siteTitle={settings?.siteTitle}
      />
      <Navbar siteSettings={settings} />

      <main className="mx-auto w-full max-w-5xl flex-1 px-4 py-8 sm:px-6 sm:py-12">
        <header className="mb-8 space-y-2">
          <p className="text-xs font-semibold uppercase tracking-[0.16em] text-champagne-ink">
            Journal
          </p>
          <h1 className="font-headline text-3xl font-semibold text-primary sm:text-4xl">
            Stories &amp; Trail Guides
          </h1>
          <p className="max-w-2xl text-sm text-on-surface-variant sm:text-base">
            Field notes, route tips, and stories published by the team.
          </p>
        </header>

        {isLoading ? (
          <div role="status" className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <div key={i} className="h-72 animate-pulse rounded-2xl bg-primary/10" />
            ))}
          </div>
        ) : error ? (
          <div role="alert" className="rounded-2xl border border-error/30 bg-error-container/30 p-6">
            <p className="mb-3 text-sm text-error">{error}</p>
            <button
              type="button"
              onClick={() => void loadArticles()}
              className="min-h-[44px] rounded-full bg-primary px-5 text-sm font-semibold text-white"
            >
              Retry
            </button>
          </div>
        ) : articles.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-primary/20 bg-white p-10 text-center">
            <p className="font-headline text-xl text-primary">No articles published yet</p>
            <p className="mt-1 text-sm text-on-surface-variant">
              Check back soon for new trail guides and stories.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
            {articles.map((article) => (
              <Link
                key={article.slug}
                to={`/journal/${encodeURIComponent(article.slug)}`}
                className="group flex flex-col overflow-hidden rounded-2xl border border-champagne/40 bg-white transition-transform hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary"
              >
                {article.coverImageUrl && !failedImages[article.slug] ? (
                  <img
                    src={article.coverImageUrl}
                    alt={article.coverImageAlt || article.title}
                    loading="lazy"
                    onError={() =>
                      setFailedImages((prev) => ({ ...prev, [article.slug]: true }))
                    }
                    className="h-44 w-full object-cover"
                  />
                ) : (
                  <div className="flex h-36 items-center justify-center bg-surface-container-low text-xs text-on-surface-variant">
                    Journal story
                  </div>
                )}
                <div className="flex flex-1 flex-col gap-2 p-5">
                  {article.publishAt && (
                    <p className="text-[11px] font-medium uppercase tracking-wider text-champagne-ink">
                      {formatDateTimeIst(article.publishAt)}
                    </p>
                  )}
                  <h2 className="font-headline text-xl font-semibold text-primary group-hover:underline">
                    {article.title}
                  </h2>
                  {article.excerpt && (
                    <p className="line-clamp-3 text-sm text-on-surface-variant">{article.excerpt}</p>
                  )}
                </div>
              </Link>
            ))}
          </div>
        )}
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

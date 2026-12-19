import { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { Footer } from '../components/landing/Footer';
import { Navbar } from '../components/landing/Navbar';
import { ServiceStatusDrawer } from '../components/landing/ServiceStatusDrawer';
import { Seo } from '../components/seo/Seo';
import { resolvePublicRedirect } from '../services/cmsDepthApi';
import { fetchPublicServiceStatus, fetchPublicSettings } from '../services/landingApi';
import type { PublicServiceStatus, SiteSettings } from '../types/landing';

const INITIAL_STATUS: PublicServiceStatus = {
  state: 'checking',
  summary: 'Checking service availability...',
  lastCheckedAt: null,
};

/**
 * Catch-all 404 route. Checks `/api/public/redirects/resolve` once per unmatched path
 * before showing the not-found page.
 */
export function NotFoundPage() {
  const location = useLocation();
  const navigate = useNavigate();

  const [checkingRedirect, setCheckingRedirect] = useState(true);
  const [settings, setSettings] = useState<SiteSettings | null>(null);
  const [serviceStatus, setServiceStatus] = useState<PublicServiceStatus>(INITIAL_STATUS);
  const [isStatusOpen, setIsStatusOpen] = useState(false);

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
        // Keep 404 resilient even if shell API fails.
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;
    setCheckingRedirect(true);
    void resolvePublicRedirect(location.pathname)
      .then((resolved) => {
        if (cancelled) return;
        if (resolved && resolved.toPath && resolved.toPath !== location.pathname) {
          navigate(resolved.toPath, { replace: true });
          return;
        }
        setCheckingRedirect(false);
      })
      .catch(() => {
        if (!cancelled) setCheckingRedirect(false);
      });

    return () => {
      cancelled = true;
    };
  }, [location.pathname, navigate]);

  return (
    <div className="flex min-h-screen flex-col bg-background text-on-surface">
      <Seo title="Page not found" siteTitle={settings?.siteTitle} noindex />
      <Navbar siteSettings={settings} />

      <main className="mx-auto flex w-full max-w-2xl flex-1 items-center justify-center px-4 py-12">
        {checkingRedirect ? (
          <div role="status" className="text-center text-sm text-on-surface-variant">
            Checking link...
          </div>
        ) : (
          <div className="w-full rounded-3xl border border-champagne/40 bg-white p-8 text-center shadow-sm">
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-champagne-ink">
              404 · Not found
            </p>
            <h1 className="mt-2 font-headline text-3xl font-semibold text-primary">
              This trail does not exist
            </h1>
            <p className="mt-2 text-sm text-on-surface-variant">
              The link you followed may be outdated or moved.
            </p>
            <div className="mt-6 flex flex-wrap justify-center gap-3">
              <Link
                to="/"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full bg-primary px-6 text-sm font-semibold text-white"
              >
                Go home
              </Link>
              <Link
                to="/destinations"
                className="inline-flex min-h-[44px] items-center justify-center rounded-full border border-primary/20 bg-white px-6 text-sm font-semibold text-primary"
              >
                Explore trips
              </Link>
            </div>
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

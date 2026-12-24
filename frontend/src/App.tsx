import { MotionConfig } from 'framer-motion';
import { lazy, Suspense, useEffect } from 'react';
import { HelmetProvider } from 'react-helmet-async';
import { BrowserRouter, Route, Routes, useLocation } from 'react-router-dom';
import { RequireAdmin } from './components/admin/RequireAdmin';
import { AdminAuthProvider } from './context/AdminAuthProvider';
import { useLandingData } from './hooks/useLandingData';
import { DestinationsPage } from './pages/DestinationsPage';
import { LandingPage } from './pages/LandingPage';
import { TrekDetailPage } from './pages/TrekDetailPage';

// Browsing pages load eagerly; admin, checkout and pass pages are split into their own chunks.
const AdminDashboardPage = lazy(() =>
  import('./pages/AdminDashboardPage').then((m) => ({ default: m.AdminDashboardPage })),
);
const AdminLoginPage = lazy(() =>
  import('./pages/AdminLoginPage').then((m) => ({ default: m.AdminLoginPage })),
);
const BookingConfirmationPage = lazy(() =>
  import('./pages/BookingConfirmationPage').then((m) => ({
    default: m.BookingConfirmationPage,
  })),
);
const CheckoutPage = lazy(() =>
  import('./pages/CheckoutPage').then((m) => ({ default: m.CheckoutPage })),
);
const EnquirePage = lazy(() =>
  import('./pages/EnquirePage').then((m) => ({ default: m.EnquirePage })),
);
const VerifyCertificatePage = lazy(() =>
  import('./pages/VerifyCertificatePage').then((m) => ({ default: m.VerifyCertificatePage })),
);
const UnsubscribePage = lazy(() =>
  import('./pages/UnsubscribePage').then((m) => ({ default: m.UnsubscribePage })),
);
const DocumentPage = lazy(() =>
  import('./pages/DocumentPage').then((m) => ({ default: m.DocumentPage })),
);
const BrochureLinkPage = lazy(() =>
  import('./pages/BrochureLinkPage').then((module) => ({ default: module.BrochureLinkPage })),
);
const QuotationPage = lazy(() =>
  import('./pages/QuotationPage').then((module) => ({ default: module.QuotationPage })),
);
const PublicContentPage = lazy(() =>
  import('./pages/PublicContentPage').then((m) => ({ default: m.PublicContentPage })),
);
const JournalIndexPage = lazy(() =>
  import('./pages/JournalIndexPage').then((m) => ({ default: m.JournalIndexPage })),
);
const MyTripsPage = lazy(() =>
  import('./pages/MyTripsPage').then((m) => ({ default: m.MyTripsPage })),
);
const JoinInvitationPage = lazy(() =>
  import('./pages/JoinInvitationPage').then((m) => ({ default: m.JoinInvitationPage })),
);
const WaitlistOfferPage = lazy(() =>
  import('./pages/WaitlistOfferPage').then((m) => ({ default: m.WaitlistOfferPage })),
);
const SharePaymentPage = lazy(() =>
  import('./pages/SharePaymentPage').then((m) => ({ default: m.SharePaymentPage })),
);
const NotFoundPage = lazy(() =>
  import('./pages/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);

function RouteFallback() {
  return (
    <div role="status" aria-live="polite" className="min-h-[60vh] flex items-center justify-center">
      <span className="h-8 w-8 rounded-full border-2 border-primary/20 border-t-primary animate-spin" />
      <span className="sr-only">Loading</span>
    </div>
  );
}

function LandingPageRoute() {
  const { data, isLoading, error, serviceStatus, reload, refreshStatus } = useLandingData();

  return (
    <LandingPage
      data={data}
      isLoading={isLoading}
      error={error}
      serviceStatus={serviceStatus}
      onRetry={reload}
      onRefreshStatus={refreshStatus}
    />
  );
}

function ScrollToTop() {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) {
      window.scrollTo?.({ top: 0, behavior: 'smooth' });
    }
  }, [pathname, hash]);
  return null;
}

/**
 * Route definitions shared across browser rendering and memory-routed tests.
 */
export function AppRoutes() {
  return (
    <AdminAuthProvider>
      <ScrollToTop />
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<LandingPageRoute />} />
          <Route path="/destinations" element={<DestinationsPage />} />
          <Route path="/destinations/:slug" element={<TrekDetailPage />} />
          <Route path="/book/:batchId" element={<CheckoutPage />} />
          <Route path="/booking/:bookingId" element={<BookingConfirmationPage />} />
          <Route path="/booking" element={<BookingConfirmationPage />} />
          <Route path="/enquire" element={<EnquirePage />} />
          <Route path="/verify-certificate" element={<VerifyCertificatePage />} />
          <Route path="/verify-certificate/:code" element={<VerifyCertificatePage />} />
          <Route path="/unsubscribe" element={<UnsubscribePage />} />
          <Route path="/document" element={<DocumentPage />} />
          <Route path="/brochure" element={<BrochureLinkPage />} />
          <Route path="/quotation" element={<QuotationPage />} />
          <Route path="/p/:slug" element={<PublicContentPage kind="LANDING" />} />
          <Route path="/journal" element={<JournalIndexPage />} />
          <Route path="/journal/:slug" element={<PublicContentPage kind="ARTICLE" />} />
          <Route path="/my-trips" element={<MyTripsPage />} />
          <Route path="/join" element={<JoinInvitationPage />} />
          <Route path="/waitlist-offer" element={<WaitlistOfferPage />} />
          <Route path="/pay" element={<SharePaymentPage />} />
          <Route path="/admin/login" element={<AdminLoginPage />} />
          <Route
            path="/admin/dashboard"
            element={
              <RequireAdmin>
                <AdminDashboardPage />
              </RequireAdmin>
            }
          />
          <Route path="*" element={<NotFoundPage />} />
        </Routes>
      </Suspense>
    </AdminAuthProvider>
  );
}

/**
 * Root application shell with document-head management, reduced-motion-respecting
 * Framer Motion provider, and router.
 */
export function App() {
  return (
    <HelmetProvider>
      <MotionConfig reducedMotion="user">
        <BrowserRouter>
          <AppRoutes />
        </BrowserRouter>
      </MotionConfig>
    </HelmetProvider>
  );
}

export default App;

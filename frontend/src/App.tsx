import { MotionConfig } from 'framer-motion';
import { HelmetProvider } from 'react-helmet-async';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { RequireAdmin } from './components/admin/RequireAdmin';
import { AdminAuthProvider } from './context/AdminAuthProvider';
import { useLandingData } from './hooks/useLandingData';
import { AdminDashboardPage } from './pages/AdminDashboardPage';
import { AdminLoginPage } from './pages/AdminLoginPage';
import { BookingConfirmationPage } from './pages/BookingConfirmationPage';
import { CheckoutPage } from './pages/CheckoutPage';
import { DestinationsPage } from './pages/DestinationsPage';
import { LandingPage } from './pages/LandingPage';
import { TrekDetailPage } from './pages/TrekDetailPage';
import { VerifyCertificatePage } from './pages/VerifyCertificatePage';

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

/**
 * Route definitions shared across browser rendering and memory-routed tests.
 */
export function AppRoutes() {
  return (
    <AdminAuthProvider>
      <Routes>
        <Route path="/" element={<LandingPageRoute />} />
        <Route path="/destinations" element={<DestinationsPage />} />
        <Route path="/destinations/:slug" element={<TrekDetailPage />} />
        <Route path="/book/:batchId" element={<CheckoutPage />} />
        <Route path="/booking/:bookingId" element={<BookingConfirmationPage />} />
        <Route path="/booking" element={<BookingConfirmationPage />} />
        <Route path="/verify-certificate" element={<VerifyCertificatePage />} />
        <Route path="/verify-certificate/:code" element={<VerifyCertificatePage />} />
        <Route path="/admin/login" element={<AdminLoginPage />} />
        <Route
          path="/admin/dashboard"
          element={
            <RequireAdmin>
              <AdminDashboardPage />
            </RequireAdmin>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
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

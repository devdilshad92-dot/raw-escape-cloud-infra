import { useEffect, type ReactNode } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAdminAuth } from '../../context/adminAuthStore';

interface RequireAdminProps {
  children: ReactNode;
  allowedRoles?: string[];
}

/**
 * Route guard protecting `/admin/*` screens against unauthenticated or unauthorized access.
 */
export function RequireAdmin({ children, allowedRoles }: RequireAdminProps) {
  const location = useLocation();
  const { admin, isInitialized, isInitializing, ensureInitialized } = useAdminAuth();

  useEffect(() => {
    void ensureInitialized();
  }, [ensureInitialized]);

  if (!isInitialized || isInitializing) {
    return (
      <div
        aria-busy="true"
        aria-label="Verifying administrator session"
        className="min-h-screen bg-surface flex items-center justify-center p-gutter-xl"
      >
        <p className="font-mono text-mono-sm text-on-surface-variant">
          Verifying administrator session...
        </p>
      </div>
    );
  }

  if (!admin) {
    return <Navigate to="/admin/login" state={{ from: location }} replace />;
  }

  if (
    allowedRoles &&
    allowedRoles.length > 0 &&
    admin.role !== 'super_admin' &&
    !allowedRoles.includes(admin.role)
  ) {
    return (
      <main className="min-h-screen bg-surface flex items-center justify-center p-gutter-xl">
        <div
          role="alert"
          className="max-w-md w-full rounded-xl border border-error/40 bg-error-container/30 p-gutter-lg sm:p-gutter-xl text-center flex flex-col gap-gutter-md"
        >
          <h1 className="font-headline text-headline-md text-on-surface">Access Restricted</h1>
          <p className="font-body text-body-md text-on-surface-variant">
            Your role ({admin.role}) does not permit access to this administration view.
          </p>
          <Link
            to="/"
            className="min-h-[44px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg inline-flex items-center justify-center"
          >
            Return to Storefront
          </Link>
        </div>
      </main>
    );
  }

  return <>{children}</>;
}


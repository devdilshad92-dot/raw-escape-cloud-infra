import { useNavigate } from 'react-router-dom';
import { useAdminAuth } from '../context/adminAuthStore';

/**
 * Authenticated administrator workspace shell (expanded with CMS modules next).
 */
export function AdminDashboardPage() {
  const navigate = useNavigate();
  const { admin, signOut } = useAdminAuth();

  const handleSignOut = async () => {
    await signOut();
    navigate('/admin/login', { replace: true });
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface">
      <header className="border-b border-outline-variant bg-surface-container-low">
        <div className="max-w-6xl mx-auto px-page-margin md:px-gutter-xl py-gutter-md flex flex-wrap items-center justify-between gap-gutter-md">
          <div>
            <h1 className="font-headline text-title-lg text-on-surface">
              Admin Operations Workspace
            </h1>
            <p className="font-body text-body-sm text-on-surface-variant">
              Signed in as {admin?.fullName} ({admin?.role})
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container transition-colors"
          >
            Sign Out
          </button>
        </div>
      </header>

      <main className="max-w-6xl mx-auto px-page-margin md:px-gutter-xl py-gutter-xl">
        <section className="p-gutter-lg rounded-xl border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-sm">
          <h2 className="font-headline text-title-md text-on-surface">Active Session Role</h2>
          <p className="font-mono text-mono-sm text-secondary">{admin?.role}</p>
          {admin?.permissions && admin.permissions.length > 0 && (
            <div className="flex flex-wrap gap-gutter-xs pt-1">
              {admin.permissions.map((perm) => (
                <span
                  key={perm}
                  className="px-gutter-sm py-0.5 rounded-full bg-surface-container font-mono text-mono-sm text-on-surface-variant"
                >
                  {perm}
                </span>
              ))}
            </div>
          )}
        </section>
      </main>
    </div>
  );
}


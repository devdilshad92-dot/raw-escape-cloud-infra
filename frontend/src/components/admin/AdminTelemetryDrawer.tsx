import { AnimatePresence, motion } from 'framer-motion';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { AdminTelemetry } from '../../types/admin';
import { CloseIcon, RefreshIcon } from '../common/Icons';

interface AdminTelemetryDrawerProps {
  isOpen: boolean;
  telemetry: AdminTelemetry | null;
  error: string | null;
  isLoading: boolean;
  onRefresh: () => void;
  onClose: () => void;
}

function formatUptime(totalSeconds: number): string {
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${minutes}m`;
  }
  return `${minutes}m ${totalSeconds % 60}s`;
}

/**
 * Restricted administrative DevOps telemetry drawer powered by `GET /api/system/telemetry`.
 */
export function AdminTelemetryDrawer({
  isOpen,
  telemetry,
  error,
  isLoading,
  onRefresh,
  onClose,
}: AdminTelemetryDrawerProps) {
  useEscapeKey(isOpen, onClose);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_ENTER_TRANSITION}
            onClick={onClose}
            aria-hidden="true"
            className="fixed inset-0 bg-scrim/50 backdrop-blur-sm"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-telemetry-title"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%', transition: SURFACE_EXIT_TRANSITION }}
            transition={SURFACE_ENTER_TRANSITION}
            className="relative z-10 w-full max-w-md h-[100dvh] bg-surface border-l border-outline-variant shadow-2xl p-3.5 sm:p-gutter-lg md:p-gutter-xl flex flex-col justify-between overflow-y-auto"
          >
            <div className="flex flex-col gap-gutter-lg">
              <header className="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
                <div>
                  <h2 id="admin-telemetry-title" className="font-headline text-title-lg text-on-surface">
                    Admin System Telemetry
                  </h2>
                  <p className="font-mono text-mono-sm text-on-surface-variant">
                    {telemetry
                      ? `${telemetry.appEnv} • v${telemetry.version}`
                      : 'Restricted telemetry probe'}
                  </p>
                </div>
                <button
                  type="button"
                  aria-label="Close telemetry drawer"
                  onClick={onClose}
                  className="w-9 h-9 rounded-full bg-surface-container-low text-on-surface flex items-center justify-center hover:bg-surface-container"
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </header>

              {error ? (
                <div
                  role="alert"
                  className="p-gutter-md rounded-md border border-error/40 bg-error-container/40 font-body text-body-sm text-error"
                >
                  {error}
                </div>
              ) : telemetry ? (
                <div className="grid grid-cols-2 gap-gutter-sm">
                  <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Database Status
                    </span>
                    <p className="font-mono text-title-md text-on-surface mt-1">
                      {telemetry.databaseStatus}
                    </p>
                  </div>
                  <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      DB Probe Latency
                    </span>
                    <p className="font-mono text-title-md text-primary tabular-nums mt-1">
                      {telemetry.dbLatencyMs !== null ? `${telemetry.dbLatencyMs} ms` : 'Unavailable'}
                    </p>
                  </div>
                  <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Process Uptime
                    </span>
                    <p className="font-mono text-title-md text-on-surface tabular-nums mt-1">
                      {formatUptime(telemetry.uptimeSeconds)}
                    </p>
                  </div>
                  <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      Active Seat Holds
                    </span>
                    <p className="font-mono text-title-md text-secondary tabular-nums mt-1">
                      {telemetry.activeReservationsCount}
                    </p>
                  </div>
                  <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      S3 Public Bucket
                    </span>
                    <p className="font-mono text-title-sm text-on-surface mt-1">
                      {telemetry.s3PublicConfigured ? 'Configured' : 'Unconfigured'}
                    </p>
                  </div>
                  <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      S3 Private Bucket
                    </span>
                    <p className="font-mono text-title-sm text-on-surface mt-1">
                      {telemetry.s3PrivateConfigured ? 'Configured' : 'Unconfigured'}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="font-body text-body-md text-on-surface-variant">
                  {isLoading ? 'Querying system telemetry...' : 'No telemetry snapshot loaded.'}
                </p>
              )}
            </div>

            <footer className="pt-gutter-md border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
              <span className="font-mono text-mono-sm text-on-surface-variant">
                {telemetry
                  ? `Checked ${new Date(telemetry.checkedAt).toLocaleTimeString('en-IN')}`
                  : 'Admin-only endpoint'}
              </span>
              <button
                type="button"
                disabled={isLoading}
                onClick={onRefresh}
                className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md inline-flex items-center gap-gutter-xs disabled:opacity-60"
              >
                <RefreshIcon className="w-4 h-4" />
                <span>{isLoading ? 'Refreshing...' : 'Refresh'}</span>
              </button>
            </footer>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}


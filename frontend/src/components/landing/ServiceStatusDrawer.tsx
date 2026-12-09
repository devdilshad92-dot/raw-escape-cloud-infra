import { AnimatePresence, motion } from 'framer-motion';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import type { PublicServiceStatus } from '../../types/landing';
import { CloseIcon, RefreshIcon } from '../common/Icons';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';

interface ServiceStatusDrawerProps {
  isOpen: boolean;
  serviceStatus: PublicServiceStatus;
  onClose: () => void;
  onRefresh: () => void;
}

const STATE_LABELS: Record<PublicServiceStatus['state'], string> = {
  checking: 'Checking',
  operational: 'Operational',
  degraded: 'Degraded',
  unavailable: 'Unavailable',
};

const STATE_STYLES: Record<PublicServiceStatus['state'], string> = {
  checking: 'text-on-surface-variant',
  operational: 'text-success',
  degraded: 'text-warning',
  unavailable: 'text-error',
};

const DOT_STYLES: Record<PublicServiceStatus['state'], string> = {
  checking: 'bg-outline',
  operational: 'bg-success',
  degraded: 'bg-warning',
  unavailable: 'bg-error',
};

/**
 * Slide-over service availability drawer.
 * Per AGENTS.md Section 7, public view exposes only availability and last check timestamp;
 * detailed infrastructure telemetry remains restricted to authorized administrators.
 */
export function ServiceStatusDrawer({
  isOpen,
  serviceStatus,
  onClose,
  onRefresh,
}: ServiceStatusDrawerProps) {
  useEscapeKey(isOpen, onClose);

  const formattedTime = serviceStatus.lastCheckedAt
    ? new Date(serviceStatus.lastCheckedAt).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      })
    : 'Not yet checked';

  return (
    <AnimatePresence>
      {isOpen ? (
        <div className="fixed inset-0 z-50 flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_EXIT_TRANSITION}
            onClick={onClose}
            className="fixed inset-0 bg-primary/40"
            aria-hidden="true"
          />

          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="service-status-drawer-title"
            initial={{ x: '100%', opacity: 0.5 }}
            animate={{ x: 0, opacity: 1 }}
            exit={{ x: '100%', opacity: 0.5 }}
            transition={SURFACE_ENTER_TRANSITION}
            className="relative z-10 w-full max-w-md h-[100dvh] overflow-y-auto bg-surface text-on-surface border-l border-outline-variant p-3.5 sm:p-gutter-lg md:p-gutter-xl flex flex-col justify-between gap-gutter-lg shadow-xl"
          >
            <div className="flex flex-col gap-gutter-lg">
              <header className="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
                <div className="flex items-center gap-gutter-sm">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${DOT_STYLES[serviceStatus.state]}`}
                    aria-hidden="true"
                  />
                  <div className="flex flex-col">
                    <h2
                      id="service-status-drawer-title"
                      className="font-headline text-title-lg text-on-surface"
                    >
                      Service Status
                    </h2>
                    <span className="font-mono text-mono-sm text-on-surface-variant">
                      Public availability summary
                    </span>
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Close service status drawer"
                  onClick={onClose}
                  className="inline-flex items-center justify-center w-9 h-9 rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container transition-colors duration-state-change ease-state-change"
                >
                  <CloseIcon className="w-5 h-5" />
                </button>
              </header>

              <div className="p-gutter-md rounded-md bg-surface-container-low border border-outline-variant flex flex-col gap-gutter-sm">
                <div className="flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    API Availability
                  </span>
                  <span className={`font-mono text-title-md ${STATE_STYLES[serviceStatus.state]}`}>
                    {STATE_LABELS[serviceStatus.state]}
                  </span>
                </div>
                <p className="font-body text-body-md text-on-surface-variant">
                  {serviceStatus.summary}
                </p>
                <div className="pt-gutter-xs border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
                  <span className="font-label text-label-sm text-on-surface-variant">
                    Last checked
                  </span>
                  <span className="font-mono text-mono-sm text-on-surface tabular-nums">
                    {formattedTime}
                  </span>
                </div>
              </div>

              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-body text-label-sm text-on-surface-variant">
                  Detailed infrastructure telemetry is restricted to authorized administrators.
                </span>
                <button
                  type="button"
                  onClick={onRefresh}
                  className="inline-flex items-center gap-gutter-xs font-mono text-mono-sm text-secondary hover:text-primary transition-colors duration-state-change ease-state-change shrink-0"
                >
                  <RefreshIcon className="w-4 h-4" />
                  <span>Refresh</span>
                </button>
              </div>
            </div>

            <footer className="pt-gutter-md border-t border-outline-variant flex items-center justify-end">
              <button
                type="button"
                onClick={onClose}
                className="inline-flex items-center justify-center min-h-[48px] px-gutter-xl bg-primary text-on-primary rounded-md font-label text-label-lg hover:bg-secondary transition-colors duration-state-change ease-state-change"
              >
                Done
              </button>
            </footer>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}

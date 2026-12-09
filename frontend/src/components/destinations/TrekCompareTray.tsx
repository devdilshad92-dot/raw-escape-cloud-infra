import { AnimatePresence, motion } from 'framer-motion';
import { SURFACE_ENTER_TRANSITION } from '../../styles/motion';
import type { TrekComparison, TripSummary } from '../../types/landing';
import { CloseIcon } from '../common/Icons';

interface TrekCompareTrayProps {
  config: TrekComparison;
  compared: TripSummary[];
  onRemove: (trip: TripSummary) => void;
  onClear: () => void;
  onOpen: () => void;
}

/** Bottom tray listing the treks picked for comparison, with the button that opens it. */
export function TrekCompareTray({ config, compared, onRemove, onClear, onOpen }: TrekCompareTrayProps) {
  const canOpen = compared.length >= 2;
  return (
    <AnimatePresence>
      {compared.length > 0 && (
        <motion.aside
          aria-label="Treks to compare"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={SURFACE_ENTER_TRANSITION}
          className="fixed inset-x-0 bottom-0 z-40 border-t border-outline-variant bg-surface/95 px-page-margin py-gutter-sm shadow-[0_-4px_20px_rgba(0,0,0,0.06)] backdrop-blur-sm"
        >
          <div className="mx-auto flex max-w-7xl flex-col gap-gutter-sm sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 flex-col gap-gutter-xs">
              <p role="status" className="font-label text-label-md text-on-surface-variant">
                {compared.length} of {config.maxTrips} selected
                {!canOpen && ' · pick one more'}
              </p>
              <ul className="flex flex-wrap gap-gutter-xs">
                {compared.map((trip) => (
                  <li
                    key={trip.id}
                    className="inline-flex items-center gap-1 rounded-full bg-surface-container-low py-1 pl-gutter-sm pr-1 font-label text-label-sm text-on-surface"
                  >
                    <span className="max-w-[10rem] truncate">{trip.title}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${trip.title} from comparison`}
                      onClick={() => onRemove(trip)}
                      className="inline-flex h-6 w-6 items-center justify-center rounded-full hover:bg-surface-container"
                    >
                      <CloseIcon className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
            <div className="flex shrink-0 gap-gutter-sm">
              <button
                type="button"
                onClick={onClear}
                className="min-h-[44px] rounded-md px-gutter-md font-label text-label-lg text-on-surface-variant hover:bg-surface-container-low"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={onOpen}
                disabled={!canOpen}
                className="min-h-[44px] flex-1 rounded-md bg-primary px-gutter-lg font-label text-label-lg text-on-primary hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50 sm:flex-none"
              >
                {config.openLabel}
              </button>
            </div>
          </div>
        </motion.aside>
      )}
    </AnimatePresence>
  );
}

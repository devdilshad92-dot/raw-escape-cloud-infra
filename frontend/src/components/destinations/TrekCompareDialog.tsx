import { AnimatePresence, motion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { TrekComparison, TripSummary } from '../../types/landing';
import { comparisonValue } from '../../utils/trekComparison';
import { CloseIcon } from '../common/Icons';

interface TrekCompareDialogProps {
  isOpen: boolean;
  config: TrekComparison;
  compared: TripSummary[];
  onRemove: (trip: TripSummary) => void;
  onClose: () => void;
}

/** Side-by-side table of the picked treks; rows and labels come from the CMS. */
export function TrekCompareDialog({ isOpen, config, compared, onRemove, onClose }: TrekCompareDialogProps) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEscapeKey(isOpen, onClose);

  useEffect(() => {
    if (!isOpen) return;
    const previous = document.activeElement as HTMLElement | null;
    window.setTimeout(() => closeRef.current?.focus(), 0);
    return () => previous?.focus?.();
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-page-margin">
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
            aria-labelledby="compare-title"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 16 }}
            transition={SURFACE_ENTER_TRANSITION}
            className="relative z-10 flex max-h-[90vh] w-full max-w-4xl flex-col gap-gutter-md overflow-y-auto rounded-t-xl border border-outline-variant bg-surface p-3.5 text-on-surface shadow-xl sm:rounded-xl sm:p-gutter-lg"
          >
            <header className="flex items-center justify-between border-b border-outline-variant pb-gutter-md">
              <h2 id="compare-title" className="font-headline text-title-lg text-on-surface">
                {config.openLabel}
              </h2>
              <button
                ref={closeRef}
                type="button"
                aria-label="Close comparison"
                onClick={onClose}
                className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </header>

            <div className="overflow-x-auto">
              {/* Sized so two treks fit side by side on a 360px phone; a third scrolls. */}
              <table
                style={{ minWidth: `${6 + compared.length * 7}rem` }}
                className="w-full table-fixed border-collapse text-left font-body text-body-md"
              >
                <thead>
                  <tr>
                    <td className="w-24 sm:w-40" />
                    {compared.map((trip) => (
                      <th key={trip.id} scope="col" className="px-gutter-sm pb-gutter-sm align-top">
                        <div className="flex flex-col gap-gutter-xs">
                          <img
                            src={trip.coverImageUrl}
                            alt=""
                            className="aspect-video w-full rounded-md bg-surface-container object-cover"
                          />
                          <Link
                            to={`/destinations/${trip.slug}`}
                            className="font-headline text-label-lg sm:text-title-md text-on-surface hover:text-secondary"
                          >
                            {trip.title}
                          </Link>
                          <button
                            type="button"
                            onClick={() => onRemove(trip)}
                            className="self-start font-label text-label-sm text-on-surface-variant underline hover:text-error"
                          >
                            Remove
                            <span className="sr-only"> {trip.title}</span>
                          </button>
                        </div>
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-outline-variant">
                  {config.fields.map((field) => (
                    <tr key={field.key}>
                      <th
                        scope="row"
                        className="py-gutter-sm pr-gutter-sm font-label text-label-md text-on-surface-variant"
                      >
                        {field.label}
                      </th>
                      {compared.map((trip) => (
                        <td
                          key={trip.id}
                          className="px-gutter-sm py-gutter-sm align-top text-on-surface"
                        >
                          {comparisonValue(trip, field.key)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

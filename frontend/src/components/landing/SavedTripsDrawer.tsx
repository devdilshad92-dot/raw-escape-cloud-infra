import { AnimatePresence, motion } from 'framer-motion';
import { Heart, Trash2 } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import type { TripBatchCardData } from '../../types/landing';
import { CloseIcon } from '../common/Icons';
import { EditorialImage } from '../common/EditorialImage';
import { PriceTag } from '../common/PriceTag';

interface SavedTripsDrawerProps {
  isOpen: boolean;
  onClose: () => void;
  savedTrips: TripBatchCardData[];
  onRemove: (slug: string) => void;
  onClearAll: () => void;
}

/**
 * Device-local Saved Trips drawer displaying shortlisted trips with live
 * prices and availability from currently published batches.
 */
export function SavedTripsDrawer({
  isOpen,
  onClose,
  savedTrips,
  onRemove,
  onClearAll,
}: SavedTripsDrawerProps) {
  useEscapeKey(isOpen, onClose);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-[70] flex justify-end">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_EXIT_TRANSITION}
            onClick={onClose}
            className="fixed inset-0 bg-primary/45"
            aria-hidden="true"
          />

          <motion.aside
            role="dialog"
            aria-modal="true"
            aria-labelledby="saved-trips-title"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={SURFACE_ENTER_TRANSITION}
            className="relative z-10 w-full max-w-md h-full bg-surface text-on-surface border-l border-outline-variant shadow-2xl flex flex-col"
          >
            <header className="flex items-center justify-between gap-gutter-sm px-gutter-lg py-gutter-md border-b border-outline-variant">
              <div className="flex flex-col">
                <h2 id="saved-trips-title" className="font-headline text-title-lg text-on-surface">
                  Saved adventures
                </h2>
                <p className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {savedTrips.length} {savedTrips.length === 1 ? 'trip' : 'trips'}
                </p>
              </div>
              <button
                type="button"
                aria-label="Close saved trips"
                onClick={onClose}
                className="inline-flex h-11 w-11 items-center justify-center rounded-full bg-surface-container-low text-on-surface hover:bg-surface-container"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </header>

            <div className="flex-1 overflow-y-auto p-gutter-lg flex flex-col gap-gutter-md">
              {savedTrips.length === 0 ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-gutter-sm py-12">
                  <span className="inline-flex h-14 w-14 items-center justify-center rounded-full bg-surface-container-low text-on-surface-variant">
                    <Heart className="h-6 w-6" aria-hidden="true" />
                  </span>
                  <p className="font-headline text-title-md text-on-surface">
                    No saved adventures yet
                  </p>
                  <p className="font-body text-body-sm text-on-surface-variant max-w-xs">
                    Tap the heart on any trek card to shortlist departures you want to compare or book later.
                  </p>
                </div>
              ) : (
                <ul className="flex flex-col gap-gutter-sm">
                  {savedTrips.map((trip) => (
                    <li
                      key={trip.tripSlug}
                      className="flex items-center gap-gutter-md p-3 rounded-2xl border border-champagne/25 bg-surface-container-lowest"
                    >
                      <Link
                        to={`/destinations/${trip.tripSlug}`}
                        onClick={onClose}
                        className="shrink-0"
                      >
                        <EditorialImage
                          src={trip.imageUrl}
                          alt={trip.imageAlt}
                          className="h-20 w-20 rounded-xl"
                        />
                      </Link>
                      <div className="flex-1 min-w-0 flex flex-col gap-1">
                        <Link
                          to={`/destinations/${trip.tripSlug}`}
                          onClick={onClose}
                          className="font-headline text-title-sm text-on-surface hover:text-secondary line-clamp-1"
                        >
                          {trip.title}
                        </Link>
                        <p className="font-body text-label-sm text-on-surface-variant truncate">
                          {[trip.durationLabel, trip.difficulty].filter(Boolean).join(' · ')}
                        </p>
                        <PriceTag
                          price={trip.priceFormatted}
                          originalPrice={trip.originalPriceFormatted}
                          className="inline-flex items-baseline gap-1.5"
                          priceClassName="font-mono text-title-sm text-primary tabular-nums"
                        />
                      </div>
                      <button
                        type="button"
                        aria-label={`Remove ${trip.title} from saved trips`}
                        onClick={() => onRemove(trip.tripSlug)}
                        className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container hover:text-error"
                      >
                        <Trash2 className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <footer className="px-gutter-lg py-gutter-md pb-[max(1rem,env(safe-area-inset-bottom))] border-t border-outline-variant flex items-center justify-between gap-gutter-sm">
              <span className="font-body text-label-sm text-on-surface-variant">
                Saved on this device
              </span>
              {savedTrips.length > 0 && (
                <button
                  type="button"
                  onClick={onClearAll}
                  className="min-h-[44px] px-gutter-sm font-label text-label-sm text-on-surface-variant underline underline-offset-4 hover:text-error"
                >
                  Clear all
                </button>
              )}
            </footer>
          </motion.aside>
        </div>
      )}
    </AnimatePresence>
  );
}


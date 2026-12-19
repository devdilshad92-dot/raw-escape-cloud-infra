import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useEffect, useRef } from 'react';
import { useFocusTrap } from '../../hooks/useFocusTrap';
import { SURFACE_ENTER_TRANSITION, SURFACE_EXIT_TRANSITION } from '../../styles/motion';
import { CloseIcon } from '../common/Icons';
import { TrekBookingPanel, type TrekBookingPanelProps } from './TrekBookingPanel';

interface TrekBookingSheetProps {
  isOpen: boolean;
  onClose: () => void;
  panel: TrekBookingPanelProps;
}

/** Bottom sheet with the booking panel, for screens without room for the side card. */
export function TrekBookingSheet({ isOpen, onClose, panel }: TrekBookingSheetProps) {
  const sheetRef = useRef<HTMLDivElement>(null);
  const prefersReducedMotion = useReducedMotion() ?? false;
  useFocusTrap(isOpen, sheetRef, onClose);

  useEffect(() => {
    if (!isOpen) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [isOpen]);

  return (
    <AnimatePresence>
      {isOpen && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <motion.div
            aria-hidden="true"
            onClick={onClose}
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={SURFACE_ENTER_TRANSITION}
            className="absolute inset-0 bg-on-surface/40"
          />
          <motion.div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="trek-booking-sheet-heading"
            tabIndex={-1}
            initial={prefersReducedMotion ? false : { y: '100%' }}
            animate={{ y: 0 }}
            exit={prefersReducedMotion ? undefined : { y: '100%', transition: SURFACE_EXIT_TRANSITION }}
            transition={SURFACE_ENTER_TRANSITION}
            className="relative flex max-h-[88dvh] w-full max-w-xl flex-col rounded-t-3xl border-t border-outline-variant bg-surface pb-[env(safe-area-inset-bottom)] shadow-2xl"
          >
            <header className="flex items-center justify-between gap-gutter-md border-b border-outline-variant px-gutter-lg py-gutter-sm">
              <h2 id="trek-booking-sheet-heading" className="font-headline text-title-lg text-on-surface">
                Plan your booking
              </h2>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close booking options"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container"
              >
                <CloseIcon className="h-5 w-5" />
              </button>
            </header>
            <div className="overflow-y-auto overscroll-contain px-gutter-lg py-gutter-lg">
              <TrekBookingPanel {...panel} onNavigate={onClose} />
            </div>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

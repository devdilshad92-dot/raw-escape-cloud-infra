import { X } from 'lucide-react';
import { useId, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { useFocusTrap } from '../../../hooks/useFocusTrap';

interface TrekDialogProps {
  title: string;
  description?: ReactNode;
  closeLabel?: string;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

/**
 * Bottom sheet on phones, centred dialog from `sm`. React events bubble through portals, so
 * submit and click are stopped here: nothing inside can submit the trek form behind it.
 */
export function TrekDialog({
  title,
  description,
  closeLabel = 'Close',
  onClose,
  footer,
  children,
}: TrekDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const headingId = useId();
  useFocusTrap(true, dialogRef, onClose);
  return createPortal(
    <div
      role="presentation"
      className="admin-studio fixed inset-0 z-50 flex items-end justify-center bg-admin-gray-900/40 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        if (e.target === e.currentTarget) onClose();
      }}
      onSubmit={(e) => e.stopPropagation()}
      onInvalid={(e) => e.stopPropagation()}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={headingId}
        tabIndex={-1}
        className="flex max-h-[90dvh] w-full flex-col rounded-t-2xl bg-white shadow-2xl focus:outline-none sm:max-w-2xl sm:rounded-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-admin-gray-200 px-4 py-3">
          <div className="min-w-0">
            <h2 id={headingId} className="font-admin-sans text-lg font-semibold text-admin-gray-900">
              {title}
            </h2>
            {description && <p className="mt-0.5 text-sm text-admin-gray-600">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={closeLabel}
            className="inline-flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-admin-gray-200 bg-white text-admin-gray-700 hover:bg-admin-gray-100"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto p-4">{children}</div>
        {footer && (
          <footer className="flex flex-col gap-2 border-t border-admin-gray-200 p-4 sm:flex-row sm:justify-end">
            {footer}
          </footer>
        )}
      </div>
    </div>,
    document.body,
  );
}

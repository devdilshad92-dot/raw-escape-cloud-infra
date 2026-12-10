import { useEffect, useId, useRef, useState, type ReactNode } from 'react';

interface InfoTipProps {
  /** Field name, read as "About <label>" by screen readers. */
  label: string;
  children: ReactNode;
}

/**
 * Small "i" button that toggles a short explanation. Click/tap based so it works on
 * touch and keyboard alike; closes on Escape or a click outside.
 */
export function InfoTip({ label, children }: InfoTipProps) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const rootRef = useRef<HTMLSpanElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open]);

  return (
    <span ref={rootRef} className="relative inline-flex">
      <button
        ref={buttonRef}
        type="button"
        aria-label={`About ${label}`}
        aria-expanded={open}
        aria-controls={open ? panelId : undefined}
        onClick={() => setOpen((v) => !v)}
        className={`relative inline-flex h-4 w-4 items-center justify-center rounded-full border font-label text-[10px] font-bold leading-none transition-colors after:absolute after:-inset-3 after:content-[''] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
          open
            ? 'border-primary bg-primary text-on-primary'
            : 'border-on-surface-variant/50 text-on-surface-variant hover:border-primary hover:text-primary'
        }`}
      >
        i
      </button>
      {open && (
        <span
          id={panelId}
          role="note"
          className="absolute left-0 top-full z-40 mt-2 w-64 max-w-[calc(100vw-2rem)] rounded-lg border border-champagne/40 bg-surface-container-lowest p-3 font-body text-body-sm text-on-surface shadow-lg"
        >
          {children}
        </span>
      )}
    </span>
  );
}

interface FieldLabelProps {
  htmlFor: string;
  children: string;
  tip: ReactNode;
}

/** Field label with an inline InfoTip; the tip sits beside the label, not inside it. */
export function FieldLabel({ htmlFor, children, tip }: FieldLabelProps) {
  return (
    <span className="flex items-center gap-1.5">
      <label htmlFor={htmlFor} className="font-label text-label-sm text-on-surface-variant">
        {children}
      </label>
      <InfoTip label={children}>{tip}</InfoTip>
    </span>
  );
}

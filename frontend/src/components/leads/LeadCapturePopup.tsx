import { AnimatePresence, motion } from 'framer-motion';
import { MessageCircle, X } from 'lucide-react';
import { useEffect, useId, useRef, useState, type FormEvent, type PointerEvent } from 'react';
import { useLocation } from 'react-router-dom';
import { useEscapeKey } from '../../hooks/useEscapeKey';
import { MD_UP, useMediaQuery } from '../../hooks/useMediaQuery';
import { submitLead } from '../../services/landingApi';
import { LUXE_EASE } from '../../styles/motion';
import type { SiteSettings } from '../../types/landing';
import { phoneError } from '../../utils/phone';

/** Remembers a dismissal or submission so the popup does not return on this browser. */
export const LEAD_POPUP_STORAGE_KEY = 'rawescape:lead-popup';
const DRAG_CLOSE_PX = 80;

function isSuppressed(): boolean {
  try {
    return window.localStorage.getItem(LEAD_POPUP_STORAGE_KEY) !== null;
  } catch {
    return false;
  }
}

function suppress(reason: 'dismissed' | 'submitted'): void {
  try {
    window.localStorage.setItem(LEAD_POPUP_STORAGE_KEY, reason);
  } catch {
    // Private mode: the popup may show again next visit, which is acceptable.
  }
}

/** Up to two initials from the CMS site title, for the concierge crest. */
function monogramOf(siteTitle: string | null | undefined): string {
  return (siteTitle ?? '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((word) => word[0]!.toUpperCase())
    .join('');
}

interface LeadCapturePopupProps {
  settings: SiteSettings | null | undefined;
  /** Trek being viewed, sent with the lead so the team knows the interest. */
  tripSlug?: string | null;
  /** Classes for pages whose own controls sit in the bottom-right corner. */
  placementClassName?: string;
  /** Where the small phone strip sits; raise it on pages with a bar at the bottom. */
  stripClassName?: string;
}

/**
 * CMS-driven concierge popup, shown once after `leadPopupDelaySeconds`: a floating glass card on
 * larger screens, and on phones a small strip that opens into a bottom sheet when tapped, so it
 * never covers dates or the booking bar uninvited. It is non-modal, closes on Escape or a downward drag, and stays away once dismissed.
 */
export function LeadCapturePopup({
  settings,
  tripSlug,
  placementClassName = '',
  stripClassName = 'bottom-3',
}: LeadCapturePopupProps) {
  const location = useLocation();
  const titleId = useId();
  const [isOpen, setIsOpen] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const isWide = useMediaQuery(MD_UP);
  const nameInput = useRef<HTMLInputElement>(null);
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [isDone, setIsDone] = useState(false);
  const dragStartY = useRef<number | null>(null);
  const [dragY, setDragY] = useState(0);

  const enabled = Boolean(settings?.leadPopupEnabled && settings.leadPopupTitle);
  const monogram = monogramOf(settings?.siteTitle);
  const delayMs = Math.max(0, settings?.leadPopupDelaySeconds ?? 0) * 1000;

  useEffect(() => {
    if (!enabled || isSuppressed()) return undefined;
    const timer = window.setTimeout(() => setIsOpen(true), delayMs);
    return () => window.clearTimeout(timer);
  }, [enabled, delayMs]);

  // The strip's button disappears when it opens the form, so keyboard focus moves on with it.
  useEffect(() => {
    if (isExpanded) nameInput.current?.focus({ preventScroll: true });
  }, [isExpanded]);

  const close = () => {
    if (!isDone) suppress('dismissed');
    setIsOpen(false);
  };
  useEscapeKey(isOpen, close);

  if (!enabled || !settings) return null;
  const page = settings.enquiryPage;

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    const name = fullName.trim();
    if (name.length < 2) {
      setError('Please enter your name.');
      return;
    }
    const phoneProblem = phoneError(phone);
    if (phoneProblem) {
      setError(phoneProblem);
      return;
    }
    setError(null);
    setIsSending(true);
    try {
      await submitLead({
        fullName: name,
        phone,
        interestedTripSlug: tripSlug ?? null,
        sourceChannel: 'WEBSITE_POPUP',
        sourcePage: `${location.pathname}${location.search}`.slice(0, 300),
      });
      suppress('submitted');
      setIsDone(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'We could not send your details.');
    } finally {
      setIsSending(false);
    }
  };

  const onHandleDown = (event: PointerEvent<HTMLDivElement>) => {
    dragStartY.current = event.clientY;
    event.currentTarget.setPointerCapture?.(event.pointerId);
  };
  const onHandleMove = (event: PointerEvent<HTMLDivElement>) => {
    if (dragStartY.current === null) return;
    setDragY(Math.max(0, event.clientY - dragStartY.current));
  };
  const onHandleUp = () => {
    const shouldClose = dragY > DRAG_CLOSE_PX;
    dragStartY.current = null;
    setDragY(0);
    if (shouldClose) close();
  };

  const whatsappHref = settings.whatsappUrl ?? null;
  const isStrip = isOpen && !isWide && !isExpanded;

  return (
    <AnimatePresence>
      {isStrip && (
        <motion.section
          key="lead-strip"
          aria-label={settings.leadPopupTitle ?? undefined}
          data-testid="lead-strip"
          initial={{ opacity: 0, y: 24 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: 24 }}
          transition={{ duration: 0.25, ease: LUXE_EASE }}
          className={`fixed inset-x-3 z-30 flex items-center rounded-2xl border border-champagne/30 bg-surface shadow-glass ${stripClassName}`}
        >
          <button
            type="button"
            onClick={() => setIsExpanded(true)}
            className="flex min-h-[56px] min-w-0 flex-1 items-center gap-3 rounded-l-2xl py-2 pl-4 text-left"
          >
            <MessageCircle className="h-5 w-5 shrink-0 text-secondary" aria-hidden="true" />
            <span className="font-label text-label-lg text-on-surface">
              {settings.leadPopupTitle}
            </span>
          </button>
          <button
            type="button"
            onClick={close}
            aria-label="Close"
            className="inline-flex h-12 w-12 shrink-0 items-center justify-center rounded-full text-on-surface-variant"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </motion.section>
      )}
      {isOpen && !isStrip && (
        <motion.section
          key="lead-popup"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          data-testid="lead-popup"
          initial={{ opacity: 0, y: 48 }}
          animate={{ opacity: 1, y: dragY }}
          exit={{ opacity: 0, y: 48 }}
          transition={dragY !== 0 ? { duration: 0 } : { duration: 0.6, ease: LUXE_EASE }}
          className={`fixed z-40 inset-x-0 bottom-0 md:inset-x-auto md:right-6 md:bottom-6 md:w-[380px] rounded-t-3xl md:rounded-3xl border border-champagne/30 bg-surface/95 backdrop-blur-md shadow-glass pb-[max(1.25rem,env(safe-area-inset-bottom))] ${placementClassName}`}
        >
          <div
            aria-hidden="true"
            data-testid="lead-popup-handle"
            onPointerDown={onHandleDown}
            onPointerMove={onHandleMove}
            onPointerUp={onHandleUp}
            onPointerCancel={onHandleUp}
            className="md:hidden flex justify-center pt-3 pb-1 touch-none cursor-grab"
          >
            <span className="h-1 w-10 rounded-full bg-champagne/40" />
          </div>
          <div className="px-6 pt-2 md:pt-6 flex flex-col gap-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex flex-col gap-2">
                {settings.leadPopupBadge && (
                  <span className="self-start font-label text-[11px] leading-4 font-semibold uppercase tracking-[0.22em] text-secondary">
                    {settings.leadPopupBadge}
                  </span>
                )}
                <h2 id={titleId} className="font-display text-headline-md font-normal tracking-tight text-on-surface text-balance">
                  {isDone && page ? page.successHeading : settings.leadPopupTitle}
                </h2>
              </div>
              <button
                type="button"
                onClick={close}
                aria-label="Close"
                className="shrink-0 inline-flex h-10 w-10 items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container active:scale-[0.96] transition-transform"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Monogram crest divider between the greeting and the form. */}
            <div aria-hidden="true" data-testid="lead-popup-crest" className="flex items-center gap-3">
              <span className="h-px flex-1 bg-champagne/40" />
              <span className="inline-flex h-8 min-w-8 px-1 items-center justify-center rounded-full border border-secondary/40 font-display text-label-sm italic text-secondary">
                {monogram || '✦'}
              </span>
              <span className="h-px flex-1 bg-champagne/40" />
            </div>

            {isDone ? (
              <p role="status" className="font-body text-body-md text-on-surface-variant">
                {page?.successMessage}
              </p>
            ) : (
              <>
                {settings.leadPopupSubtitle && (
                  <p className="font-body text-body-md leading-relaxed text-on-surface-variant">
                    {settings.leadPopupSubtitle}
                  </p>
                )}
                <form onSubmit={handleSubmit} noValidate className="flex flex-col gap-2.5">
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-on-surface-variant">Full name</span>
                    <input
                      ref={nameInput}
                      type="text"
                      autoComplete="name"
                      maxLength={120}
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className="min-h-[48px] rounded-xl border border-stone-300/60 bg-surface-container-lowest px-3 font-body text-body-md focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </label>
                  <label className="flex flex-col gap-1">
                    <span className="font-label text-label-sm text-on-surface-variant">
                      WhatsApp number
                    </span>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      maxLength={32}
                      value={phone}
                      onChange={(e) => setPhone(e.target.value)}
                      className="min-h-[48px] rounded-xl border border-stone-300/60 bg-surface-container-lowest px-3 font-body text-body-md tabular-nums focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                  </label>
                  {error && (
                    <p role="alert" className="font-body text-body-sm text-error">
                      {error}
                    </p>
                  )}
                  <button
                    type="submit"
                    disabled={isSending}
                    className="min-h-[48px] rounded-full bg-primary text-on-primary font-label text-label-lg tracking-[0.04em] ring-1 ring-inset ring-champagne/40 shadow-card active:scale-[0.98] transition-transform disabled:opacity-60"
                  >
                    {isSending ? 'Sending…' : settings.leadPopupCtaLabel}
                  </button>
                </form>
              </>
            )}

            {whatsappHref && page?.whatsappCtaLabel && (
              <a
                href={whatsappHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[44px] inline-flex items-center justify-center gap-2 rounded-full border border-champagne/40 font-label text-label-md text-on-surface hover:bg-surface-container active:scale-[0.98] transition-transform"
              >
                <MessageCircle className="h-4 w-4" aria-hidden="true" />
                {page.whatsappCtaLabel}
              </a>
            )}
          </div>
        </motion.section>
      )}
    </AnimatePresence>
  );
}

import { motion, useReducedMotion } from 'framer-motion';
import { ChevronUp } from 'lucide-react';
import { Link } from 'react-router-dom';
import { PriceTag } from '../common/PriceTag';
import { WhatsAppIcon } from '../common/Icons';

/** What the main button does for the current choice; shared with the booking panel. */
export type TrekAction =
  | { kind: 'book'; href: string }
  | { kind: 'waitlist' }
  | { kind: 'notify' }
  | { kind: 'browse' }
  /** The choice cannot be booked as it stands, e.g. more travellers than seats. */
  | { kind: 'options'; message: string; label?: string };

interface TrekActionBarProps {
  /** Context line, e.g. "From Kochi · Batch #38 · 4 seats left". */
  contextLabel: string;
  /** Per-seat price for the current choice (package or batch). */
  price: string;
  originalPrice?: string | null;
  /** What the main action does for the selected departure. */
  action: TrekAction;
  /** Opens the booking sheet; the price area becomes its button. */
  onOpenOptions?: () => void;
  /** WhatsApp link pre-filled with the current trip, batch, package and group size. */
  whatsappHref?: string | null;
}

const PRIMARY =
  'min-h-[48px] px-gutter-lg md:px-gutter-xl rounded-md font-label text-label-lg inline-flex items-center justify-center whitespace-nowrap transition-colors';

/**
 * Sticky bottom bar on trek pages. It is `sticky` (not `fixed`) as the last child of
 * `<main>`: it takes up its own space, so the page's last section is never hidden behind it,
 * and it stops above the footer. Bottom padding clears the phone's home indicator.
 */
export function TrekActionBar({
  contextLabel,
  price,
  originalPrice,
  action,
  onOpenOptions,
  whatsappHref,
}: TrekActionBarProps) {
  const prefersReducedMotion = useReducedMotion() ?? false;

  const summary = (
    <span className="flex min-w-0 flex-col">
      <span
        data-testid="trek-action-context"
        className="truncate font-mono text-mono-sm text-[#FAF8F5]/75 md:text-on-surface-variant"
      >
        {contextLabel}
      </span>
      <span data-testid="trek-action-price" className="flex items-baseline gap-gutter-xs">
        <PriceTag
          price={price}
          originalPrice={originalPrice}
          className="inline-flex items-baseline gap-gutter-xs"
          priceClassName="font-mono text-title-lg md:text-headline-sm text-[#FAF8F5] md:text-primary tabular-nums"
        />
        <span className="font-body text-body-sm text-[#FAF8F5]/75 md:text-on-surface-variant">/ seat</span>
      </span>
    </span>
  );

  return (
    <motion.div
      role="region"
      aria-label="Price and booking actions"
      data-testid="trek-action-bar"
      initial={prefersReducedMotion ? false : { opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: prefersReducedMotion ? 0 : 0.35, ease: [0.22, 1, 0.36, 1] }}
      className="sticky bottom-0 z-30 border-t border-champagne/30 bg-[#0B1F17]/95 text-[#FAF8F5] md:border-outline-variant md:bg-surface/95 md:text-on-surface backdrop-blur-md shadow-[0_-4px_20px_rgba(0,0,0,0.12)] pb-[env(safe-area-inset-bottom)]"
    >
      <div className="max-w-5xl mx-auto px-page-margin md:px-gutter-xl py-gutter-sm md:py-gutter-md flex items-center justify-between gap-gutter-sm md:gap-gutter-md">
        {onOpenOptions ? (
          <button
            type="button"
            onClick={onOpenOptions}
            aria-haspopup="dialog"
            className="flex min-h-[48px] min-w-0 items-center gap-gutter-xs text-left"
          >
            {summary}
            <span className="sr-only">. Change date, package or travellers</span>
            <ChevronUp aria-hidden="true" className="h-5 w-5 shrink-0 opacity-75" />
          </button>
        ) : (
          summary
        )}

        <div className="flex shrink-0 items-center gap-gutter-xs md:gap-gutter-sm">
          {whatsappHref && (
            <a
              href={whatsappHref}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="WhatsApp us about this trip"
              className="min-h-[48px] min-w-[48px] px-gutter-sm md:px-gutter-lg rounded-md border border-success text-success bg-surface font-label text-label-lg inline-flex items-center justify-center gap-gutter-xs hover:bg-success hover:text-on-success transition-colors"
            >
              <WhatsAppIcon className="w-5 h-5 shrink-0" />
              <span className="hidden sm:inline">WhatsApp</span>
            </a>
          )}
          {action.kind === 'book' ? (
            <Link to={action.href} className={`${PRIMARY} bg-accent text-on-accent md:bg-primary md:text-on-primary hover:opacity-95`}>
              Book Now
            </Link>
          ) : action.kind === 'waitlist' ? (
            <a href="#batch-waitlist" className={`${PRIMARY} border border-primary bg-surface text-primary`}>
              Join Waitlist
            </a>
          ) : action.kind === 'notify' ? (
            <a href="#season-notify" className={`${PRIMARY} border border-primary bg-surface text-primary`}>
              Notify Me
            </a>
          ) : action.kind === 'options' ? (
            <button
              type="button"
              onClick={onOpenOptions}
              className={`${PRIMARY} border border-primary bg-surface text-primary`}
            >
              {action.label ?? 'Check Seats'}
            </button>
          ) : (
            <Link to="/destinations" className={`${PRIMARY} border border-outline bg-surface text-on-surface`}>
              Browse Treks
            </Link>
          )}
        </div>
      </div>
    </motion.div>
  );
}

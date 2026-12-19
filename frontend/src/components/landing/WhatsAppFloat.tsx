import { WhatsAppIcon } from '../common/Icons';

interface WhatsAppFloatProps {
  whatsappUrl: string | null;
  /** Display and offset classes; pages with a bottom action bar lift or hide the button. */
  placementClassName?: string;
  /** Optional contextual hover label on desktop. */
  hintLabel?: string;
}

/**
 * Floating WhatsApp quick-chat action rendered when configured in CMS site settings.
 */
export function WhatsAppFloat({
  whatsappUrl,
  placementClassName = 'inline-flex bottom-[max(1.25rem,env(safe-area-inset-bottom))]',
  hintLabel = 'Need help choosing?',
}: WhatsAppFloatProps) {
  if (!whatsappUrl) {
    return null;
  }

  return (
    <div className={`fixed right-5 z-40 ${placementClassName} items-center gap-gutter-xs group`}>
      <span
        aria-hidden="true"
        className="hidden sm:inline-flex items-center rounded-full bg-surface-container-lowest border border-champagne/30 px-gutter-md py-1.5 font-label text-label-sm text-on-surface shadow-card opacity-0 translate-x-2 pointer-events-none transition-all duration-200 group-hover:opacity-100 group-hover:translate-x-0 group-focus-within:opacity-100 group-focus-within:translate-x-0"
      >
        {hintLabel}
      </span>
      <a
        href={whatsappUrl}
        target="_blank"
        rel="noopener noreferrer"
        aria-label="Chat on WhatsApp"
        className="inline-flex items-center gap-gutter-sm px-gutter-lg min-h-[48px] rounded-full bg-success text-on-success shadow-lg hover:bg-primary transition-colors duration-state-change ease-state-change"
      >
        <WhatsAppIcon className="w-5 h-5 shrink-0" />
        <span className="font-label text-label-lg">WhatsApp</span>
      </a>
    </div>
  );
}


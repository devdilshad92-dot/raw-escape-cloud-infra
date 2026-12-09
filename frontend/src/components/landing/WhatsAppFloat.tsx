import { WhatsAppIcon } from '../common/Icons';

interface WhatsAppFloatProps {
  whatsappUrl: string | null;
  /** Display and offset classes; pages with a bottom action bar lift or hide the button. */
  placementClassName?: string;
}

/**
 * Floating WhatsApp quick-chat action rendered when configured in CMS site settings.
 */
export function WhatsAppFloat({
  whatsappUrl,
  placementClassName = 'inline-flex bottom-5',
}: WhatsAppFloatProps) {
  if (!whatsappUrl) {
    return null;
  }

  return (
    <a
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat on WhatsApp"
      className={`fixed right-5 z-40 ${placementClassName} items-center gap-gutter-sm px-gutter-lg min-h-[48px] rounded-full bg-success text-on-success shadow-lg hover:bg-primary transition-colors duration-state-change ease-state-change`}
    >
      <WhatsAppIcon className="w-5 h-5 shrink-0" />
      <span className="font-label text-label-lg">WhatsApp</span>
    </a>
  );
}


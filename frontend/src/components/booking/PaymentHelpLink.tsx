import { WhatsAppIcon } from '../common/Icons';
import { buildWhatsAppPrefillUrl } from '../../utils/whatsappPrefill';

interface PaymentHelpLinkProps {
  /** CMS WhatsApp link; nothing renders when it is not configured. */
  whatsappUrl: string | null | undefined;
  bookingReference: string;
}

/**
 * Inline WhatsApp help beside payment actions. Unlike the floating pill it sits in the
 * page flow, so it never covers amounts or buttons on small screens.
 */
export function PaymentHelpLink({ whatsappUrl, bookingReference }: PaymentHelpLinkProps) {
  if (!whatsappUrl) return null;
  const href = buildWhatsAppPrefillUrl(
    whatsappUrl,
    `Hi, I need help with the payment for booking ${bookingReference}.`,
  );
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer"
      className="self-center inline-flex items-center gap-gutter-xs min-h-[44px] font-label text-label-md text-primary underline underline-offset-2 hover:text-secondary"
    >
      <WhatsAppIcon className="w-4 h-4 shrink-0" />
      <span>Questions? WhatsApp us</span>
    </a>
  );
}

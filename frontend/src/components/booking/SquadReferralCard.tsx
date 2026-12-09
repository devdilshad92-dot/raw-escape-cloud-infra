import { useEffect, useState } from 'react';
import { formatInr } from '../../utils/tripPackages';

interface SquadReferralCardProps {
  squadReferralCode: string;
  referralDiscountInr: number;
  tripTitle: string;
  batchId: string;
}

/**
 * Displays the personal "Bring Your Squad" referral code on confirmed booking passes with copy and WhatsApp share.
 */
export function SquadReferralCard({
  squadReferralCode,
  referralDiscountInr,
  tripTitle,
  batchId,
}: SquadReferralCardProps) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return undefined;
    const id = window.setTimeout(() => setCopied(false), 3000);
    return () => window.clearTimeout(id);
  }, [copied]);

  const origin = typeof window !== 'undefined' ? window.location.origin : '';
  const inviteUrl = `${origin}/book/${batchId}?ref=${encodeURIComponent(squadReferralCode)}`;
  const whatsappHref = `https://wa.me/?text=${encodeURIComponent(
    `Join me on ${tripTitle}! Use my squad referral code ${squadReferralCode} for ${formatInr(
      referralDiscountInr,
    )} off at checkout: ${inviteUrl}`,
  )}`;

  const handleCopy = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(squadReferralCode);
      }
      setCopied(true);
    } catch {
      setCopied(true);
    }
  };

  return (
    <section
      aria-labelledby="squad-referral-heading"
      data-testid="squad-referral-card"
      className="p-gutter-lg rounded-xl border border-secondary/40 bg-secondary-container/25 flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-start justify-between gap-gutter-md">
        <div className="flex flex-col gap-1">
          <h2 id="squad-referral-heading" className="font-headline text-title-lg text-on-surface">
            Bring Your Squad
          </h2>
          <p className="font-body text-body-sm text-on-surface-variant">
            Share your personal code so friends save {formatInr(referralDiscountInr)} when booking
            their seats.
          </p>
        </div>

        <span
          data-testid="squad-referral-code"
          className="px-gutter-md py-gutter-xs rounded-md bg-surface border border-outline font-mono text-title-md text-primary tracking-wider select-all"
        >
          {squadReferralCode}
        </span>
      </div>

      {copied && (
        <p role="status" className="font-body text-body-sm text-primary">
          Code {squadReferralCode} copied to clipboard.
        </p>
      )}

      <div className="flex flex-wrap gap-gutter-sm">
        <button
          type="button"
          onClick={handleCopy}
          className="min-h-[40px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-primary/90"
        >
          Copy Squad Code
        </button>
        <a
          href={whatsappHref}
          target="_blank"
          rel="noopener noreferrer"
          className="min-h-[40px] px-gutter-md rounded-md border border-outline bg-surface text-on-surface font-label text-label-md hover:bg-surface-container inline-flex items-center justify-center"
        >
          Invite Friends on WhatsApp
        </a>
      </div>
    </section>
  );
}


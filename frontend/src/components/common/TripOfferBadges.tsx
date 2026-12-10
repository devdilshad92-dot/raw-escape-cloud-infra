import { advancePillLabel } from '../../utils/tripOffer';

interface TripOfferBadgesProps {
  /** CMS badge copy such as "Group Discount Available". */
  groupDiscountLabel?: string | null;
  /** Per-seat advance from `effectiveAdvanceInr`; hidden when null. */
  advanceInr?: number | null;
  className?: string;
}

/** Group discount badge and "Reserve with ₹X advance • Balance at camp" pill, when configured. */
export function TripOfferBadges({ groupDiscountLabel, advanceInr, className = '' }: TripOfferBadgesProps) {
  const label = groupDiscountLabel?.trim();
  if (!label && !advanceInr) return null;
  return (
    <div className={`flex flex-wrap items-center gap-gutter-xs ${className}`}>
      {label && (
        <span
          data-testid="group-discount-badge"
          className="inline-flex items-center rounded-full bg-accent px-gutter-sm py-0.5 font-label text-label-sm text-on-accent"
        >
          {label}
        </span>
      )}
      {advanceInr ? (
        <span
          data-testid="advance-pill"
          className="inline-flex items-center rounded-full border border-champagne bg-surface-container-lowest px-gutter-sm py-0.5 font-label text-label-sm text-accent-ink tabular-nums"
        >
          {advancePillLabel(advanceInr)}
        </span>
      ) : null}
    </div>
  );
}

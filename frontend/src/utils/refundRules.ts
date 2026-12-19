import type { CancellationRules } from '../types/bookingChanges';

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** Plain sentences for a refund policy, longest notice first. */
export function describeTiers(rules: CancellationRules): string[] {
  const tiers = [...rules.tiers].sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  const lines = tiers.map((tier, i) => {
    const refund = tier.refundPercent === 0 ? 'no refund' : `${tier.refundPercent}% refund`;
    if (i === 0) {
      return tier.minDaysBefore === 0
        ? `Any time before the trek: ${refund}`
        : `${days(tier.minDaysBefore)} or more before: ${refund}`;
    }
    const upper = tiers[i - 1].minDaysBefore - 1;
    return upper === tier.minDaysBefore
      ? `${upper === 0 ? 'On the departure day' : `${days(upper)} before`}: ${refund}`
      : `${tier.minDaysBefore} to ${upper} days before: ${refund}`;
  });
  return [
    ...lines,
    `If we cancel: ${rules.operatorRefundPercent}% refund`,
    `If weather stops the trek: ${rules.weatherRefundPercent}% refund`,
    `If you do not arrive: ${rules.noShowRefundPercent}% refund`,
  ];
}

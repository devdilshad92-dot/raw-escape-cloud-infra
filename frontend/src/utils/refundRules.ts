import type { CancellationRules } from '../types/bookingChanges';

const days = (n: number) => (n === 1 ? '1 day' : `${n} days`);

/** Plain sentences for a refund policy, longest notice first. */
export function describeTiers(rules: CancellationRules): string[] {
  const say = (percent: number) => (percent === 0 ? 'no refund' : `${percent}% refund`);
  const tiers = [...rules.tiers].sort((a, b) => b.minDaysBefore - a.minDaysBefore);
  const lines = tiers.map((tier, i) => {
    const refund = say(tier.refundPercent);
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
    `If we cancel: ${say(rules.operatorRefundPercent)}`,
    `If weather stops the trek: ${say(rules.weatherRefundPercent)}`,
    `If you do not arrive: ${say(rules.noShowRefundPercent)}`,
  ];
}

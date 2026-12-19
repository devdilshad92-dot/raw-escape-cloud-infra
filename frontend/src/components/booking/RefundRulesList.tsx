import type { RefundRules } from '../../types/bookingChanges';
import { describeTiers } from '../../utils/refundRules';

/** The published refund rules, in plain sentences. */
export function RefundRulesList({ rules }: { rules: RefundRules }) {
  return (
    <ul className="flex list-disc flex-col gap-1 pl-5 font-body text-body-md text-on-surface-variant">
      {describeTiers(rules.rules).map((line) => (
        <li key={line}>{line}</li>
      ))}
    </ul>
  );
}

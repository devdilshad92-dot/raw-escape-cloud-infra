import { useId } from 'react';
import type { PaymentOption } from '../../types/booking';

interface PaymentOptionSelectorProps {
  value: PaymentOption;
  totalInr: number;
  /** Charged now with a deposit: per-seat advance × seats, plus any gear add-ons. */
  advanceTotalInr: number;
  disabled?: boolean;
  onChange: (option: PaymentOption) => void;
}

function formatInr(amountInr: number): string {
  return `₹${amountInr.toLocaleString('en-IN')}`;
}

/**
 * Full payment vs advance deposit choice, shown only when the batch offers a deposit that is
 * below the booking total. The server recomputes both amounts at reservation.
 */
export function PaymentOptionSelector({
  value,
  totalInr,
  advanceTotalInr,
  disabled = false,
  onChange,
}: PaymentOptionSelectorProps) {
  const name = useId();
  const balanceInr = Math.max(0, totalInr - advanceTotalInr);
  const options: { option: PaymentOption; title: string; detail: string }[] = [
    {
      option: 'FULL',
      title: 'Pay Full Amount',
      detail: `${formatInr(totalInr)} now. Nothing left to pay later.`,
    },
    {
      option: 'ADVANCE',
      title: 'Pay Advance Deposit',
      detail: `${formatInr(advanceTotalInr)} now, ${formatInr(balanceInr)} balance before departure.`,
    },
  ];

  return (
    <fieldset className="flex flex-col gap-gutter-xs" disabled={disabled}>
      <legend className="font-label text-label-sm text-on-surface-variant mb-gutter-xs">
        Payment
      </legend>
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-gutter-sm">
        {options.map(({ option, title, detail }) => {
          const checked = value === option;
          return (
            <label
              key={option}
              className={`flex items-start gap-gutter-sm p-gutter-md rounded-md border cursor-pointer ${
                checked
                  ? 'border-primary bg-primary-container/40'
                  : 'border-outline-variant bg-surface'
              }`}
            >
              <input
                type="radio"
                name={name}
                value={option}
                checked={checked}
                onChange={() => onChange(option)}
                className="mt-1"
              />
              <span className="flex flex-col gap-0.5">
                <span className="font-label text-label-lg text-on-surface">{title}</span>
                <span className="font-body text-body-sm text-on-surface-variant">{detail}</span>
              </span>
            </label>
          );
        })}
      </div>
    </fieldset>
  );
}

import type { GearItem } from '../../types/landing';
import {
  GEAR_MODE_GROUPS,
  MAX_GEAR_QUANTITY,
  gearItemsForMode,
  gearKey,
  gearModeLabel,
  gearUnitPrice,
  type GearQuantities,
} from '../../utils/gear';
import { formatInr } from '../../utils/tripPackages';

interface GearAddonSelectorProps {
  items: GearItem[];
  quantities: GearQuantities;
  disabled?: boolean;
  onChange: (key: string, quantity: number) => void;
  /** Set when the selector is used outside checkout, which has its own heading and note. */
  heading?: string;
  note?: string;
  headingId?: string;
}

/** Optional gear add-ons at checkout: a quantity stepper per item and mode it is offered in. */
export function GearAddonSelector({
  items,
  quantities,
  disabled = false,
  onChange,
  heading = 'Add Gear (optional)',
  note = 'Charged in full with your first payment. Prices are per item for the whole trip.',
  headingId = 'gear-addons-heading',
}: GearAddonSelectorProps) {
  return (
    <div
      role="group"
      aria-labelledby={headingId}
      className="flex flex-col gap-gutter-sm pt-gutter-xs border-t border-outline-variant"
    >
      <h3 id={headingId} className="font-label text-label-lg text-on-surface">
        {heading}
      </h3>
      {note && <p className="font-body text-body-sm text-on-surface-variant">{note}</p>}
      {GEAR_MODE_GROUPS.map(({ mode, heading: groupHeading }) =>
        gearItemsForMode(items, mode).length === 0 ? null : (
          <div key={mode} className="flex flex-col gap-gutter-xs">
            <h4
              id={`${headingId}-${mode.toLowerCase()}`}
              className="font-label text-label-sm uppercase tracking-[0.12em] text-champagne-ink"
            >
              {groupHeading}
            </h4>
            <ul
              aria-labelledby={`${headingId}-${mode.toLowerCase()}`}
              className="flex flex-col gap-gutter-xs"
            >
              {gearItemsForMode(items, mode).flatMap((item) => {
                const unit = gearUnitPrice(item, mode);
                if (unit === null) return [];
                const key = gearKey(item.id, mode);
                const quantity = quantities[key] ?? 0;
                const label = `${gearModeLabel(mode)} ${item.name}`;
                return [
                  <li
                    key={key}
                    data-selected={quantity > 0}
                    className={`flex flex-wrap items-center justify-between gap-gutter-sm p-gutter-md rounded-xl border transition-[box-shadow,background-color,border-color] duration-state-change ${
                      quantity > 0
                        ? 'border-primary ring-2 ring-primary bg-primary/[0.04]'
                        : 'border-stone-200/70 bg-surface-container-lowest'
                    }`}
                  >
                    <span className="flex flex-col">
                      <span className="font-body text-body-md text-on-surface">{label}</span>
                      <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                        {formatInr(unit)} each
                        {quantity > 0 ? ` · ${formatInr(unit * quantity)}` : ''}
                      </span>
                    </span>
                    <span className="flex items-center gap-gutter-xs">
                      <button
                        type="button"
                        aria-label={`Fewer: ${label}`}
                        disabled={disabled || quantity <= 0}
                        onClick={() => onChange(key, quantity - 1)}
                        className="w-9 h-9 rounded-full border border-outline-variant bg-surface-container-lowest hover:border-primary active:scale-95 transition-transform disabled:opacity-40"
                      >
                        −
                      </button>
                      <span
                        data-testid={`gear-qty-${key}`}
                        aria-live="polite"
                        className="w-6 text-center font-mono text-title-sm tabular-nums"
                      >
                        {quantity}
                      </span>
                      <button
                        type="button"
                        aria-label={`More: ${label}`}
                        disabled={disabled || quantity >= MAX_GEAR_QUANTITY}
                        onClick={() => onChange(key, quantity + 1)}
                        className="w-9 h-9 rounded-full border border-outline-variant bg-surface-container-lowest hover:border-primary active:scale-95 transition-transform disabled:opacity-40"
                      >
                        +
                      </button>
                    </span>
                  </li>,
                ];
              })}
            </ul>
          </div>
        ),
      )}
    </div>
  );
}

import type { GearItem } from '../../types/landing';
import { GEAR_MODE_GROUPS, gearItemsForMode, gearUnitPrice } from '../../utils/gear';
import { formatInr } from '../../utils/tripPackages';

interface GearRateCardProps {
  items: GearItem[];
}

/**
 * Gear travellers can add at checkout, split into whole-trek rentals and items to buy.
 * An item offered both ways appears in both lists.
 */
export function GearRateCard({ items }: GearRateCardProps) {
  return (
    <section aria-labelledby="gear-heading" className="flex flex-col gap-gutter-md">
      <div className="flex flex-col gap-1">
        <h2 id="gear-heading" className="font-headline text-headline-md text-on-surface">
          Gear to Rent or Buy
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Prices are per item for the whole trip. Add what you need at checkout.
        </p>
      </div>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
        {GEAR_MODE_GROUPS.map(({ mode, heading }) => {
          const offered = gearItemsForMode(items, mode);
          if (offered.length === 0) return null;
          const headingId = `gear-${mode.toLowerCase()}-heading`;
          return (
            <div
              key={mode}
              role="group"
              aria-labelledby={headingId}
              className="rounded-lg border border-outline-variant bg-surface-container-lowest"
            >
              <h3
                id={headingId}
                className="px-gutter-md py-gutter-sm border-b border-outline-variant bg-surface-container-low font-label text-label-lg text-on-surface"
              >
                {heading}
              </h3>
              <ul className="divide-y divide-outline-variant">
                {offered.map((item) => (
                  <li
                    key={item.id}
                    data-testid={`gear-rate-${item.id}-${mode}`}
                    className="flex items-start justify-between gap-gutter-sm px-gutter-md py-gutter-sm font-body text-body-md"
                  >
                    <span className="text-on-surface">
                      {item.name}
                      {item.notes && (
                        <span className="block font-body text-body-sm text-on-surface-variant">
                          {item.notes}
                        </span>
                      )}
                    </span>
                    <span className="font-mono tabular-nums text-on-surface">
                      {formatInr(gearUnitPrice(item, mode) ?? 0)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

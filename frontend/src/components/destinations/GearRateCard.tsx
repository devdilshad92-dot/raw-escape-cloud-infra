import type { GearItem } from '../../types/landing';
import { formatInr } from '../../utils/tripPackages';

interface GearRateCardProps {
  items: GearItem[];
}

/** Gear travellers can rent or buy for the trip; they add it at checkout. */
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
      <div className="overflow-x-auto rounded-lg border border-outline-variant">
        <table className="w-full text-left font-body text-body-md">
          <thead className="bg-surface-container-low font-label text-label-md text-on-surface-variant">
            <tr>
              <th scope="col" className="px-gutter-md py-gutter-sm">
                Item
              </th>
              <th scope="col" className="px-gutter-md py-gutter-sm text-right">
                Rent
              </th>
              <th scope="col" className="px-gutter-md py-gutter-sm text-right">
                Buy
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-outline-variant">
            {items.map((item) => (
              <tr key={item.id} data-testid={`gear-rate-${item.id}`}>
                <th scope="row" className="px-gutter-md py-gutter-sm font-normal text-on-surface">
                  {item.name}
                  {item.notes && (
                    <span className="block font-body text-body-sm text-on-surface-variant">
                      {item.notes}
                    </span>
                  )}
                </th>
                <td className="px-gutter-md py-gutter-sm text-right font-mono tabular-nums">
                  {item.rentPriceInr ? formatInr(item.rentPriceInr) : <span aria-label="Not available">—</span>}
                </td>
                <td className="px-gutter-md py-gutter-sm text-right font-mono tabular-nums">
                  {item.buyPriceInr ? formatInr(item.buyPriceInr) : <span aria-label="Not available">—</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

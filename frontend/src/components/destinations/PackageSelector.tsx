import type { TripPackage } from '../../types/landing';
import { PriceTag } from '../common/PriceTag';
import { formatInr, packagePriceLabels } from '../../utils/tripPackages';

interface PackageSelectorProps {
  packages: TripPackage[];
  selectedId: string | null;
  onSelect: (packageId: string) => void;
  /** Heading id, so the radio group is labelled by the visible heading. */
  labelledBy: string;
}

/** Radio cards for a trip's price tiers (e.g. pickup cities); arrow keys move the choice. */
export function PackageSelector({ packages, selectedId, onSelect, labelledBy }: PackageSelectorProps) {
  return (
    <div role="radiogroup" aria-labelledby={labelledBy} className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
      {packages.map((item) => {
        const isSelected = item.id === selectedId;
        const { price, originalPrice } = packagePriceLabels(item);
        return (
          <label
            key={item.id}
            data-testid={`package-${item.id}`}
            className={
              isSelected
                ? 'cursor-pointer p-gutter-md rounded-lg border-2 border-primary bg-primary-container/25 flex flex-col gap-1 transition-colors focus-within:ring-2 focus-within:ring-primary'
                : 'cursor-pointer p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low hover:border-secondary flex flex-col gap-1 transition-colors focus-within:ring-2 focus-within:ring-primary'
            }
          >
            <input
              type="radio"
              name="trip-package"
              value={item.id}
              checked={isSelected}
              onChange={() => onSelect(item.id)}
              className="sr-only"
            />
            <span className="flex items-start justify-between gap-gutter-sm">
              <span className="font-headline text-title-md text-on-surface">{item.name}</span>
              <PriceTag price={price} originalPrice={originalPrice} />
            </span>
            {item.pickupLocation && (
              <span className="font-body text-body-md text-on-surface-variant">
                Pickup: {item.pickupLocation}
              </span>
            )}
            {item.notes && (
              <span className="font-body text-body-sm text-on-surface-variant">{item.notes}</span>
            )}
            {item.advanceAmountInr ? (
              <span className="font-mono text-mono-sm text-secondary">
                Reserve with {formatInr(item.advanceAmountInr)} per seat
              </span>
            ) : null}
            <span className="sr-only">per seat</span>
          </label>
        );
      })}
    </div>
  );
}

import { EMPTY_PACKAGE_DRAFT, MAX_TRIP_PACKAGES, type PackageDraft } from '../../utils/packageDraft';

interface TripPackagesEditorProps {
  packages: PackageDraft[];
  onChange: (packages: PackageDraft[]) => void;
}

const INPUT_CLASS =
  'min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm';
const AMOUNT_CLASS =
  'min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm';

/** Rows for a trip's price tiers; when any exist, customers must pick one to book. */
export function TripPackagesEditor({ packages, onChange }: TripPackagesEditorProps) {
  const update = (index: number, field: keyof PackageDraft, value: string) =>
    onChange(packages.map((item, i) => (i === index ? { ...item, [field]: value } : item)));

  return (
    <div
      role="group"
      aria-labelledby="trip-packages-heading"
      className="flex flex-col gap-gutter-sm pt-2 border-t border-outline-variant"
    >
      <div className="flex items-center justify-between">
        <span id="trip-packages-heading" className="font-label text-label-md text-on-surface">
          Packages (optional)
        </span>
        <button
          type="button"
          disabled={packages.length >= MAX_TRIP_PACKAGES}
          onClick={() => onChange([...packages, { ...EMPTY_PACKAGE_DRAFT }])}
          className="font-mono text-mono-sm text-primary hover:underline disabled:opacity-40"
        >
          + Add Package
        </button>
      </div>
      <p className="font-body text-body-sm text-on-surface-variant">
        Price tiers such as pickup cities. When a trip has packages, the chosen package&apos;s
        per-seat price replaces the batch price and customers must pick one. Keep a package
        rather than deleting it if past bookings refer to it.
      </p>
      {packages.map((item, idx) => (
        <div
          key={item.id ?? `new-${idx}`}
          data-testid={`package-row-${idx}`}
          className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xs items-start p-gutter-sm rounded-md bg-surface-container-low"
        >
          <input
            type="text"
            aria-label={`Package ${idx + 1} name`}
            placeholder="Name (e.g. From Kochi)"
            value={item.name}
            onChange={(e) => update(idx, 'name', e.target.value)}
            className={`md:col-span-4 ${INPUT_CLASS}`}
          />
          <input
            type="text"
            aria-label={`Package ${idx + 1} pickup location`}
            placeholder="Pickup location"
            value={item.pickupLocation}
            onChange={(e) => update(idx, 'pickupLocation', e.target.value)}
            className={`md:col-span-4 ${INPUT_CLASS}`}
          />
          <input
            type="number"
            min={1}
            step={1}
            aria-label={`Package ${idx + 1} price per seat (₹)`}
            placeholder="Price ₹"
            value={item.priceInr}
            onChange={(e) => update(idx, 'priceInr', e.target.value)}
            className={`md:col-span-2 ${AMOUNT_CLASS}`}
          />
          <button
            type="button"
            onClick={() => onChange(packages.filter((_, i) => i !== idx))}
            className="md:col-span-2 min-h-[38px] font-mono text-mono-sm text-error"
          >
            Remove
          </button>
          <input
            type="number"
            min={1}
            step={1}
            aria-label={`Package ${idx + 1} reference price (₹)`}
            placeholder="Reference ₹ (optional)"
            value={item.originalPriceInr}
            onChange={(e) => update(idx, 'originalPriceInr', e.target.value)}
            className={`md:col-span-3 ${AMOUNT_CLASS}`}
          />
          <input
            type="number"
            min={1}
            step={1}
            aria-label={`Package ${idx + 1} advance per seat (₹)`}
            placeholder="Advance ₹ (optional)"
            value={item.advanceAmountInr}
            onChange={(e) => update(idx, 'advanceAmountInr', e.target.value)}
            className={`md:col-span-3 ${AMOUNT_CLASS}`}
          />
          <input
            type="text"
            aria-label={`Package ${idx + 1} notes`}
            placeholder="Notes (optional)"
            value={item.notes}
            onChange={(e) => update(idx, 'notes', e.target.value)}
            className={`md:col-span-6 ${INPUT_CLASS}`}
          />
        </div>
      ))}
    </div>
  );
}

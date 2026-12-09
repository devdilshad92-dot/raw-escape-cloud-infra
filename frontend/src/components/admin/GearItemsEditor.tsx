import { EMPTY_GEAR_DRAFT, MAX_GEAR_ITEMS, type GearDraft } from '../../utils/gearDraft';

interface GearItemsEditorProps {
  items: GearDraft[];
  onChange: (items: GearDraft[]) => void;
}

const INPUT_CLASS =
  'min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 text-body-sm';
const AMOUNT_CLASS =
  'min-h-[38px] rounded-md border border-outline-variant bg-surface px-2 font-mono text-mono-sm';

/** Rows for the trip's gear rate card, offered as optional checkout add-ons. */
export function GearItemsEditor({ items, onChange }: GearItemsEditorProps) {
  const update = (index: number, field: keyof GearDraft, value: string) =>
    onChange(items.map((item, i) => (i === index ? { ...item, [field]: value } : item)));

  return (
    <div
      role="group"
      aria-labelledby="trip-gear-heading"
      className="flex flex-col gap-gutter-sm pt-2 border-t border-outline-variant"
    >
      <div className="flex items-center justify-between">
        <span id="trip-gear-heading" className="font-label text-label-md text-on-surface">
          Gear to Rent or Buy (optional)
        </span>
        <button
          type="button"
          disabled={items.length >= MAX_GEAR_ITEMS}
          onClick={() => onChange([...items, { ...EMPTY_GEAR_DRAFT }])}
          className="font-mono text-mono-sm text-primary hover:underline disabled:opacity-40"
        >
          + Add Gear Item
        </button>
      </div>
      <p className="font-body text-body-sm text-on-surface-variant">
        Per-item prices for the whole trip. Leave rent or buy blank if it is not offered.
        Add-ons are charged in full with the first payment and are not discounted.
      </p>
      {items.map((item, idx) => (
        <div
          key={item.id ?? `new-${idx}`}
          className="grid grid-cols-1 md:grid-cols-12 gap-gutter-xs items-start p-gutter-sm rounded-md bg-surface-container-low"
        >
          <input
            type="text"
            aria-label={`Gear item ${idx + 1} name`}
            placeholder="Item (e.g. Trekking poles)"
            value={item.name}
            onChange={(e) => update(idx, 'name', e.target.value)}
            className={`md:col-span-4 ${INPUT_CLASS}`}
          />
          <input
            type="number"
            min={1}
            step={1}
            aria-label={`Gear item ${idx + 1} rent price (₹)`}
            placeholder="Rent ₹"
            value={item.rentPriceInr}
            onChange={(e) => update(idx, 'rentPriceInr', e.target.value)}
            className={`md:col-span-2 ${AMOUNT_CLASS}`}
          />
          <input
            type="number"
            min={1}
            step={1}
            aria-label={`Gear item ${idx + 1} buy price (₹)`}
            placeholder="Buy ₹"
            value={item.buyPriceInr}
            onChange={(e) => update(idx, 'buyPriceInr', e.target.value)}
            className={`md:col-span-2 ${AMOUNT_CLASS}`}
          />
          <input
            type="text"
            aria-label={`Gear item ${idx + 1} notes`}
            placeholder="Notes (optional)"
            value={item.notes}
            onChange={(e) => update(idx, 'notes', e.target.value)}
            className={`md:col-span-3 ${INPUT_CLASS}`}
          />
          <button
            type="button"
            onClick={() => onChange(items.filter((_, i) => i !== idx))}
            className="md:col-span-1 min-h-[38px] font-mono text-mono-sm text-error"
          >
            Remove
          </button>
        </div>
      ))}
    </div>
  );
}

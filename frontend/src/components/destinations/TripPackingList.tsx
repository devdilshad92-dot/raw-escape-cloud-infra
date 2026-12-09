import type { PackingCategory } from '../../types/landing';
import { normalizePackingList } from '../../utils/packingList';

interface TripPackingListProps {
  /** CMS packing list; the older flat format (plain strings) is shown under "Essentials". */
  groups: PackingCategory[] | null | undefined;
}

/** "What to Pack" on the trek page, one card per category. */
export function TripPackingList({ groups }: TripPackingListProps) {
  const categories = normalizePackingList(groups);
  if (categories.length === 0) return null;

  return (
    <section aria-labelledby="packing-heading" className="flex flex-col gap-gutter-md">
      <h2 id="packing-heading" className="font-headline text-headline-md text-on-surface">
        What to Pack
      </h2>
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-gutter-md">
        {categories.map((group) => {
          const headingId = `packing-${group.category.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
          return (
            <div
              key={group.category}
              role="group"
              aria-labelledby={headingId}
              data-testid="trip-packing-group"
              className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs"
            >
              <h3 id={headingId} className="font-label text-label-lg text-on-surface">
                {group.category}
                <span className="ml-gutter-xs font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  ({group.items.length})
                </span>
              </h3>
              <ul className="list-disc pl-5 font-body text-body-md text-on-surface-variant">
                {group.items.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          );
        })}
      </div>
    </section>
  );
}

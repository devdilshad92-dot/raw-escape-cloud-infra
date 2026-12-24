import {
  BedDouble,
  Bus,
  Calendar,
  ChevronDown,
  Clock,
  Footprints,
  Gauge,
  Leaf,
  MapPin,
  Mountain,
  Tag,
  Users,
  UtensilsCrossed,
  type LucideIcon,
} from 'lucide-react';
import { useId, useState } from 'react';
import type { TrekFact, TrekFactKey } from '../../utils/trekFacts';
import { PriceTag } from '../common/PriceTag';

const VISIBLE_FACTS = 8;

const ICONS: Record<TrekFactKey, LucideIcon> = {
  duration: Clock,
  difficulty: Gauge,
  altitude: Mountain,
  distance: Footprints,
  price: Tag,
  meals: UtensilsCrossed,
  stay: BedDouble,
  group: Users,
  pickup: Bus,
  region: MapPin,
  diet: Leaf,
  seasons: Calendar,
};

interface TrekQuickFactsProps {
  facts: TrekFact[];
  /** Reference price shown struck through beside the starting price. */
  originalPrice?: string | null;
}

/** The essentials at a glance: eight tiles, with the rest behind one button. */
export function TrekQuickFacts({ facts, originalPrice }: TrekQuickFactsProps) {
  const listId = useId();
  const [showAll, setShowAll] = useState(false);
  const shown = showAll ? facts : facts.slice(0, VISIBLE_FACTS);

  return (
    <div className="flex flex-col gap-gutter-sm">
      <dl
        id={listId}
        aria-label="Quick trek specs"
        className="grid grid-cols-2 gap-gutter-sm lg:grid-cols-4"
      >
        {shown.map(({ key, label, value }) => {
          const Icon = ICONS[key];
          return (
            <div
              key={key}
              className="relative flex min-w-0 flex-col rounded-2xl border border-stone-200/70 bg-surface-container-lowest p-3 pl-14 shadow-card sm:pl-16"
            >
              {/* The icon lives in the term: a list group may hold only its term and value. */}
              <dt className="font-label text-label-sm text-on-surface-variant">
                <span className="absolute left-3 top-3 inline-flex h-9 w-9 items-center justify-center rounded-full bg-primary-container/60 text-primary sm:h-10 sm:w-10">
                  <Icon className="h-[18px] w-[18px] sm:h-5 sm:w-5" aria-hidden="true" />
                </span>
                {label}
              </dt>
              <dd
                data-testid={key === 'altitude' ? 'trip-max-altitude' : undefined}
                className="break-words font-title text-title-sm text-on-surface tabular-nums sm:text-title-md"
              >
                {key === 'price' ? (
                  <PriceTag
                    price={value}
                    originalPrice={originalPrice}
                    className="flex flex-wrap items-baseline gap-x-gutter-xs"
                  />
                ) : (
                  value
                )}
              </dd>
            </div>
          );
        })}
      </dl>
      {facts.length > VISIBLE_FACTS && (
        <button
          type="button"
          aria-expanded={showAll}
          aria-controls={listId}
          onClick={() => setShowAll((value) => !value)}
          className="inline-flex min-h-[44px] items-center gap-gutter-xs self-start font-label text-label-lg text-primary hover:underline"
        >
          {showAll ? 'Show fewer details' : 'View all trek details'}
          <ChevronDown
            aria-hidden="true"
            className={`h-4 w-4 transition-transform motion-reduce:transition-none ${showAll ? 'rotate-180' : ''}`}
          />
        </button>
      )}
    </div>
  );
}

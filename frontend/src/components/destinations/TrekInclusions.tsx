import { CancelCircleIcon, CheckCircleIcon } from '../common/Icons';

interface TrekInclusionsProps {
  inclusions: string[];
  exclusions: string[];
}

/** What the fare covers and what it does not; hidden when neither list has entries. */
export function TrekInclusions({ inclusions, exclusions }: TrekInclusionsProps) {
  if (inclusions.length === 0 && exclusions.length === 0) return null;
  const lists = [
    {
      heading: "What's Included",
      items: inclusions,
      empty: 'No inclusions listed.',
      icon: <CheckCircleIcon className="w-5 h-5 text-success shrink-0 mt-0.5" />,
    },
    {
      heading: "What's Excluded",
      items: exclusions,
      empty: 'No exclusions listed.',
      icon: <CancelCircleIcon className="w-5 h-5 text-error shrink-0 mt-0.5" />,
    },
  ];
  return (
    <section
      id="inclusions"
      aria-label="Inclusions and exclusions"
      className="scroll-mt-40 grid grid-cols-1 md:grid-cols-2 gap-gutter-md md:gap-gutter-lg"
    >
      {lists.map((list) => (
        <div
          key={list.heading}
          className="p-3.5 sm:p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md"
        >
          <h2 className="font-headline text-title-lg text-on-surface">{list.heading}</h2>
          {list.items.length === 0 ? (
            <p className="font-body text-body-sm text-on-surface-variant">{list.empty}</p>
          ) : (
            <ul className="flex flex-col gap-gutter-sm">
              {list.items.map((item) => (
                <li key={item} className="flex items-start gap-gutter-sm">
                  {list.icon}
                  <span className="min-w-0 break-words font-body text-body-md text-on-surface">{item}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}
    </section>
  );
}

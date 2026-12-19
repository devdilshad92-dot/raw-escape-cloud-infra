import type { PickupPoint } from '../../types/landing';
import type { travelNotesToShow } from '../../utils/travelInfo';
import { LocationPinIcon } from '../common/Icons';

interface TrekPickupPointsProps {
  pickupPoints: PickupPoint[];
  reportingTimeLabel?: string | null;
  travelNotes: ReturnType<typeof travelNotesToShow>;
}

/** Boarding points, reporting time and how to reach the start. */
export function TrekPickupPoints({ pickupPoints, reportingTimeLabel, travelNotes }: TrekPickupPointsProps) {
  const hasPickups = pickupPoints.length > 0 || Boolean(reportingTimeLabel);
  if (!hasPickups && travelNotes.length === 0) return null;
  return (
    <div id="pickup" className="scroll-mt-40 flex flex-col gap-gutter-xl md:gap-gutter-2xl">
      {hasPickups && (
        <section aria-labelledby="pickups-heading" className="flex flex-col gap-gutter-md">
          <h2 id="pickups-heading" className="font-headline text-headline-md text-on-surface">
            Boarding &amp; Pickup Points
          </h2>
          {reportingTimeLabel && (
            <p
              data-testid="reporting-time"
              className="px-gutter-md py-gutter-sm rounded-md border border-champagne bg-surface-container-lowest font-body text-body-md text-on-surface"
            >
              <span className="font-label text-label-lg">Reporting time: </span>
              {reportingTimeLabel}
            </p>
          )}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            {pickupPoints.map((point) => (
              <div
                key={`${point.name}-${point.time}`}
                className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex items-start gap-gutter-sm"
              >
                <LocationPinIcon className="w-5 h-5 text-primary shrink-0 mt-0.5" />
                <div className="flex min-w-0 flex-col gap-gutter-xs">
                  <div className="flex flex-wrap items-center gap-gutter-xs">
                    <h3 className="font-headline text-title-sm text-on-surface">{point.name}</h3>
                    <span className="px-2 py-0.5 rounded bg-surface-container font-mono text-mono-sm text-primary">
                      {point.time}
                    </span>
                  </div>
                  {point.location && (
                    <p className="font-body text-body-sm text-on-surface-variant">{point.location}</p>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {travelNotes.length > 0 && (
        <section aria-labelledby="how-to-reach-heading" className="flex flex-col gap-gutter-md">
          <h2 id="how-to-reach-heading" className="font-headline text-headline-md text-on-surface">
            How to Reach
          </h2>
          <dl className="grid grid-cols-1 md:grid-cols-2 gap-gutter-md">
            {travelNotes.map((item) => (
              <div
                key={item.key}
                data-testid={`how-to-reach-${item.key}`}
                className="p-gutter-md rounded-lg border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-xs"
              >
                <dt className="font-headline text-title-sm text-on-surface">{item.label}</dt>
                <dd className="font-body text-body-md text-on-surface-variant whitespace-pre-line">
                  {item.note}
                </dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </div>
  );
}

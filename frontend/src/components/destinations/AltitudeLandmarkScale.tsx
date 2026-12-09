import type { AltitudeScaleConfig } from '../../types/landing';
import { formatAltitude } from '../../utils/altitude';

interface AltitudeLandmarkScaleProps {
  tripTitle: string;
  maxAltitudeM: number;
  config: AltitudeScaleConfig;
}

/**
 * Interactive visual comparison scale placing this trek's summit height alongside CMS landmarks.
 */
export function AltitudeLandmarkScale({
  tripTitle,
  maxAltitudeM,
  config,
}: AltitudeLandmarkScaleProps) {
  if (!config.enabled || config.landmarks.length < 2 || maxAltitudeM <= 0) {
    return null;
  }

  const maxScaleM = Math.max(
    maxAltitudeM,
    ...config.landmarks.map((landmark) => landmark.altitudeM),
    1,
  );
  const trekPercent = Math.min(100, Math.max(2, Math.round((maxAltitudeM / maxScaleM) * 100)));

  return (
    <section
      aria-labelledby="altitude-scale-heading"
      data-testid="altitude-landmark-scale"
      className="p-gutter-lg rounded-xl border border-outline-variant bg-surface-container-low flex flex-col gap-gutter-md"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-gutter-sm">
        <div className="flex flex-col gap-1">
          <h2 id="altitude-scale-heading" className="font-headline text-headline-sm text-on-surface">
            {config.heading}
          </h2>
          {config.subtitle && (
            <p className="font-body text-body-sm text-on-surface-variant">{config.subtitle}</p>
          )}
        </div>
        <span className="px-gutter-md py-1 rounded-full bg-primary text-on-primary font-mono text-mono-sm tabular-nums">
          {formatAltitude(maxAltitudeM)}
        </span>
      </div>

      <div className="flex flex-col gap-gutter-sm">
        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-gutter-sm">
            <span className="font-label text-label-md text-primary font-semibold">
              {tripTitle} (This trek)
            </span>
            <span className="font-mono text-mono-sm text-primary tabular-nums font-semibold">
              {formatAltitude(maxAltitudeM)}
            </span>
          </div>
          <div className="w-full h-3 rounded-full bg-surface-container overflow-hidden">
            <div
              style={{ transform: `scaleX(${trekPercent / 100})` }}
              className="h-full w-full origin-left bg-primary rounded-full"
            />
          </div>
        </div>

        {config.landmarks.map((landmark) => {
          const pct = Math.min(100, Math.max(1, Math.round((landmark.altitudeM / maxScaleM) * 100)));
          return (
            <div key={landmark.name} className="flex flex-col gap-1">
              <div className="flex items-center justify-between gap-gutter-sm">
                <span className="font-body text-body-sm text-on-surface-variant">
                  {landmark.name}
                </span>
                <span className="font-mono text-mono-sm text-on-surface-variant tabular-nums">
                  {formatAltitude(landmark.altitudeM)}
                </span>
              </div>
              <div className="w-full h-2 rounded-full bg-surface-container overflow-hidden">
                <div
                  style={{ transform: `scaleX(${pct / 100})` }}
                  className="h-full w-full origin-left bg-secondary/70 rounded-full"
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}


import { Calendar, Footprints, Mountain } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useJourneyReducedMotion } from '../../styles/journeyMotion';
import type { ItineraryDay } from '../../types/landing';
import { formatFeet, formatKm } from '../../utils/elevationProfile';

interface JourneySummaryStatsProps {
  itinerary: ItineraryDay[];
}

function useAnimatedNumber(target: number, disabled: boolean, durationMs = 550): number {
  const [value, setValue] = useState(disabled ? target : 0);

  useEffect(() => {
    if (disabled || target === 0) {
      setValue(target);
      return undefined;
    }
    let rafId = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const elapsed = now - start;
      const t = Math.min(1, elapsed / durationMs);
      // Ease-out cubic for a calm, restrained finish.
      const eased = 1 - (1 - t) ** 3;
      setValue(target * eased);
      if (t < 1) {
        rafId = window.requestAnimationFrame(tick);
      } else {
        setValue(target);
      }
    };
    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [disabled, durationMs, target]);

  return value;
}

/**
 * Compact verified journey summary statistics shown at the top of the itinerary.
 * Displays peak altitude / summit marker only when supported by verified structured data.
 */
export function JourneySummaryStats({ itinerary }: JourneySummaryStatsProps) {
  const prefersReducedMotion = useJourneyReducedMotion();

  const stats = useMemo(() => {
    if (itinerary.length === 0) return null;
    const distances = itinerary
      .map((d) => d.distanceKm)
      .filter((km): km is number => typeof km === 'number' && Number.isFinite(km));
    const totalDistanceKm =
      distances.length > 0
        ? Math.round(distances.reduce((sum, km) => sum + km, 0) * 10) / 10
        : null;

    const altitudeDays = itinerary.filter(
      (d): d is ItineraryDay & { altitudeFt: number } =>
        typeof d.altitudeFt === 'number' && Number.isFinite(d.altitudeFt),
    );
    const peakDay =
      altitudeDays.length > 0
        ? altitudeDays.reduce((best, curr) => (curr.altitudeFt > best.altitudeFt ? curr : best))
        : null;

    return {
      totalDays: itinerary.length,
      totalDistanceKm,
      peakAltitudeFt: peakDay?.altitudeFt ?? null,
      peakLandmark: peakDay?.highestPoint?.name?.trim() || null,
      peakDayNumber: peakDay?.day ?? null,
    };
  }, [itinerary]);

  const animDays = useAnimatedNumber(stats?.totalDays ?? 0, prefersReducedMotion);
  const animDist = useAnimatedNumber(stats?.totalDistanceKm ?? 0, prefersReducedMotion);
  const animPeak = useAnimatedNumber(stats?.peakAltitudeFt ?? 0, prefersReducedMotion);

  if (!stats) return null;

  return (
    <div
      data-testid="journey-summary-stats"
      className="flex flex-wrap items-center gap-gutter-sm rounded-xl border border-outline-variant bg-surface-container-low/70 px-gutter-md py-gutter-sm"
    >
      <div className="flex items-center gap-1.5 pr-gutter-sm">
        <Calendar className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
        <span className="font-mono text-mono-sm tabular-nums text-on-surface">
          {Math.round(animDays)} {stats.totalDays === 1 ? 'Day' : 'Days'}
        </span>
      </div>

      {stats.totalDistanceKm !== null && (
        <div className="flex items-center gap-1.5 border-l border-outline-variant pl-gutter-sm pr-gutter-sm">
          <Footprints className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
          <span className="font-mono text-mono-sm tabular-nums text-on-surface">
            {formatKm(Math.round(animDist * 10) / 10)}
          </span>
        </div>
      )}

      {stats.peakAltitudeFt !== null && (
        <div className="flex items-center gap-1.5 border-l border-outline-variant pl-gutter-sm">
          <Mountain className="h-4 w-4 text-primary shrink-0" aria-hidden="true" />
          <span className="font-mono text-mono-sm tabular-nums text-on-surface">
            {formatFeet(Math.round(animPeak))}
          </span>
          {(stats.peakLandmark || stats.peakDayNumber !== null) && (
            <span className="rounded-full border border-champagne/40 bg-surface-container-lowest px-2 py-0.5 font-label text-[11px] text-champagne-ink">
              {stats.peakLandmark
                ? `High point · ${stats.peakLandmark}`
                : `Peak · Day ${stats.peakDayNumber}`}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

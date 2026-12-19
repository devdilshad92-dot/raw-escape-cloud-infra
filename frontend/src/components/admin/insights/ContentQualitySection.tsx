import { useAdminResource } from '../../../hooks/useAdminResource';
import { fetchDataQuality } from '../../../services/insightsApi';
import type { TripQuality } from '../../../types/insights';
import { Badge, Empty, INSIGHT_BTN, InsightSection } from './InsightParts';

const LEVELS: Array<{ level: TripQuality['gaps'][number]['level']; title: string }> = [
  { level: 'REQUIRED', title: 'Must be fixed' },
  { level: 'RECOMMENDED', title: 'Worth adding' },
  { level: 'OPTIONAL', title: 'Optional' },
];

export function ContentQualitySection({
  getToken,
  onOpenTrips,
}: {
  getToken: () => Promise<string | null>;
  onOpenTrips?: () => void;
}) {
  const { data, error, isLoading, reload } = useAdminResource(getToken, fetchDataQuality);
  return (
    <InsightSection
      title="Trek page check"
      description="What each trek page still needs. Nothing is filled in for you."
      isLoading={isLoading}
      hasData={data !== null}
      error={error}
      onRefresh={() => void reload()}
    >
      {onOpenTrips && (
        <button type="button" onClick={onOpenTrips} className={`${INSIGHT_BTN} w-full sm:w-fit`}>
          Open Trips &amp; Itineraries
        </button>
      )}
      {data?.length === 0 && <Empty>No treks yet.</Empty>}
      <ul className="grid grid-cols-1 items-start gap-3 lg:grid-cols-2">
        {data?.map((trip) => {
          const required = trip.gaps.filter((g) => g.level === 'REQUIRED').length;
          return (
            <li key={trip.tripId} className="rounded-2xl border border-admin-gray-200 bg-white p-4">
              <div className="flex flex-wrap items-center gap-2">
                <h3 className="min-w-0 flex-1 basis-40 break-words font-semibold text-admin-gray-900">
                  {trip.title}
                </h3>
                <Badge tone={trip.isPublished ? 'good' : 'plain'}>
                  {trip.isPublished ? 'Published' : 'Not published'}
                </Badge>
                <span className="font-mono text-sm tabular-nums text-admin-gray-700">
                  {trip.percent}%
                </span>
              </div>
              {trip.gaps.length === 0 ? (
                <p className="mt-2 text-sm text-admin-green-700">This page is complete.</p>
              ) : (
                <details className="mt-2" open={trip.isPublished && required > 0}>
                  <summary className="cursor-pointer py-2 text-sm font-semibold text-admin-gray-800">
                    {trip.gaps.length} {trip.gaps.length === 1 ? 'thing' : 'things'} to look at
                  </summary>
                  {LEVELS.map(({ level, title }) => {
                    const gaps = trip.gaps.filter((g) => g.level === level);
                    if (gaps.length === 0) return null;
                    return (
                      <div key={level} className="mt-2">
                        <p
                          className={`text-xs font-semibold ${level === 'REQUIRED' ? 'text-danger-ink' : 'text-admin-gray-500'}`}
                        >
                          {title}
                        </p>
                        <ul className="list-disc space-y-1 pl-5 text-sm text-admin-gray-700">
                          {gaps.map((g) => (
                            <li key={g.message}>{g.message}</li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </details>
              )}
            </li>
          );
        })}
      </ul>
    </InsightSection>
  );
}

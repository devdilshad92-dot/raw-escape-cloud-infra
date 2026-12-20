import type { BrochureIssue, BrochureIssueSeverity } from '../../../types/brochure';

interface BrochureChecksProps {
  issues: BrochureIssue[] | null;
  error?: string | null;
  isLoading?: boolean;
}

const GROUPS: {
  severity: BrochureIssueSeverity;
  heading: string;
  tag: string;
  containerClass: string;
  badgeClass: string;
}[] = [
  {
    severity: 'blocking',
    heading: 'Fix before sending',
    tag: 'Blocking',
    containerClass: 'border-red-200 bg-red-50 text-red-900',
    badgeClass: 'bg-red-700 text-white',
  },
  {
    severity: 'warning',
    heading: 'Check',
    tag: 'Warning',
    containerClass: 'border-amber-200 bg-amber-50 text-amber-950',
    badgeClass: 'bg-amber-700 text-white',
  },
  {
    severity: 'suggestion',
    heading: 'Ideas',
    tag: 'Suggestion',
    containerClass: 'border-admin-gray-200 bg-admin-gray-50 text-admin-gray-900',
    badgeClass: 'bg-admin-gray-700 text-white',
  },
];

export function BrochureChecks({ issues, error, isLoading }: BrochureChecksProps) {
  if (error) {
    return (
      <p
        role="status"
        className="rounded-md border border-admin-gray-200 bg-admin-gray-50 px-3 py-2 font-body text-body-sm text-admin-gray-700"
      >
        Preflight check unavailable. Preview and download still work.
      </p>
    );
  }

  if (issues === null) {
    return isLoading ? (
      <p className="font-body text-body-sm text-admin-gray-500">Checking brochure…</p>
    ) : null;
  }

  if (issues.length === 0) {
    return (
      <div
        role="status"
        className="rounded-md border border-admin-green-200 bg-admin-green-50 px-3 py-2 font-label text-label-sm text-admin-green-900"
      >
        Ready to send
      </div>
    );
  }

  return (
    <div aria-label="Brochure checks" className="flex flex-col gap-2">
      {GROUPS.map((group) => {
        const items = issues.filter((issue) => issue.severity === group.severity);
        if (items.length === 0) return null;
        return (
          <section
            key={group.severity}
            aria-label={group.heading}
            className={`rounded-md border px-3 py-2 ${group.containerClass}`}
          >
            <h3 className="font-label text-label-sm mb-1.5 flex items-center gap-2">
              <span className={`rounded px-1.5 py-0.5 text-[11px] font-semibold uppercase tracking-wide ${group.badgeClass}`}>
                {group.tag}
              </span>
              <span>{group.heading}</span>
            </h3>
            <ul className="flex flex-col gap-1 font-body text-body-sm">
              {items.map((issue) => (
                <li key={`${issue.code}-${issue.message}`}>{issue.message}</li>
              ))}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

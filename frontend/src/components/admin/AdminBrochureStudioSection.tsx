import { FileText } from 'lucide-react';
import { useState } from 'react';
import type { AdminTrip } from '../../types/admin';
import type { BrochureTemplateKey } from '../../types/brochure';
import { BrochureStudioModal } from './BrochureStudioModal';

interface AdminBrochureStudioSectionProps {
  trips: AdminTrip[];
  getToken: () => Promise<string | null>;
  featuredTemplate?: BrochureTemplateKey | null;
  featuredBadgeLabel?: string | null;
}

/**
 * Trips › Brochure Studio pill (Stitch Trips & Batches): every destination with a one-tap
 * entry into the PDF brochure studio, without opening the full trip editor.
 */
export function AdminBrochureStudioSection({
  trips,
  getToken,
  featuredTemplate = null,
  featuredBadgeLabel = null,
}: AdminBrochureStudioSectionProps) {
  const [openTrip, setOpenTrip] = useState<AdminTrip | null>(null);

  return (
    <section aria-labelledby="brochure-studio-heading" className="studio-card flex flex-col gap-4">
      <div>
        <h2
          id="brochure-studio-heading"
          className="font-admin-display text-[22px] leading-7 font-bold tracking-tight text-admin-gray-900"
        >
          Brochure Studio
        </h2>
        <p className="mt-1 font-body text-body-md text-admin-gray-600">
          Design and download the PDF brochure for any destination.
        </p>
      </div>
      {trips.length === 0 ? (
        <p className="rounded-xl border border-dashed border-admin-gray-300 p-4 text-center text-sm text-admin-gray-500">
          No destinations yet. Add one under Trips &amp; Itineraries first.
        </p>
      ) : (
        <ul className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {trips.map((trip) => (
            <li
              key={trip.id}
              className="flex min-w-0 items-center gap-3 rounded-2xl border border-admin-gray-200 bg-white p-4"
            >
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-admin-green-50 text-admin-green-600">
                <FileText className="h-5 w-5" strokeWidth={1.8} aria-hidden />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-semibold text-admin-gray-900">{trip.title}</span>
                <span className="block truncate font-mono text-[12px] text-admin-gray-500">
                  {[trip.locationSummary, trip.durationLabel].filter(Boolean).join(' • ')}
                </span>
              </span>
              <button
                type="button"
                onClick={() => setOpenTrip(trip)}
                aria-label={`Open brochure studio for ${trip.title}`}
                className="min-h-[44px] shrink-0 rounded-xl border border-admin-gray-200 bg-white px-3.5 text-sm font-semibold text-admin-gray-900 hover:bg-admin-gray-100"
              >
                Open
              </button>
            </li>
          ))}
        </ul>
      )}
      {openTrip && (
        <BrochureStudioModal
          trip={openTrip}
          getToken={getToken}
          onClose={() => setOpenTrip(null)}
          featuredTemplate={featuredTemplate}
          featuredBadgeLabel={featuredBadgeLabel}
        />
      )}
    </section>
  );
}

import { useState } from 'react';
import type { AdminTrip } from '../../../types/admin';
import { TrekDialog } from './TrekDialog';
import { SECONDARY_BTN, TEXT_INPUT } from './styles';

interface CopyTrekDialogProps {
  trips: AdminTrip[];
  onChoose: (trip: AdminTrip) => void;
  onClose: () => void;
}

export function CopyTrekDialog({ trips, onChoose, onClose }: CopyTrekDialogProps) {
  const [search, setSearch] = useState('');
  const q = search.trim().toLowerCase();
  const shown = trips.filter((t) => !q || `${t.title} ${t.locationSummary}`.toLowerCase().includes(q));
  return (
    <TrekDialog
      title="Copy a trek"
      description="Next, choose which sections to copy. The original trek is not changed."
      onClose={onClose}
    >
      <input
        type="search"
        aria-label="Search treks"
        placeholder="Search treks"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
        className={TEXT_INPUT}
      />
      {shown.length === 0 ? (
        <p className="mt-3 text-sm text-admin-gray-600">No matching treks.</p>
      ) : (
        <ul className="mt-3 flex flex-col gap-2">
          {shown.map((trip) => (
            <li key={trip.id} className="flex items-center justify-between gap-3 rounded-xl border border-admin-gray-200 p-3">
              <span className="min-w-0 break-words text-sm">
                <span className="block font-semibold text-admin-gray-900">{trip.title}</span>
                <span className="text-admin-gray-600">
                  {trip.durationLabel} · {trip.isPublished ? 'Published' : 'Draft'}
                </span>
              </span>
              <button
                type="button"
                aria-label={`Copy ${trip.title}`}
                onClick={() => onChoose(trip)}
                className={`${SECONDARY_BTN} shrink-0`}
              >
                Choose
              </button>
            </li>
          ))}
        </ul>
      )}
    </TrekDialog>
  );
}

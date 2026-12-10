import { useState } from 'react';
import { fetchTravelerIdPhotoUrl } from '../../services/adminCmsApi';
import type { AdminBookingSummary } from '../../types/admin';

interface TravelerIdPhotoLinksProps {
  booking: AdminBookingSummary;
  getToken: () => Promise<string | null>;
}

/**
 * "View ID" buttons for travellers whose ID photo is stored. Each click fetches a fresh,
 * short-lived presigned URL (the server checks the admin role and audits the view).
 */
export function TravelerIdPhotoLinks({ booking, getToken }: TravelerIdPhotoLinksProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const withPhotos = (booking.travelers ?? []).filter((t) => t.idPhotoUploaded);
  if (withPhotos.length === 0) return null;

  const view = async (travelerId: string) => {
    // Open the tab synchronously so popup blockers allow it, then point it at the URL.
    const tab = window.open('', '_blank');
    if (tab) tab.opener = null;
    setBusyId(travelerId);
    setError(null);
    try {
      const token = await getToken();
      if (!token) throw new Error('Session expired. Sign in again.');
      const { viewUrl } = await fetchTravelerIdPhotoUrl(token, booking.id, travelerId);
      if (tab) tab.location.href = viewUrl;
      else window.location.assign(viewUrl);
    } catch (err) {
      tab?.close();
      setError(err instanceof Error ? err.message : 'Unable to open the ID photo.');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="mt-2 space-y-1" data-testid={`id-photos-${booking.publicReference}`}>
      <p className="text-xs font-semibold text-admin-gray-500">ID photos for forest permits</p>
      <div className="flex flex-wrap gap-2">
        {withPhotos.map((t) => (
          <button
            key={t.id}
            type="button"
            disabled={busyId !== null}
            onClick={() => void view(t.id)}
            className="min-h-[44px] rounded-xl border border-admin-green-700 px-3 text-xs font-semibold text-admin-green-800 disabled:opacity-60"
          >
            {busyId === t.id ? 'Opening…' : `View ID · ${t.fullName}`}
          </button>
        ))}
      </div>
      {error && (
        <p role="alert" className="text-xs text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

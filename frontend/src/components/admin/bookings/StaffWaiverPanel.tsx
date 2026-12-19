import { useCallback } from 'react';
import { SESSION_EXPIRED, useAdminResource } from '../../../hooks/useAdminResource';
import {
  collectSignature,
  downloadStaffWaiver,
  fetchStaffWaivers,
} from '../../../services/waiverApi';
import { WaiverTravelerList } from '../../waiver/WaiverTravelerList';
import { Alert } from '../insights/InsightParts';

interface StaffWaiverPanelProps {
  bookingId: string;
  trekStart: string;
  getToken: () => Promise<string | null>;
  onSigned?: () => Promise<void> | void;
}

/** Who has signed, and signing on this phone. Shows nothing while no waiver is in use. */
export function StaffWaiverPanel({
  bookingId,
  trekStart,
  getToken,
  onSigned,
}: StaffWaiverPanelProps) {
  const load = useCallback(
    (token: string, signal?: AbortSignal) => fetchStaffWaivers(token, bookingId, signal),
    [bookingId],
  );
  const { data, setData, error } = useAdminResource(getToken, load);
  const withToken = async () => {
    const token = await getToken();
    if (!token) throw new Error(SESSION_EXPIRED);
    return token;
  };

  if (error) return <Alert>{error}</Alert>;
  if (!data || (!data.waiver && !data.travelers.some((t) => t.signed))) return null;
  return (
    <section aria-label="Waivers" className="flex flex-col gap-3">
      <div>
        <h3 className="text-sm font-semibold text-admin-gray-900">Waivers</h3>
        <p className="text-sm text-admin-gray-600">
          {data.canSign
            ? 'Hand your phone to the traveller. They must sign for themselves.'
            : 'Signing is closed for this booking.'}
        </p>
      </div>
      <WaiverTravelerList
        data={data}
        trekStart={trekStart}
        sign={async (travelerId, input) => {
          setData(await collectSignature(await withToken(), bookingId, travelerId, input));
          await onSigned?.();
        }}
        download={async (travelerId) =>
          downloadStaffWaiver(await withToken(), bookingId, travelerId)
        }
      />
    </section>
  );
}

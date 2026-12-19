import { useEffect, useRef, useState } from 'react';
import type { BookingWaivers, WaiverSignInput, WaiverTraveler } from '../../types/waiver';
import { saveBlob } from '../../utils/download';
import { WaiverSignForm } from './WaiverSignForm';

interface WaiverTravelerListProps {
  data: BookingWaivers;
  trekStart: string;
  sign: (travelerId: string, input: WaiverSignInput) => Promise<void>;
  download: (travelerId: string) => Promise<Blob>;
}

function stateText(traveler: WaiverTraveler): string {
  if (traveler.signed) return 'Signed';
  if (traveler.needsNewSignature) return 'Name or age changed. Sign again.';
  return traveler.isMinor ? 'Not signed. A parent or guardian signs.' : 'Not signed';
}

/** Everyone on the booking, who has signed, and the form for the ones who have not. */
export function WaiverTravelerList({ data, trekStart, sign, download }: WaiverTravelerListProps) {
  const [openFor, setOpenFor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const downloading = useRef(false);
  const done = useRef<HTMLParagraphElement>(null);
  // The form has just closed, so bring the result back into view.
  useEffect(() => {
    if (message) done.current?.focus();
  }, [message]);
  const { waiver } = data;

  const save = async (traveler: WaiverTraveler) => {
    if (downloading.current) return;
    downloading.current = true;
    setError(null);
    try {
      saveBlob(await download(traveler.travelerId), 'signed-waiver.pdf');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to open the signed copy.');
    } finally {
      downloading.current = false;
    }
  };

  return (
    <div className="flex flex-col gap-3">
      {message && (
        <p
          ref={done}
          role="status"
          tabIndex={-1}
          className="scroll-mt-28 font-body text-body-md text-success outline-none"
        >
          {message}
        </p>
      )}
      {error && (
        <p role="alert" className="font-body text-body-md text-error">
          {error}
        </p>
      )}
      <ul className="flex flex-col gap-3">
        {data.travelers.map((traveler) => (
          <li
            key={traveler.travelerId}
            // Travellers read and sign this, so it stays light in the dark admin theme.
            className="admin-light-preserve flex flex-col gap-3 rounded-xl border border-outline-variant bg-white p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0 flex-1 basis-40">
                <p className="break-words font-label text-label-lg text-on-surface">
                  {traveler.fullName}
                </p>
                <p
                  className={`font-body text-body-md ${traveler.signed ? 'text-success' : 'text-on-surface-variant'}`}
                >
                  {stateText(traveler)}
                </p>
              </div>
              {traveler.signed ? (
                <button
                  type="button"
                  aria-label={`Signed copy for ${traveler.fullName}`}
                  onClick={() => void save(traveler)}
                  className="min-h-[44px] rounded-lg border border-outline-variant px-4 font-label text-label-lg text-on-surface"
                >
                  Signed copy
                </button>
              ) : (
                data.canSign &&
                openFor !== traveler.travelerId && (
                  <button
                    type="button"
                    aria-label={`Sign for ${traveler.fullName}`}
                    onClick={() => {
                      setMessage(null);
                      setOpenFor(traveler.travelerId);
                    }}
                    className="min-h-[44px] rounded-lg bg-primary px-4 font-label text-label-lg text-on-primary"
                  >
                    Read and sign
                  </button>
                )
              )}
            </div>
            {waiver && data.canSign && !traveler.signed && openFor === traveler.travelerId && (
              <WaiverSignForm
                // A newer version must be read from the start.
                key={waiver.id}
                waiver={waiver}
                traveler={traveler}
                trekStart={trekStart}
                onClose={() => setOpenFor(null)}
                onSign={async (input) => {
                  await sign(traveler.travelerId, input);
                  setOpenFor(null);
                  setMessage(`Waiver signed for ${traveler.fullName}.`);
                }}
              />
            )}
          </li>
        ))}
      </ul>
      {data.unnamedSeats > 0 && (
        <p className="font-body text-body-md text-on-surface-variant">
          {data.unnamedSeats} {data.unnamedSeats === 1 ? 'seat has' : 'seats have'} no name yet. Add
          the traveller first, then they can sign.
        </p>
      )}
    </div>
  );
}

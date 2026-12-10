import { useId, useState, type ChangeEvent } from 'react';
import { uploadTravelerIdPhoto } from '../../services/bookingApi';
import { compressIdPhoto } from '../../utils/idPhoto';

interface TravelerIdPhotoUploadProps {
  bookingReference: string;
  travelerId: string;
  travelerLabel: string;
  shareToken: string;
  uploaded: boolean;
  onUploaded: () => void;
}

/**
 * Mobile-first ID photo picker for forest-permit treks. The photo is resized in the browser,
 * sent straight to private storage, and only an "uploaded" badge is ever shown back.
 */
export function TravelerIdPhotoUpload({
  bookingReference,
  travelerId,
  travelerLabel,
  shareToken,
  uploaded,
  onUploaded,
}: TravelerIdPhotoUploadProps) {
  const inputId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setBusy(true);
    setError(null);
    try {
      const photo = await compressIdPhoto(file);
      await uploadTravelerIdPhoto(bookingReference, travelerId, shareToken, photo);
      onUploaded();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ID photo upload failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-1" data-testid={`id-photo-${travelerId}`}>
      <div className="flex flex-wrap items-center gap-2">
        <label
          htmlFor={inputId}
          className={`inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border border-secondary px-4 text-sm font-semibold text-secondary focus-within:ring-2 focus-within:ring-secondary/30 ${
            busy ? 'pointer-events-none opacity-60' : ''
          }`}
        >
          {busy ? 'Uploading…' : uploaded ? 'Replace ID Photo' : 'Upload ID Photo'}
          <input
            id={inputId}
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={busy}
            onChange={(e) => void handleChange(e)}
            aria-label={`Upload ID photo for ${travelerLabel}`}
          />
        </label>
        {uploaded && (
          <span className="rounded-full bg-secondary-container px-3 py-1 text-xs font-semibold text-secondary">
            ID Photo Uploaded ✓
          </span>
        )}
      </div>
      {error && (
        <p role="alert" className="text-xs font-medium text-red-700">
          {error}
        </p>
      )}
    </div>
  );
}

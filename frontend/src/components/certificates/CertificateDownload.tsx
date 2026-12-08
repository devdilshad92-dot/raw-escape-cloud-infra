import { useId, useState } from 'react';
import { fetchBookingCertificate } from '../../services/certificateApi';
import { saveBlob } from '../../utils/download';

interface CertificateDownloadProps {
  publicReference: string;
  tripTitle: string;
  auth: { email?: string; token?: string | null };
}

/**
 * Completed treks: download a PDF certificate for every traveller on the booking.
 */
export function CertificateDownload({ publicReference, tripTitle, auth }: CertificateDownloadProps) {
  const headingId = useId();
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDownload = async () => {
    setIsDownloading(true);
    setError(null);
    try {
      const file = await fetchBookingCertificate(publicReference, auth);
      saveBlob(file.blob, file.filename);
    } catch (err) {
      setError(
        err instanceof Error && err.message
          ? err.message
          : 'We could not prepare your certificate right now. Please try again shortly.',
      );
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col gap-gutter-md p-gutter-lg rounded-lg border border-outline-variant bg-surface-container-low"
    >
      <div className="flex flex-col gap-gutter-xs">
        <h2 id={headingId} className="font-headline text-headline-sm text-on-surface">
          You completed {tripTitle}!
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Download a completion certificate for each traveller on this booking. Every certificate
          carries a QR code and code that anyone can verify online.
        </p>
      </div>
      <div className="flex flex-col gap-gutter-xs">
        <button
          type="button"
          onClick={() => void handleDownload()}
          disabled={isDownloading}
          className="self-start min-h-[48px] px-gutter-xl rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-primary/90 transition-colors disabled:opacity-60 disabled:cursor-wait"
        >
          {isDownloading ? 'Preparing certificate…' : 'Download Completion Certificate (PDF)'}
        </button>
        {error && (
          <p role="alert" className="font-body text-body-sm text-error">
            {error}
          </p>
        )}
      </div>
    </section>
  );
}

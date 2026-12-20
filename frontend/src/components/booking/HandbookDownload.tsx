import { BookOpen } from 'lucide-react';
import { useId, useState } from 'react';
import type { HandbookFile } from '../../services/handbookApi';
import { saveBlob } from '../../utils/download';

interface HandbookButtonProps {
  load: () => Promise<HandbookFile>;
  className: string;
}

const FAILED = 'We could not prepare the travel handbook right now. Please try again shortly.';

/** Downloads the travel handbook and reports progress and errors beside the button. */
export function HandbookButton({ load, className }: HandbookButtonProps) {
  const [isDownloading, setIsDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleDownload = async () => {
    setIsDownloading(true);
    setError(null);
    try {
      const file = await load();
      saveBlob(file.blob, file.filename);
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : FAILED);
    } finally {
      setIsDownloading(false);
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => void handleDownload()}
        disabled={isDownloading}
        className={`${className} disabled:cursor-wait disabled:opacity-60`}
      >
        <BookOpen className="h-4 w-4 shrink-0" aria-hidden="true" />
        {isDownloading ? 'Preparing handbook…' : 'Travel handbook (PDF)'}
      </button>
      {error && (
        <p role="alert" className="w-full font-body text-body-sm text-error">
          {error}
        </p>
      )}
    </>
  );
}

/** Confirmed bookings: the trip in one PDF that still opens without a signal. */
export function HandbookDownload({ load }: Pick<HandbookButtonProps, 'load'>) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={headingId}
      className="flex flex-col items-start gap-gutter-md rounded-lg border border-outline-variant bg-surface-container-low p-gutter-lg"
    >
      <div className="flex flex-col gap-gutter-xs">
        <h2 id={headingId} className="font-headline text-headline-sm text-on-surface">
          Your travel handbook
        </h2>
        <p className="font-body text-body-md text-on-surface-variant">
          Pickup, day plan, stays and packing list in one file. Save it to your phone before you
          travel, so it opens without a signal.
        </p>
      </div>
      <HandbookButton
        load={load}
        className="inline-flex min-h-[48px] items-center gap-2 rounded-md bg-primary px-gutter-xl font-label text-label-lg text-on-primary transition-colors hover:bg-primary/90"
      />
    </section>
  );
}

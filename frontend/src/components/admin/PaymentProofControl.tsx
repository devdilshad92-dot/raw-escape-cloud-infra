import { ExternalLink, Paperclip, RefreshCw } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import { requestPresignedUploadUrl, uploadFileToS3PresignedUrl } from '../../services/adminCmsApi';
import { attachPaymentProof, fetchPaymentProofUrl } from '../../services/deskApi';

const MAX_BYTES = 5 * 1024 * 1024;
const ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp', 'application/pdf']);

interface PaymentProofControlProps {
  bookingId: string;
  paymentId: string;
  hasProof: boolean;
  getToken: () => Promise<string | null>;
  onProofChanged?: (paymentId: string, hasProof: boolean) => void;
  label?: string;
}

/**
 * Private payment proof uploader for offline payments (JPEG, PNG, WebP or PDF, max 5 MB).
 * Failure never loses the recorded payment and offers an explicit Retry button.
 */
export function PaymentProofControl({
  bookingId,
  paymentId,
  hasProof,
  getToken,
  onProofChanged,
  label = 'Attach payment proof',
}: PaymentProofControlProps) {
  const inputId = useId();
  const pendingFileRef = useRef<File | null>(null);
  const [busy, setBusy] = useState<'upload' | 'view' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [stored, setStored] = useState(hasProof);

  const runUpload = async (file: File) => {
    setError(null);
    setStatus(null);
    // Retry must never resend an earlier file after a new one was refused.
    pendingFileRef.current = null;
    if (!ALLOWED_TYPES.has(file.type)) {
      setError('Choose a JPEG, PNG, WebP image or PDF file.');
      return;
    }
    if (file.size <= 0 || file.size > MAX_BYTES) {
      setError('Payment proof must be 5 MB or smaller.');
      return;
    }
    pendingFileRef.current = file;
    setBusy('upload');
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const presigned = await requestPresignedUploadUrl(token, {
        category: 'payment_proof',
        filename: file.name,
        contentType: file.type,
        fileSize: file.size,
      });
      await uploadFileToS3PresignedUrl(presigned.uploadUrl, file);
      await attachPaymentProof(token, bookingId, paymentId, presigned.objectKey);
      pendingFileRef.current = null;
      setStored(true);
      setStatus(hasProof || stored ? 'Proof replaced.' : 'Proof attached.');
      onProofChanged?.(paymentId, true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload payment proof.');
    } finally {
      setBusy(null);
    }
  };

  const handleView = async () => {
    if (busy) return;
    setError(null);
    setBusy('view');
    const win = window.open('', '_blank');
    if (win) win.opener = null;
    try {
      const token = await getToken();
      if (!token) throw new Error('Administrator session expired.');
      const res = await fetchPaymentProofUrl(token, bookingId, paymentId);
      if (win) {
        win.location.href = res.viewUrl;
      } else {
        setError('Allow pop-ups to view the payment proof.');
      }
    } catch (err) {
      win?.close();
      setError(err instanceof Error ? err.message : 'Unable to open payment proof.');
    } finally {
      setBusy(null);
    }
  };

  const isAttached = stored || hasProof;

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        {isAttached && (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => void handleView()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-admin-green-700 bg-white px-3 text-sm font-semibold text-admin-green-800 disabled:opacity-50"
          >
            <ExternalLink className="h-4 w-4" aria-hidden="true" />
            <span>{busy === 'view' ? 'Opening…' : 'View proof'}</span>
          </button>
        )}
        <input
          id={inputId}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          className="peer sr-only"
          disabled={busy !== null}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void runUpload(file);
          }}
        />
        <label
          htmlFor={inputId}
          className={`inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-xl border border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-900 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-admin-green-600 ${
            busy !== null ? 'pointer-events-none opacity-50' : 'hover:border-admin-green-700'
          }`}
        >
          <Paperclip className="h-4 w-4" aria-hidden="true" />
          <span>{busy === 'upload' ? 'Uploading…' : isAttached ? 'Replace proof' : label}</span>
        </label>
      </div>
      {status && (
        <p role="status" className="text-xs font-medium text-admin-green-700">
          {status}
        </p>
      )}
      {error && (
        <div role="alert" className="flex flex-wrap items-center gap-2 rounded-xl bg-rose-50 px-3 py-2 text-xs text-rose-800">
          <span className="flex-1">{error}</span>
          {pendingFileRef.current && (
            <button
              type="button"
              disabled={busy !== null}
              onClick={() => {
                if (pendingFileRef.current) void runUpload(pendingFileRef.current);
              }}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-rose-300 bg-white px-3 text-xs font-semibold text-rose-800"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

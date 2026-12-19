import { useCallback, useEffect, useState } from 'react';
import { useAdminAction } from '../../../hooks/useAdminAction';
import { fetchBillingImage, uploadBillingImage } from '../../../services/billingApi';

interface BillingImageFieldProps {
  kind: 'SIGNATURE' | 'STAMP';
  label: string;
  imageId: string | null;
  onChange: (id: string | null) => void;
  getToken: () => Promise<string | null>;
}

/** A private image: it is read through the API with the owner's sign-in, never from a link. */
export function BillingImageField({
  kind,
  label,
  imageId,
  onChange,
  getToken,
}: BillingImageFieldProps) {
  const { busy, error, run } = useAdminAction(getToken);
  const [shown, setShown] = useState<{ id: string; dataUri: string } | null>(null);

  const load = useCallback(
    (id: string) => run(async (token) => setShown(await fetchBillingImage(token, id))),
    [run],
  );
  useEffect(() => {
    if (imageId && shown?.id !== imageId) void load(imageId);
  }, [imageId, load, shown?.id]);

  return (
    <div className="flex flex-col gap-2">
      <p className="text-xs font-semibold text-admin-gray-800">{label}</p>
      {imageId && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-admin-gray-200 bg-white p-3">
          {shown?.id === imageId && (
            <img
              src={shown.dataUri}
              alt={label}
              className="admin-light-preserve h-16 w-auto max-w-[180px] rounded-lg bg-white object-contain p-1"
            />
          )}
          <button
            type="button"
            onClick={() => onChange(null)}
            className="min-h-[44px] rounded-xl border border-admin-gray-300 bg-white px-3 text-xs font-semibold text-admin-gray-800"
          >
            Remove {label.toLowerCase()}
          </button>
        </div>
      )}
      <label className="flex min-h-[44px] cursor-pointer items-center justify-center rounded-xl border border-dashed border-admin-gray-300 bg-white px-3 text-sm font-semibold text-admin-gray-800 focus-within:ring-2 focus-within:ring-admin-green-600">
        {busy ? 'Please wait…' : `${imageId ? 'Replace' : 'Upload'} ${label.toLowerCase()}`}
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          disabled={busy}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (!file) return;
            void run(async (token) => {
              const image = await uploadBillingImage(token, kind, file);
              setShown(image);
              onChange(image.id);
            });
          }}
        />
      </label>
      {error && (
        <p role="alert" className="text-sm text-danger-ink">
          {error}
        </p>
      )}
    </div>
  );
}

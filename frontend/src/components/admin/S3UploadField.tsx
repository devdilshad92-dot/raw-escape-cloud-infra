import { FolderOpen } from 'lucide-react';
import { useId, useState } from 'react';
import {
  requestPresignedUploadUrl,
  uploadFileToS3PresignedUrl,
} from '../../services/adminCmsApi';
import type { PresignedUploadResponse, UploadCategory } from '../../types/admin';
import type { MediaAsset } from '../../types/cmsDepth';
import { MediaPickerModal } from './MediaPickerModal';

const PUBLIC_IMAGE_CATEGORIES = new Set<UploadCategory>([
  'hero_banner',
  'site_logo',
  'trip_cover',
  'trip_gallery',
  'social_moment',
]);

interface S3UploadFieldProps {
  category: UploadCategory;
  label: string;
  accept?: string;
  getToken: () => Promise<string | null>;
  onUploaded: (result: PresignedUploadResponse) => void;
  /** Optional toggle to show/hide "Choose from library" for public image categories. */
  allowLibrary?: boolean;
}

/**
 * Direct browser-to-S3 presigned upload control via `POST /api/admin/upload-url`.
 */
export function S3UploadField({
  category,
  label,
  accept = 'image/*',
  getToken,
  onUploaded,
  allowLibrary = true,
}: S3UploadFieldProps) {
  const inputId = useId();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);
  const [isPickerOpen, setIsPickerOpen] = useState<boolean>(false);

  const canPickFromLibrary = allowLibrary && PUBLIC_IMAGE_CATEGORIES.has(category);

  const handleLibrarySelect = (asset: MediaAsset) => {
    setError(null);
    setStatusMessage(`Selected from library (${asset.objectKey})`);
    onUploaded({
      uploadUrl: asset.url,
      objectKey: asset.objectKey,
      publicUrl: asset.url,
      visibility: 'public',
      expiresInSeconds: 0,
    });
  };

  const handleFileChange = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) {
      return;
    }

    setError(null);
    setStatusMessage(null);
    setIsUploading(true);

    try {
      const token = await getToken();
      if (!token) {
        throw new Error('Administrator session missing. Please sign in again.');
      }

      const presigned = await requestPresignedUploadUrl(token, {
        category,
        filename: file.name,
        contentType: file.type || 'application/octet-stream',
        fileSize: file.size || 1,
      });

      await uploadFileToS3PresignedUrl(presigned.uploadUrl, file);

      setStatusMessage(
        presigned.visibility === 'public' && presigned.publicUrl
          ? `Uploaded (${presigned.objectKey})`
          : `Stored securely in private bucket (${presigned.objectKey})`,
      );
      onUploaded(presigned);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload file to S3.');
    } finally {
      setIsUploading(false);
      event.target.value = '';
    }
  };

  return (
    <div className="flex flex-col gap-gutter-xs">
      <label
        htmlFor={inputId}
        className="cursor-pointer rounded-lg border-2 border-dashed border-admin-gray-200 bg-white p-gutter-md flex flex-col items-center justify-center gap-1 text-center hover:border-admin-green-700 transition-colors"
      >
        <span className="font-label text-label-lg text-admin-gray-900">{label}</span>
        <span className="font-body text-body-sm text-admin-gray-500">
          {isUploading ? 'Uploading directly to AWS S3...' : 'Select file to request presigned S3 URL'}
        </span>
        <input
          id={inputId}
          type="file"
          accept={accept}
          disabled={isUploading}
          onChange={handleFileChange}
          className="sr-only"
        />
      </label>

      {statusMessage && (
        <p role="status" className="font-mono text-mono-sm text-success break-all">
          {statusMessage}
        </p>
      )}
      {error && (
        <p role="alert" className="font-body text-body-sm text-error">
          {error}
        </p>
      )}
      {canPickFromLibrary && (
        <>
          <button
            type="button"
            disabled={isUploading}
            onClick={() => setIsPickerOpen(true)}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50 sm:w-fit"
          >
            <FolderOpen className="h-4 w-4" aria-hidden="true" />
            Choose from library
          </button>
          <MediaPickerModal
            isOpen={isPickerOpen}
            getToken={getToken}
            onSelect={handleLibrarySelect}
            onClose={() => setIsPickerOpen(false)}
          />
        </>
      )}
    </div>
  );
}


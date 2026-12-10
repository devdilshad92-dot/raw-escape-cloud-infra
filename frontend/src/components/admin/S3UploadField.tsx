import { useId, useState } from 'react';
import {
  requestPresignedUploadUrl,
  uploadFileToS3PresignedUrl,
} from '../../services/adminCmsApi';
import type { PresignedUploadResponse, UploadCategory } from '../../types/admin';

interface S3UploadFieldProps {
  category: UploadCategory;
  label: string;
  accept?: string;
  getToken: () => Promise<string | null>;
  onUploaded: (result: PresignedUploadResponse) => void;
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
}: S3UploadFieldProps) {
  const inputId = useId();
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isUploading, setIsUploading] = useState<boolean>(false);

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
    </div>
  );
}


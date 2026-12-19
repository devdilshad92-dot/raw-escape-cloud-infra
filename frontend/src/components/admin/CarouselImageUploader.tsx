import { FolderOpen, ImagePlus } from 'lucide-react';
import { useId, useState, type ChangeEvent, type DragEvent } from 'react';
import { uploadCarouselImage } from '../../services/adminCmsApi';
import type { CarouselImageUpload } from '../../types/admin';
import type { MediaAsset } from '../../types/cmsDepth';
import { CAROUSEL_IMAGE_TYPES, carouselFileError } from '../../utils/carouselImage';
import { MediaPickerModal } from './MediaPickerModal';

interface CarouselImageUploaderProps {
  label: string;
  getToken: () => Promise<string | null>;
  /** Called once per processed photo, in the order the files were picked. */
  onUploaded: (image: CarouselImageUpload, file: File) => void;
  multiple?: boolean;
}

/**
 * Photo picker for carousels: the camera/gallery sheet on phones, drag-and-drop on desktop.
 * Files go to `POST /api/admin/uploads/carousel-image`, which returns an optimised WebP URL.
 */
export function CarouselImageUploader({
  label,
  getToken,
  onUploaded,
  multiple = false,
}: CarouselImageUploaderProps) {
  const inputId = useId();
  const [isDragging, setIsDragging] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const [errors, setErrors] = useState<string[]>([]);
  const [isPickerOpen, setIsPickerOpen] = useState(false);

  const handleLibrarySelect = (asset: MediaAsset) => {
    setErrors([]);
    setProgress('Selected from library.');
    const syntheticFile = new File([], asset.objectKey.split('/').pop() || 'library-image', {
      type: asset.contentType || 'image/webp',
    });
    onUploaded(
      {
        url: asset.url,
        width: asset.width ?? 0,
        height: asset.height ?? 0,
        sizeBytes: asset.size,
      },
      syntheticFile,
    );
  };

  const uploadFiles = async (files: File[]) => {
    if (!files.length) return;
    const problems: string[] = [];
    const valid = files.filter((file) => {
      const problem = carouselFileError(file);
      if (problem) problems.push(problem);
      return !problem;
    });
    setErrors(problems);
    if (!valid.length) return;

    const token = await getToken();
    if (!token) {
      setErrors([...problems, 'Administrator session missing. Please sign in again.']);
      return;
    }
    let done = 0;
    for (const file of valid) {
      setProgress(`Uploading ${done + 1} of ${valid.length}…`);
      try {
        onUploaded(await uploadCarouselImage(token, file), file);
        done += 1;
      } catch (err) {
        problems.push(`${file.name}: ${err instanceof Error ? err.message : 'upload failed.'}`);
        setErrors([...problems]);
      }
    }
    setProgress(done ? `${done} ${done === 1 ? 'photo' : 'photos'} uploaded and optimised.` : null);
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    void uploadFiles(multiple ? files : files.slice(0, 1));
  };

  const handleDrop = (event: DragEvent<HTMLLabelElement>) => {
    event.preventDefault();
    setIsDragging(false);
    const files = Array.from(event.dataTransfer.files);
    void uploadFiles(multiple ? files : files.slice(0, 1));
  };

  const isUploading = Boolean(progress?.startsWith('Uploading'));

  return (
    <div className="flex flex-col gap-gutter-xs">
      <label
        htmlFor={inputId}
        data-testid="carousel-dropzone"
        onDragOver={(event) => {
          event.preventDefault();
          setIsDragging(true);
        }}
        onDragLeave={() => setIsDragging(false)}
        onDrop={handleDrop}
        className={`cursor-pointer rounded-2xl border-2 border-dashed p-gutter-md flex flex-col items-center justify-center gap-1 text-center transition-colors active:scale-[0.99] ${
          isDragging ? 'border-admin-green-700 bg-admin-green-100/40' : 'border-admin-gray-200 bg-white hover:border-admin-green-700'
        }`}
      >
        <ImagePlus className="h-6 w-6 text-admin-green-700" aria-hidden="true" />
        <span className="font-label text-label-lg text-admin-gray-900">{label}</span>
        <span className="font-body text-body-sm text-admin-gray-500">
          {isUploading
            ? progress
            : 'Tap to take or choose a photo, or drop files here. JPEG, PNG, WebP or AVIF up to 10 MB.'}
        </span>
        <input
          id={inputId}
          type="file"
          accept={CAROUSEL_IMAGE_TYPES.join(',')}
          multiple={multiple}
          disabled={isUploading}
          onChange={handleChange}
          className="sr-only"
        />
      </label>
      {progress && !isUploading && (
        <p role="status" className="font-body text-body-sm text-success">
          {progress}
        </p>
      )}
      {errors.map((message) => (
        <p key={message} role="alert" className="font-body text-body-sm text-error">
          {message}
        </p>
      ))}
      <button
        type="button"
        disabled={isUploading}
        onClick={() => setIsPickerOpen(true)}
        className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-admin-gray-200 bg-white px-3 text-sm font-medium text-admin-gray-800 hover:bg-admin-gray-50 disabled:opacity-50 sm:w-fit"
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
    </div>
  );
}

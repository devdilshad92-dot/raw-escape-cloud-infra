import { ImagePlus } from 'lucide-react';
import { useId, useState, type ChangeEvent, type DragEvent } from 'react';
import { uploadCarouselImage } from '../../services/adminCmsApi';
import type { CarouselImageUpload } from '../../types/admin';

/** Mirrors the API limits so obviously bad files never leave the device. */
export const CAROUSEL_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
export const CAROUSEL_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

interface CarouselImageUploaderProps {
  label: string;
  getToken: () => Promise<string | null>;
  /** Called once per processed photo, in the order the files were picked. */
  onUploaded: (image: CarouselImageUpload, file: File) => void;
  multiple?: boolean;
}

export function carouselFileError(file: File): string | null {
  if (!CAROUSEL_IMAGE_TYPES.includes(file.type)) {
    return `${file.name}: use a JPEG, PNG, WebP or AVIF photo.`;
  }
  if (file.size > CAROUSEL_IMAGE_MAX_BYTES) return `${file.name}: photos must be 10 MB or smaller.`;
  return null;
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
          isDragging ? 'border-primary bg-primary-container/40' : 'border-outline-variant bg-surface hover:border-secondary'
        }`}
      >
        <ImagePlus className="h-6 w-6 text-secondary" aria-hidden="true" />
        <span className="font-label text-label-lg text-on-surface">{label}</span>
        <span className="font-body text-body-sm text-on-surface-variant">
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
    </div>
  );
}

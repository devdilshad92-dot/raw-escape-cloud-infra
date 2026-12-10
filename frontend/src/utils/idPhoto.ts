export const ID_PHOTO_MAX_BYTES = 5 * 1024 * 1024;
const ID_PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_WIDTH = 1400;

/** Size after capping the width (keeping the aspect ratio). */
export function scaledSize(width: number, height: number, maxWidth = MAX_WIDTH): { width: number; height: number } {
  if (width <= maxWidth) return { width, height };
  return { width: maxWidth, height: Math.round((height * maxWidth) / width) };
}

/**
 * Shrink a phone camera photo to at most 1400px wide as JPEG so it uploads quickly on weak
 * networks. Falls back to the original file when the browser cannot decode it but it is
 * already an allowed type within the size limit.
 */
export async function compressIdPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file);
    const { width, height } = scaledSize(bitmap.width, bitmap.height);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/jpeg', 0.82));
    if (blob && blob.size <= ID_PHOTO_MAX_BYTES) return blob;
  } catch {
    // Decoding failed (e.g. HEIC on some browsers); try the original below.
  }
  if (ID_PHOTO_TYPES.includes(file.type) && file.size <= ID_PHOTO_MAX_BYTES) return file;
  throw new Error('Use a JPEG, PNG or WebP photo under 5 MB.');
}

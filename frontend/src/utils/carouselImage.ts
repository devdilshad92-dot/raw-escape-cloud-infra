/** Mirrors the API limits so obviously bad files never leave the device. */
export const CAROUSEL_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp', 'image/avif'];
export const CAROUSEL_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

/** Why a picked file cannot be a carousel photo, or null when it can. */
export function carouselFileError(file: File): string | null {
  if (!CAROUSEL_IMAGE_TYPES.includes(file.type)) {
    return `${file.name}: use a JPEG, PNG, WebP or AVIF photo.`;
  }
  if (file.size > CAROUSEL_IMAGE_MAX_BYTES) return `${file.name}: photos must be 10 MB or smaller.`;
  return null;
}

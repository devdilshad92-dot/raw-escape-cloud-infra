/** Save a Blob through a temporary object URL. */
export function saveBlob(blob: Blob, filename: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

/** Read `filename="..."` from a Content-Disposition header, keeping only safe characters. */
export function filenameFromContentDisposition(header: string | null, fallback: string): string {
  const match = header?.match(/filename="([^"]+)"/i);
  const name = match?.[1]?.replace(/[^A-Za-z0-9._-]/g, '');
  return name && name.length > 0 ? name : fallback;
}

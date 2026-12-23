/** The name a downloaded image is saved under. */
export const IMAGE_FILENAME = 'protvista.png';

/** Save a Blob as a file, through the browser's own download. */
export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  // Revoke on the next tick: some browsers still resolve the blob URL
  // while handling the click.
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

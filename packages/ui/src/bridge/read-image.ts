/**
 * Turning a dropped or pasted `File` into base64.
 *
 * Lives in `bridge` with the other browser-only code: `FileReader` exists in
 * the webview and nowhere else, which is also why the admission rules it feeds
 * are in `state/attachments.ts` where a test can reach them without a DOM.
 */

import { type CandidateAttachment } from '../state/attachments.js';

/** Pasted images arrive as a `File` with no name; this is what the chip reads. */
const PASTED_IMAGE_NAME = 'pasted image';

export async function readImage(file: File, id: string): Promise<CandidateAttachment> {
  const data = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => {
      reject(new Error(`Could not read ${file.name === '' ? 'the pasted image' : file.name}`));
    };
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      // `readAsDataURL` gives `data:image/png;base64,<payload>`; the CLI wants
      // the payload alone, and splitting on the first comma is what the format
      // guarantees.
      resolve(result.slice(result.indexOf(',') + 1));
    };
    reader.readAsDataURL(file);
  });

  return {
    id,
    name: file.name === '' ? PASTED_IMAGE_NAME : file.name,
    // `File.type` is empty for some clipboard payloads. Reporting it as-is lets
    // the admission rules reject it by name rather than guessing a type and
    // sending something the model will not accept.
    mediaType: file.type,
    data,
  };
}

/** Every image among a drop or paste, in the order the browser reported them. */
export function imageFilesFrom(transfer: DataTransfer | null): readonly File[] {
  if (transfer === null) {
    return [];
  }
  return [...transfer.files].filter((file) => file.type.startsWith('image/'));
}

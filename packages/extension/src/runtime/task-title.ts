/** Derives a short, single-line task title from a free-form prompt. */

const MAX_TITLE_LENGTH = 60;

export function deriveTaskTitle(prompt: string): string {
  const firstLine = prompt
    .split('\n')
    .map((line) => line.trim())
    .find((line) => line !== '');

  if (firstLine === undefined) {
    return 'Untitled task';
  }
  if (firstLine.length <= MAX_TITLE_LENGTH) {
    return firstLine;
  }

  // Prefer a word boundary so titles do not end mid-word.
  const clipped = firstLine.slice(0, MAX_TITLE_LENGTH);
  const lastSpace = clipped.lastIndexOf(' ');
  const base = lastSpace > MAX_TITLE_LENGTH / 2 ? clipped.slice(0, lastSpace) : clipped;
  return `${base.trimEnd()}…`;
}

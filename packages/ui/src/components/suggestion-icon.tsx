import type { SuggestionKind } from '@claude-studio/shared';
import type { JSX } from 'react';

/**
 * The glyph beside an `@` suggestion.
 *
 * Shape *and* colour, not colour alone: hue is the fastest signal but it is
 * also the one some readers do not get, so a class and a function differ by
 * outline before they differ by colour.
 *
 * Drawn rather than borrowed from codicons. A webview can only load that font
 * through its own CSP, and a missing glyph degrades to a tofu box — worse than
 * the shapes below, which are three primitives and a fill.
 */

/**
 * Kinds share a look where they share a meaning: a method is a function that
 * belongs to something, and an interface is a class you cannot instantiate.
 * Distinguishing all twelve would be noise at 14 pixels.
 */
const GLYPHS: Readonly<Record<SuggestionKind, 'file' | 'folder' | 'box' | 'circle' | 'diamond'>> = {
  file: 'file',
  folder: 'folder',
  class: 'box',
  interface: 'box',
  type: 'box',
  enum: 'box',
  module: 'folder',
  function: 'circle',
  method: 'circle',
  property: 'diamond',
  variable: 'diamond',
  constant: 'diamond',
};

export function SuggestionIcon({ kind }: { readonly kind: SuggestionKind }): JSX.Element {
  const glyph = GLYPHS[kind];

  return (
    <svg
      viewBox="0 0 14 14"
      className={`sicon sicon--${kind}`}
      aria-hidden="true"
      focusable="false"
    >
      {glyph === 'file' ? (
        <path
          d="M3.5 1.5h4.5l2.5 2.5v8.5h-7z M8 1.5v3h2.5"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      ) : glyph === 'folder' ? (
        <path
          d="M1.8 3.6h3.6l1.2 1.4h5.6v6.4H1.8z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      ) : glyph === 'box' ? (
        <rect
          x="2.4"
          y="2.4"
          width="9.2"
          height="9.2"
          rx="1.6"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
        />
      ) : glyph === 'circle' ? (
        <circle cx="7" cy="7" r="4.4" fill="none" stroke="currentColor" strokeWidth="1.2" />
      ) : (
        <path
          d="M7 2.2 11.8 7 7 11.8 2.2 7z"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.2"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

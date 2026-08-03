/**
 * Ordering for the `@` menu.
 *
 * The old menu sorted alphabetically, which meant the first twelve results for
 * almost any query had nothing to do with what the user was doing. Relevance
 * here is mostly about attention: the file in front of you, then the ones you
 * have open, then everything else.
 *
 * Pure, and given the editor's state rather than reading it, so the ranking
 * rules are testable without an extension host.
 */

import { type ContextSuggestion } from '@claude-studio/shared';

export interface RankingContext {
  /** Workspace-relative path of the editor in front of the user, if any. */
  readonly activePath?: string;
  /** Workspace-relative paths of every open editor. */
  readonly openPaths: readonly string[];
  /** Lowercased query the user has typed after `@`. */
  readonly query: string;
}

/**
 * Lower sorts first.
 *
 * Bands rather than a weighted sum: the reason a result is near the top should
 * be one statable fact, not an arithmetic coincidence of four small ones.
 */
function band(suggestion: ContextSuggestion, context: RankingContext): number {
  const path = pathOf(suggestion);
  if (context.activePath !== undefined && path === context.activePath) {
    return 0;
  }
  if (context.openPaths.includes(path)) {
    return 1;
  }
  return 2;
}

/** The file a suggestion lives in — a symbol's `path#name` reduces to `path`. */
function pathOf(suggestion: ContextSuggestion): string {
  const hash = suggestion.value.indexOf('#');
  return hash === -1 ? suggestion.value : suggestion.value.slice(0, hash);
}

/**
 * How well the label itself matches, within a band.
 *
 * An exact name beats a prefix beats a substring. Matching the basename counts
 * as matching: nobody types the directory when they mean `store.ts`.
 */
function closeness(suggestion: ContextSuggestion, query: string): number {
  if (query === '') {
    return 0;
  }
  const label = suggestion.label.toLowerCase();
  const base = basename(pathOf(suggestion)).toLowerCase();

  if (label === query || base === query) {
    return 0;
  }
  if (label.startsWith(query) || base.startsWith(query)) {
    return 1;
  }
  if (label.includes(query) || base.includes(query)) {
    return 2;
  }
  return 3;
}

function basename(path: string): string {
  return path.split('/').at(-1) ?? path;
}

/**
 * Symbols above files when both match equally well.
 *
 * Typing `@getUser` almost always means the function rather than a file whose
 * path happens to contain it, and a file with the same name is one line below
 * either way.
 */
function kindOrder(suggestion: ContextSuggestion): number {
  return suggestion.kind === 'file' || suggestion.kind === 'folder' ? 1 : 0;
}

export function rankSuggestions(
  suggestions: readonly ContextSuggestion[],
  context: RankingContext,
  limit = 12,
): readonly ContextSuggestion[] {
  const query = context.query.toLowerCase();

  return [...suggestions]
    .map((suggestion, index) => ({ suggestion, index }))
    .sort((left, right) => {
      const byBand = band(left.suggestion, context) - band(right.suggestion, context);
      if (byBand !== 0) {
        return byBand;
      }
      const byCloseness = closeness(left.suggestion, query) - closeness(right.suggestion, query);
      if (byCloseness !== 0) {
        return byCloseness;
      }
      const byKind = kindOrder(left.suggestion) - kindOrder(right.suggestion);
      if (byKind !== 0) {
        return byKind;
      }
      // Shorter paths are usually the more central file of the same name.
      const byLength = left.suggestion.value.length - right.suggestion.value.length;
      // Ties keep the order they arrived in, so the result is deterministic.
      return byLength === 0 ? left.index - right.index : byLength;
    })
    .slice(0, limit)
    .map((scored) => scored.suggestion);
}

/** Drops a suggestion already offered under the same value. */
export function dedupeSuggestions(
  suggestions: readonly ContextSuggestion[],
): readonly ContextSuggestion[] {
  const seen = new Set<string>();
  const kept: ContextSuggestion[] = [];
  for (const suggestion of suggestions) {
    if (seen.has(suggestion.value)) {
      continue;
    }
    seen.add(suggestion.value);
    kept.push(suggestion);
  }
  return kept;
}

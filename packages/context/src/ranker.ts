/**
 * Context ranking.
 *
 * Weights are a data table rather than an `if` chain so they are testable and,
 * later, configurable per workspace. Ranking is pure: same input, same order,
 * every time — a prompt that silently reorders is impossible to debug.
 */

import { type ContextItem, type ContextKind } from './types.js';

export interface RankedItem {
  readonly item: ContextItem;
  readonly score: number;
}

/**
 * What the user is looking at beats what they have open. Diagnostics beat
 * background files because a visible error is almost always the reason for
 * the question.
 */
export const DEFAULT_KIND_WEIGHTS: Readonly<Record<ContextKind, number>> = {
  // Double the next-highest weight, which buys a stateable guarantee: a
  // reference keeps priority over a full-confidence selection unless its own
  // confidence falls below half. The user's explicit choice should not be
  // displaced by a guess just because the file was hard to read.
  reference: 2.0,
  selection: 1.0,
  memory: 0.9,
  'active-file': 0.8,
  diagnostics: 0.7,
  'git-diff': 0.6,
  'open-editor': 0.4,
};

export function rankContextItems(
  items: readonly ContextItem[],
  weights: Readonly<Record<ContextKind, number>> = DEFAULT_KIND_WEIGHTS,
): RankedItem[] {
  return items
    .map((item) => ({ item, score: item.baseScore * weights[item.kind] }))
    .sort((a, b) => b.score - a.score || a.item.id.localeCompare(b.item.id));
}

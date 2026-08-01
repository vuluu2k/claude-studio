/**
 * Budget enforcement.
 *
 * Greedy by score, skipping items that do not fit rather than stopping — a
 * single huge file must not starve out five small, highly-relevant ones.
 */

import { type RankedItem } from './ranker.js';

/**
 * Default context allowance in tokens. Conservative on purpose: the CLI adds
 * its own system prompt, CLAUDE.md and tool definitions on top of whatever we
 * send, and the token estimate is a heuristic.
 */
export const DEFAULT_CONTEXT_BUDGET = 8000;

export interface BudgetResult {
  readonly included: readonly RankedItem[];
  readonly dropped: readonly RankedItem[];
  readonly tokensUsed: number;
}

export function applyBudget(ranked: readonly RankedItem[], maxTokens: number): BudgetResult {
  const included: RankedItem[] = [];
  const dropped: RankedItem[] = [];
  let tokensUsed = 0;

  for (const entry of ranked) {
    if (tokensUsed + entry.item.tokenEstimate <= maxTokens) {
      included.push(entry);
      tokensUsed += entry.item.tokenEstimate;
    } else {
      dropped.push(entry);
    }
  }

  return { included, dropped, tokensUsed };
}

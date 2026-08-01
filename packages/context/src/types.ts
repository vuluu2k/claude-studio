/**
 * Context vocabulary.
 *
 * "Context càng nhỏ càng tốt" — every item carries a token estimate so the
 * budget stage can make an informed choice instead of sending everything.
 */

export const CONTEXT_KINDS = [
  // What the user explicitly attached. Ranked above everything the machine
  // merely noticed — an @-mention is a statement of intent, not a guess.
  'reference',
  'selection',
  'active-file',
  'diagnostics',
  'open-editor',
  'git-diff',
  'memory',
] as const;

export type ContextKind = (typeof CONTEXT_KINDS)[number];

export interface ContextItem {
  readonly id: string;
  readonly kind: ContextKind;
  /** Short human label, shown in the Workspace view. */
  readonly label: string;
  readonly content: string;
  readonly path?: string;
  /** The source's own confidence, 0..1. Ranking multiplies this by a kind weight. */
  readonly baseScore: number;
  readonly tokenEstimate: number;
}

/**
 * Characters per token. A heuristic, not a tokeniser: it is within ~15% for
 * source code, costs nothing, and adds no dependency. The budget carries
 * headroom (see DEFAULT_CONTEXT_BUDGET) to absorb the error.
 */
const CHARS_PER_TOKEN = 4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function createContextItem(input: Omit<ContextItem, 'tokenEstimate'>): ContextItem {
  return { ...input, tokenEstimate: estimateTokens(input.content) };
}

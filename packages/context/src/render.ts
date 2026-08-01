/**
 * Renders ranked context as a system-prompt appendix.
 *
 * Kept out of the user prompt so the two can be cached and budgeted
 * separately, and so context can never be mistaken for the user's request.
 */

import { type RankedItem } from './ranker.js';
import { type ContextKind } from './types.js';

const KIND_HEADINGS: Readonly<Record<ContextKind, string>> = {
  reference: 'Attached by the user',
  selection: 'Selection',
  'active-file': 'Active file',
  diagnostics: 'Diagnostics',
  'git-diff': 'Uncommitted changes',
  'open-editor': 'Other open editors',
  memory: 'Workspace conventions',
};

/** Kinds whose content is code and must be fenced. */
const FENCED_KINDS: ReadonlySet<ContextKind> = new Set<ContextKind>([
  'reference',
  'selection',
  'active-file',
  'git-diff',
  'open-editor',
]);

export function renderContext(included: readonly RankedItem[]): string {
  if (included.length === 0) {
    return '';
  }

  const sections: string[] = ['## Workspace context'];
  let currentKind: ContextKind | undefined;

  for (const { item } of included) {
    if (item.kind !== currentKind) {
      currentKind = item.kind;
      sections.push(`### ${KIND_HEADINGS[item.kind]}`);
    }
    sections.push(`**${item.label}**`);
    sections.push(FENCED_KINDS.has(item.kind) ? `\`\`\`\n${item.content}\n\`\`\`` : item.content);
  }

  return sections.join('\n\n');
}

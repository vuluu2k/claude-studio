/**
 * Human labels for the values the host sends.
 *
 * The pickers were showing the CLI's own identifiers — `bypassPermissions`,
 * `dontAsk`, and an empty string for the default model. Those are how the tool
 * is built, not what the user is choosing, and a mode whose consequence is
 * "Claude edits your files without asking" should say so where it is picked
 * rather than in documentation nobody opens.
 *
 * Values arrive as plain strings over the protocol, so this stays in `ui` and
 * needs nothing from `core`. Unknown values pass through unchanged: a CLI
 * release that adds a mode should show the new mode, not hide it.
 */

import { type ModelOption } from '@claude-studio/shared';

export interface Choice {
  readonly value: string;
  readonly label: string;
  readonly detail?: string;
  /** Writes or runs commands without asking. Marked so the menu can say so. */
  readonly risky?: boolean;
}

const PERMISSION_LABELS: Readonly<Record<string, Omit<Choice, 'value'>>> = {
  manual: { label: 'Ask first', detail: 'Every edit waits for you' },
  plan: { label: 'Plan only', detail: 'Reads and proposes, never writes' },
  acceptEdits: { label: 'Auto-accept edits', detail: 'Applies file edits on its own', risky: true },
  auto: { label: 'Auto', detail: 'Claude decides when to ask', risky: true },
  dontAsk: { label: "Don't ask", detail: 'Runs tools without prompting', risky: true },
  bypassPermissions: {
    label: 'Bypass all checks',
    detail: 'No permission checks at all',
    risky: true,
  },
};

function choose(table: Readonly<Record<string, Omit<Choice, 'value'>>>, value: string): Choice {
  const known = table[value];
  return known === undefined ? { value, label: value } : { value, ...known };
}

export function permissionChoice(value: string): Choice {
  return choose(PERMISSION_LABELS, value);
}

export function permissionChoices(values: readonly string[]): readonly Choice[] {
  return values.map(permissionChoice);
}

/**
 * Models keep their names rather than being looked up here.
 *
 * Which models exist depends on the backend the host is running, and the
 * webview cannot see that. A table here would have had to guess, and would
 * label an unknown id — a gateway's own model name — with nothing.
 */
export function modelChoices(options: readonly ModelOption[]): readonly Choice[] {
  return options.map((option) => ({
    value: option.id,
    label: option.label,
    detail: option.detail,
  }));
}

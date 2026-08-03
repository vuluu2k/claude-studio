/**
 * What `/help` prints.
 *
 * Assembled from the commands the host actually reported rather than a written
 * list, so it can never advertise something this machine does not have. Grouped
 * by source, because "who defined this" is the first thing you need when two
 * commands share a name.
 */

import {
  COMMAND_SOURCE_LABELS,
  NATIVE_COMMAND_DESCRIPTIONS,
  NATIVE_COMMANDS,
  type CommandSource,
} from '@claude-studio/shared';

import type { ComposerCommand } from './store.js';

/** Cap per group, so one plugin with ninety commands cannot bury the rest. */
const PER_GROUP = 12;

export function helpText(commands: readonly ComposerCommand[]): string {
  const lines: string[] = ['**Commands**', ''];

  lines.push('_Studio_');
  for (const name of NATIVE_COMMANDS) {
    lines.push(`- \`/${name}\` — ${NATIVE_COMMAND_DESCRIPTIONS[name]}`);
  }

  const bySource = new Map<CommandSource, ComposerCommand[]>();
  for (const command of commands) {
    const existing = bySource.get(command.source);
    if (existing === undefined) {
      bySource.set(command.source, [command]);
    } else {
      existing.push(command);
    }
  }

  for (const [source, group] of bySource) {
    lines.push('', `_${COMMAND_SOURCE_LABELS[source]}_`);
    for (const command of group.slice(0, PER_GROUP)) {
      lines.push(`- \`/${command.name}\` — ${command.description}`);
    }
    if (group.length > PER_GROUP) {
      // Said out loud rather than silently truncated: a list that stops without
      // saying so reads as the complete set.
      lines.push(`- …and ${String(group.length - PER_GROUP)} more — type \`/\` to search them`);
    }
  }

  lines.push(
    '',
    'Anything else beginning with `/` goes to Claude Code unchanged. Commands the CLI only offers in its terminal UI — `/export`, `/agents`, `/todos` — answer that they are unavailable here.',
  );

  return lines.join('\n');
}

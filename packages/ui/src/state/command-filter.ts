/**
 * Ranks slash commands against what has been typed.
 *
 * A plain `startsWith` was fine when the menu held three Studio verbs. Once the
 * user's own commands and every installed plugin's are in the list, most names
 * are namespaced — `oh-my-claudecode:verify` — and typing `verify` matched
 * nothing at all. The name a person remembers is the part after the colon.
 *
 * Ranking, best first:
 *   1. the whole name starts with the query
 *   2. a segment starts with it (`omc:verify` for `verify`)
 *   3. it appears anywhere in the name
 *   4. it appears in the description
 *
 * Ties keep the order they arrived in, which is the host's precedence order, so
 * Studio's verbs stay above a plugin's.
 */

import type { ComposerCommand } from './store.js';

const NO_MATCH = 99;

function rank(command: ComposerCommand, query: string): number {
  const name = command.name.toLowerCase();
  if (name.startsWith(query)) {
    return 0;
  }
  if (name.split(':').some((segment) => segment.startsWith(query))) {
    return 1;
  }
  if (name.includes(query)) {
    return 2;
  }
  return command.description.toLowerCase().includes(query) ? 3 : NO_MATCH;
}

export function filterCommands(
  commands: readonly ComposerCommand[],
  query: string,
  limit = 40,
): readonly ComposerCommand[] {
  const needle = query.toLowerCase();
  if (needle === '') {
    return commands.slice(0, limit);
  }
  return commands
    .map((command, index) => ({ command, index, rank: rank(command, needle) }))
    .filter((scored) => scored.rank !== NO_MATCH)
    .sort((left, right) => left.rank - right.rank || left.index - right.index)
    .slice(0, limit)
    .map((scored) => scored.command);
}

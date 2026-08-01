/**
 * The slash commands the composer offers.
 *
 * Three sources, and they are genuinely different things:
 *
 * - Studio's own verbs, which this extension implements.
 * - Built-in CLI commands, but only the ones that survive `claude -p`. The TUI
 *   has commands the print path refuses outright ("/help isn't available in
 *   this environment"), and offering those would put dead entries in the menu.
 *   The list is measured, not remembered — see `scripts/probes`.
 * - Markdown commands on disk: the user's, the workspace's, and each installed
 *   plugin's. These are the ones that differ per machine, which is why they are
 *   discovered rather than listed.
 *
 * Discovery is split from the filesystem so the naming and precedence rules —
 * the parts that are easy to get subtly wrong — are testable without a disk.
 */

import { CHAT_COMMANDS, COMMAND_SOURCES, type CommandSource } from '@claude-studio/shared';

export type { CommandSource };

export interface DiscoveredCommand {
  readonly name: string;
  readonly description: string;
  readonly source: CommandSource;
}

/**
 * Built-in commands confirmed to run under `claude -p --output-format json`.
 *
 * Measured against CLI 2.1.220. Anything not on this list is still typeable —
 * the prompt is forwarded verbatim — it simply is not advertised.
 */
export interface BuiltinCommand {
  readonly name: string;
  readonly description: string;
}

/**
 * Precedence when two sources define the same name: earlier wins.
 *
 * Taken from the protocol rather than restated, so the order the webview groups
 * by and the order the merge resolves by cannot disagree.
 */
const SOURCE_ORDER: readonly CommandSource[] = COMMAND_SOURCES;

/**
 * Pulls `description:` out of YAML frontmatter.
 *
 * Deliberately not a YAML parser. Command frontmatter is a handful of scalar
 * keys, and a dependency that can evaluate tags is a poor trade for reading one
 * string out of a file the user did not necessarily write.
 */
export function parseCommandDescription(text: string): string | undefined {
  if (!text.startsWith('---')) {
    return undefined;
  }
  const end = text.indexOf('\n---', 3);
  if (end === -1) {
    return undefined;
  }
  for (const line of text.slice(3, end).split('\n')) {
    const match = /^description:\s*(.+?)\s*$/.exec(line);
    if (match?.[1] !== undefined) {
      return match[1].replace(/^["']|["']$/g, '');
    }
  }
  return undefined;
}

/**
 * The name a markdown file is invoked by.
 *
 * A file in a subdirectory is namespaced with a colon (`git/commit.md` is
 * `/git:commit`), and a plugin's commands are namespaced by the plugin. Both
 * rules come from the CLI, so a path is not simply its basename.
 */
export function commandNameFor(relativePath: string, namespace?: string): string {
  const withoutExtension = relativePath.replace(/\.md$/, '');
  const segments = withoutExtension.split('/').filter((segment) => segment !== '');
  const base = segments.join(':');
  return namespace === undefined || namespace === '' ? base : `${namespace}:${base}`;
}

/**
 * One entry per name, highest-precedence source kept.
 *
 * A workspace command that shadows a plugin's is the workspace's, matching how
 * the CLI resolves it; showing both would offer the user a choice they do not
 * actually have.
 */
export function mergeCommands(
  commands: readonly DiscoveredCommand[],
): readonly DiscoveredCommand[] {
  const byName = new Map<string, DiscoveredCommand>();
  for (const command of commands) {
    const existing = byName.get(command.name);
    if (
      existing === undefined ||
      SOURCE_ORDER.indexOf(command.source) < SOURCE_ORDER.indexOf(existing.source)
    ) {
      byName.set(command.name, command);
    }
  }
  return [...byName.values()].sort((left, right) => {
    const bySource = SOURCE_ORDER.indexOf(left.source) - SOURCE_ORDER.indexOf(right.source);
    return bySource === 0 ? left.name.localeCompare(right.name) : bySource;
  });
}

export function studioCommands(): readonly DiscoveredCommand[] {
  return CHAT_COMMANDS.map((command) => ({
    name: command.name,
    description: command.description,
    source: 'studio' as const,
  }));
}

export function builtinCommands(builtins: readonly BuiltinCommand[]): readonly DiscoveredCommand[] {
  return builtins.map((command) => ({ ...command, source: 'cli' as const }));
}

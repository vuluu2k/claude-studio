/**
 * Finds markdown slash commands on disk.
 *
 * The filesystem is injected rather than imported so the walk — which recurses,
 * namespaces by directory, and must not fall over on a directory that is not
 * there — is testable without fixtures. On a real machine every one of these
 * roots is routinely absent, so a missing directory is an ordinary outcome and
 * never an error.
 */

import {
  commandNameFor,
  parseCommandDescription,
  type DiscoveredCommand,
  type CommandSource,
} from './command-catalogue.js';

export interface CommandFileSystem {
  /** Names in a directory, with a flag for each. Rejects if it does not exist. */
  readonly readDirectory: (
    path: string,
  ) => Promise<readonly { readonly name: string; readonly isDirectory: boolean }[]>;
  readonly readFile: (path: string) => Promise<string>;
}

export interface CommandRoot {
  readonly path: string;
  readonly source: CommandSource;
  /** Prefixes every command found here, as plugins do. */
  readonly namespace?: string;
}

/** Guards against a symlink loop or a pathologically nested tree. */
const MAX_DEPTH = 4;

async function walk(
  fs: CommandFileSystem,
  root: string,
  relative: string,
  depth: number,
): Promise<readonly string[]> {
  if (depth > MAX_DEPTH) {
    return [];
  }
  let entries: readonly { readonly name: string; readonly isDirectory: boolean }[];
  try {
    entries = await fs.readDirectory(relative === '' ? root : `${root}/${relative}`);
  } catch {
    // Absent or unreadable. Neither is worth a notification: most workspaces
    // have no `.claude/commands` at all.
    return [];
  }

  const found: string[] = [];
  for (const entry of entries) {
    const next = relative === '' ? entry.name : `${relative}/${entry.name}`;
    if (entry.isDirectory) {
      found.push(...(await walk(fs, root, next, depth + 1)));
    } else if (entry.name.endsWith('.md')) {
      found.push(next);
    }
  }
  return found;
}

export async function discoverCommandsIn(
  fs: CommandFileSystem,
  root: CommandRoot,
): Promise<readonly DiscoveredCommand[]> {
  const files = await walk(fs, root.path, '', 0);
  const commands: DiscoveredCommand[] = [];
  for (const file of files) {
    let description: string | undefined;
    try {
      description = parseCommandDescription(await fs.readFile(`${root.path}/${file}`));
    } catch {
      description = undefined;
    }
    commands.push({
      name: commandNameFor(file, root.namespace),
      // Without frontmatter there is nothing true to say about the command, and
      // inventing a summary from the filename would be worse than saying where
      // it came from.
      description: description ?? `${root.source} command`,
      source: root.source,
    });
  }
  return commands;
}

export async function discoverCommands(
  fs: CommandFileSystem,
  roots: readonly CommandRoot[],
): Promise<readonly DiscoveredCommand[]> {
  const perRoot = await Promise.all(roots.map(async (root) => discoverCommandsIn(fs, root)));
  return perRoot.flat();
}

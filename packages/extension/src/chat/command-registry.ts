/**
 * Holds the composer's slash-command list and keeps it current.
 *
 * Discovery walks several directories, so it cannot happen inside the
 * synchronous `getEngineSettings` the webview protocol asks for. Instead the
 * registry starts with the commands that need no disk — Studio's verbs and the
 * verified built-ins — and swaps in the full list when the walk finishes.
 *
 * That ordering is the point: the composer is usable the instant the sidebar
 * opens, and gets richer a moment later, rather than showing nothing until a
 * filesystem walk completes.
 */

import { readdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';

import { type IDisposable } from '@claude-studio/shared';

import { VERIFIED_BUILTIN_COMMANDS } from './builtin-commands.js';
import {
  builtinCommands,
  mergeCommands,
  studioCommands,
  type DiscoveredCommand,
} from './command-catalogue.js';
import { discoverCommands, type CommandFileSystem } from './command-discovery.js';
import { allCommandRoots } from './command-roots.js';

export const nodeCommandFileSystem: CommandFileSystem = {
  readDirectory: async (path) =>
    (await readdir(path, { withFileTypes: true })).map((entry) => ({
      name: entry.name,
      isDirectory: entry.isDirectory(),
    })),
  readFile: async (path) => readFile(path, 'utf8'),
};

export interface CommandRegistryOptions {
  readonly fs?: CommandFileSystem;
  readonly workspaceRoot?: string;
  readonly homeDirectory?: string;
  /** Called when the discovered list replaces the built-in one. */
  readonly onChanged?: () => void;
}

export class CommandRegistry implements IDisposable {
  readonly #options: CommandRegistryOptions;
  #commands: readonly DiscoveredCommand[];
  #disposed = false;

  constructor(options: CommandRegistryOptions = {}) {
    this.#options = options;
    this.#commands = mergeCommands([
      ...studioCommands(),
      ...builtinCommands(VERIFIED_BUILTIN_COMMANDS),
    ]);
  }

  get commands(): readonly DiscoveredCommand[] {
    return this.#commands;
  }

  /** Walks the command directories and publishes the result. Safe to call again. */
  async refresh(): Promise<void> {
    const fs = this.#options.fs ?? nodeCommandFileSystem;
    const home = this.#options.homeDirectory ?? homedir();
    const roots = await allCommandRoots(fs, {
      ...(this.#options.workspaceRoot === undefined
        ? {}
        : { workspaceRoot: this.#options.workspaceRoot }),
      homeDirectory: home,
    });
    const discovered = await discoverCommands(fs, roots);
    if (this.#disposed) {
      // The window closed mid-walk. Publishing now would call into a disposed
      // webview, and the list is about to be rebuilt anyway.
      return;
    }
    this.#commands = mergeCommands([
      ...studioCommands(),
      ...discovered,
      ...builtinCommands(VERIFIED_BUILTIN_COMMANDS),
    ]);
    this.#options.onChanged?.();
  }

  dispose(): void {
    this.#disposed = true;
  }
}

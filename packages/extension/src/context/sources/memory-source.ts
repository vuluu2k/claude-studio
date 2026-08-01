import { type ContextItem, type IContextSource } from '@claude-studio/context';
import { memoryToContextItem, parseMemory } from '@claude-studio/memory';
import { type ILogger } from '@claude-studio/shared';
import * as vscode from 'vscode';

/**
 * Where a workspace records its house rules.
 *
 * **Deliberately not `CLAUDE.md`.** `claude --help` documents CLAUDE.md
 * auto-discovery and auto-memory: the CLI already loads that file on its own.
 * Sending it as context would spend budget re-delivering tokens the model has
 * already been given, and would crowd out the code the question was about.
 *
 * This file is additive — structured conventions Claude Studio's own UI can
 * edit, which the CLI would not otherwise see.
 */
const MEMORY_PATH = '.claude-studio/memory.md';

export class MemorySource implements IContextSource {
  readonly kind = 'memory' as const;

  constructor(
    private readonly workspaceRoot: vscode.Uri | undefined,
    private readonly logger: ILogger,
  ) {}

  async collect(_signal: AbortSignal): Promise<ContextItem[]> {
    if (!this.workspaceRoot) {
      return [];
    }

    const uri = vscode.Uri.joinPath(this.workspaceRoot, MEMORY_PATH);
    let markdown: string;
    try {
      markdown = new TextDecoder().decode(await vscode.workspace.fs.readFile(uri));
    } catch {
      // No memory file is the normal case, not an error worth reporting.
      return [];
    }

    const item = memoryToContextItem(parseMemory(markdown));
    if (item === undefined) {
      this.logger.debug('memory file present but defined no known sections', { path: MEMORY_PATH });
      return [];
    }
    return [item];
  }
}

/**
 * The real filesystem behind `ChatHistory`.
 *
 * Split from the history service so that service stays testable without a home
 * directory — this file is the only part that cannot be, and it holds nothing
 * but adapters.
 */

import { readdir, readFile, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';

import { type TranscriptFileSystem } from './chat-history.js';

/** Where the CLI keeps per-project transcripts. */
export function claudeProjectsRoot(): string {
  return join(homedir(), '.claude', 'projects');
}

export const nodeTranscriptFileSystem: TranscriptFileSystem = {
  readDirectory: async (path) => readdir(path),
  readFile: async (path) => readFile(path, 'utf8'),
  modifiedAt: async (path) => (await stat(path)).mtimeMs,
};

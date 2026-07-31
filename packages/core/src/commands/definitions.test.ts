import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ALL_COMMANDS, COMMAND_ID_PREFIX, Commands } from './definitions.js';

interface ExtensionManifest {
  readonly contributes?: {
    readonly commands?: readonly { readonly command: string; readonly title: string }[];
  };
}

const manifestPath = fileURLToPath(new URL('../../../extension/package.json', import.meta.url));

function readManifest(): ExtensionManifest {
  return JSON.parse(readFileSync(manifestPath, 'utf8')) as ExtensionManifest;
}

describe('command definitions', () => {
  it('namespaces every command id', () => {
    for (const command of ALL_COMMANDS) {
      expect(command.id.startsWith(`${COMMAND_ID_PREFIX}.`)).toBe(true);
    }
  });

  it('has no duplicate ids', () => {
    const ids = ALL_COMMANDS.map((command) => command.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('exposes every command listed in the product spec', () => {
    expect(Object.keys(Commands)).toEqual(
      expect.arrayContaining([
        'ask',
        'edit',
        'explain',
        'refactor',
        'generateTest',
        'optimize',
        'review',
        'continue',
        'resume',
        'cancel',
        'searchContext',
        'workspaceSummary',
        'fixDiagnostics',
        'explainError',
      ]),
    );
  });

  /**
   * The extension manifest and this catalogue are two copies of the same
   * information (VS Code needs the ids statically). This test is what keeps
   * them from drifting.
   */
  it('matches the ids contributed by the extension manifest', () => {
    const contributed = (readManifest().contributes?.commands ?? []).map(
      (command) => command.command,
    );

    expect([...contributed].sort()).toEqual([...ALL_COMMANDS.map((c) => c.id)].sort());
  });

  it('matches the titles contributed by the extension manifest', () => {
    const titleById = new Map(
      (readManifest().contributes?.commands ?? []).map((command) => [
        command.command,
        command.title,
      ]),
    );

    for (const command of ALL_COMMANDS) {
      expect(titleById.get(command.id)).toBe(command.title);
    }
  });
});

/**
 * Where `@` suggestions come from.
 *
 * Two sources, neither of which needed building: `findFiles` for paths, and the
 * workspace symbol provider for everything the language servers already know.
 * That second one is the whole reason typing a function name now finds the
 * function — the index exists, VS Code has been maintaining it all along, and
 * nothing here has to parse a line of source.
 *
 * No embeddings, deliberately. Claude Code searches agentically with Grep and
 * Glob, so a semantic index would not improve its answers; what it would
 * improve is this menu, and a lexical index does that without sending the
 * user's code anywhere.
 */

import { type ContextSuggestion, type SuggestionKind } from '@claude-studio/shared';
import * as vscode from 'vscode';

import { dedupeSuggestions, rankSuggestions } from './suggestion-ranking.js';

/**
 * `vscode.SymbolKind` → our vocabulary.
 *
 * Numeric because `SymbolKind` is a numeric enum, and listing the ones worth
 * offering is also how the rest get filtered out: a symbol kind absent here is
 * one nobody means when they type `@`.
 */
const SYMBOL_KINDS: ReadonlyMap<vscode.SymbolKind, SuggestionKind> = new Map([
  [vscode.SymbolKind.Class, 'class'],
  [vscode.SymbolKind.Interface, 'interface'],
  [vscode.SymbolKind.Function, 'function'],
  [vscode.SymbolKind.Method, 'method'],
  [vscode.SymbolKind.Constructor, 'method'],
  [vscode.SymbolKind.Property, 'property'],
  [vscode.SymbolKind.Field, 'property'],
  [vscode.SymbolKind.Variable, 'variable'],
  [vscode.SymbolKind.Constant, 'constant'],
  [vscode.SymbolKind.Enum, 'enum'],
  [vscode.SymbolKind.EnumMember, 'constant'],
  [vscode.SymbolKind.Struct, 'type'],
  [vscode.SymbolKind.TypeParameter, 'type'],
  [vscode.SymbolKind.Module, 'module'],
  [vscode.SymbolKind.Namespace, 'module'],
]);

/** Asked for per source, before ranking trims to what the menu shows. */
const PER_SOURCE_LIMIT = 50;

function relative(uri: vscode.Uri): string {
  return vscode.workspace.asRelativePath(uri, false);
}

async function findFiles(query: string): Promise<readonly ContextSuggestion[]> {
  // Excluding node_modules matters more than it looks — without it the first
  // twelve results for almost any query are dependencies.
  const pattern = query === '' ? '**/*' : `**/*${query}*`;
  const found = await vscode.workspace.findFiles(pattern, '**/node_modules/**', PER_SOURCE_LIMIT);

  return found.map((uri) => {
    const path = relative(uri);
    const name = path.split('/').at(-1) ?? path;
    const directory = path.slice(0, Math.max(0, path.length - name.length - 1));
    return {
      value: path,
      label: name,
      kind: 'file' as const,
      ...(directory === '' ? {} : { detail: directory }),
    };
  });
}

/**
 * The directories those file paths pass through, where the name matches.
 *
 * Separate and pure because the interesting part is not the search — VS Code
 * has no "find me a folder" call, so directories can only be inferred from the
 * files inside them — but the inference: which segment matched, and the fact
 * that a hundred files under `src/engine/` are one suggestion, not a hundred.
 *
 * A trailing slash on the value is deliberate. It is what tells a reader that
 * `@src/engine/` means the directory rather than a file that happens to have
 * no extension, and the composer's chips read the same signal.
 */
export function foldersFromPaths(
  paths: readonly string[],
  query: string,
): readonly ContextSuggestion[] {
  if (query === '') {
    return [];
  }

  const needle = query.toLowerCase();
  const seen = new Map<string, ContextSuggestion>();

  for (const path of paths) {
    const segments = path.split('/');
    // The last segment is the file itself; only what it sits inside counts.
    for (let depth = 1; depth < segments.length; depth += 1) {
      const name = segments[depth - 1] ?? '';
      if (!name.toLowerCase().includes(needle)) {
        continue;
      }
      const directory = segments.slice(0, depth).join('/');
      if (seen.has(directory)) {
        continue;
      }
      const parent = segments.slice(0, depth - 1).join('/');
      seen.set(directory, {
        value: `${directory}/`,
        label: `${name}/`,
        kind: 'folder' as const,
        ...(parent === '' ? {} : { detail: parent }),
      });
    }
  }

  return [...seen.values()];
}

async function findFolders(query: string): Promise<readonly ContextSuggestion[]> {
  if (query === '') {
    return [];
  }
  // Files *under* a matching directory, which is the only way to ask VS Code
  // about directories at all. The limit is higher than the file search's
  // because many results collapse into one folder.
  const found = await vscode.workspace.findFiles(
    `**/*${query}*/**`,
    '**/node_modules/**',
    PER_SOURCE_LIMIT * 4,
  );

  return foldersFromPaths(found.map(relative), query);
}

async function findSymbols(query: string): Promise<readonly ContextSuggestion[]> {
  // The provider returns nothing for an empty query, and asking anyway wakes
  // every language server in the window for a result that cannot be used.
  if (query === '') {
    return [];
  }

  // Typed as possibly absent rather than trusting the command's declared
  // return: with no provider registered for the workspace's languages, VS Code
  // resolves this to `undefined`, and the type parameter would hide that.
  let symbols: vscode.SymbolInformation[] | undefined;
  try {
    symbols = await vscode.commands.executeCommand<vscode.SymbolInformation[] | undefined>(
      'vscode.executeWorkspaceSymbolProvider',
      query,
    );
  } catch {
    // A language server that is still starting, or absent for this file type.
    // Files alone are a worse menu, not a broken one.
    return [];
  }
  if (symbols === undefined) {
    return [];
  }

  return symbols.slice(0, PER_SOURCE_LIMIT).flatMap((symbol) => {
    const kind = SYMBOL_KINDS.get(symbol.kind);
    if (kind === undefined) {
      return [];
    }
    const path = relative(symbol.location.uri);
    return [
      {
        // `path#name` so the CLI is told which file to look in. A bare symbol
        // name would make it search for something the host already located.
        value: `${path}#${symbol.name}`,
        label: symbol.name,
        kind,
        detail: symbol.containerName === '' ? path : `${symbol.containerName} · ${path}`,
      },
    ];
  });
}

/** Paths of the editors the user has open, most relevant first. */
function openPaths(): readonly string[] {
  return vscode.window.visibleTextEditors.map((editor) => relative(editor.document.uri));
}

export async function searchContext(query: string): Promise<readonly ContextSuggestion[]> {
  // All three at once: the symbol provider is the slowest, and waiting for
  // files first would add its latency to every keystroke.
  const [files, folders, symbols] = await Promise.all([
    findFiles(query),
    findFolders(query),
    findSymbols(query),
  ]);

  const active = vscode.window.activeTextEditor;

  // Folders after symbols but before files: a folder is a coarser thing to
  // attach than a file, so it should not push the file you meant off the list.
  return rankSuggestions(dedupeSuggestions([...symbols, ...folders, ...files]), {
    ...(active === undefined ? {} : { activePath: relative(active.document.uri) }),
    openPaths: openPaths(),
    query,
  });
}

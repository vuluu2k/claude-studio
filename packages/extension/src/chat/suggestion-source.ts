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
  // Both sources at once: the symbol provider is the slower of the two, and
  // waiting for files first would add its latency to every keystroke.
  const [files, symbols] = await Promise.all([findFiles(query), findSymbols(query)]);

  const active = vscode.window.activeTextEditor;

  return rankSuggestions(dedupeSuggestions([...symbols, ...files]), {
    ...(active === undefined ? {} : { activePath: relative(active.document.uri) }),
    openPaths: openPaths(),
    query,
  });
}

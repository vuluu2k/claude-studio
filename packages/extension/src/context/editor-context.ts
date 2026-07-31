/**
 * Minimal editor context.
 *
 * Milestone 1 needs *some* context for the Explain/Refactor commands to be
 * meaningful. This is intentionally the smallest useful slice — active file,
 * selection, language — and it is the seed for the real Context Engine
 * (`packages/context`, Milestone 2), which adds ranking, imports/exports,
 * diagnostics and the dependency graph.
 *
 * The guiding rule already applies here: send the smallest thing that answers
 * the question, never the whole project.
 */

import * as vscode from 'vscode';

/** Selections longer than this are summarised by range instead of inlined. */
const MAX_INLINE_SELECTION_CHARS = 4000;

export interface EditorContext {
  readonly filePath?: string;
  readonly languageId?: string;
  readonly selectedText?: string;
  readonly selectionRange?: string;
  readonly diagnostics: readonly string[];
}

export function collectEditorContext(): EditorContext {
  const editor = vscode.window.activeTextEditor;
  if (!editor) {
    return { diagnostics: [] };
  }

  const { document, selection } = editor;
  const filePath = vscode.workspace.asRelativePath(document.uri, false);
  const diagnostics = vscode.languages
    .getDiagnostics(document.uri)
    .filter((diagnostic) => diagnostic.severity <= vscode.DiagnosticSeverity.Warning)
    .slice(0, 20)
    .map(
      (diagnostic) =>
        `${severityLabel(diagnostic.severity)} ${filePath}:${String(diagnostic.range.start.line + 1)} ${diagnostic.message}`,
    );

  if (selection.isEmpty) {
    return { filePath, languageId: document.languageId, diagnostics };
  }

  const selectedText = document.getText(selection);
  const selectionRange = `${String(selection.start.line + 1)}-${String(selection.end.line + 1)}`;

  return {
    filePath,
    languageId: document.languageId,
    selectionRange,
    diagnostics,
    ...(selectedText.length <= MAX_INLINE_SELECTION_CHARS ? { selectedText } : {}),
  };
}

/**
 * Renders context as a system-prompt appendix.
 *
 * Kept out of the user prompt so the two can be cached and budgeted separately
 * once the Context Engine starts ranking.
 */
export function renderEditorContext(context: EditorContext): string {
  const lines: string[] = [];
  if (context.filePath !== undefined) {
    lines.push(`Active file: ${context.filePath}${langSuffix(context.languageId)}`);
  }
  if (context.selectionRange !== undefined) {
    lines.push(`Selected lines: ${context.selectionRange}`);
  }
  if (context.selectedText !== undefined) {
    lines.push('Selection:', '```', context.selectedText, '```');
  }
  if (context.diagnostics.length > 0) {
    lines.push('Diagnostics in this file:', ...context.diagnostics.map((item) => `- ${item}`));
  }
  return lines.length === 0 ? '' : `## Editor context\n\n${lines.join('\n')}`;
}

function langSuffix(languageId: string | undefined): string {
  return languageId === undefined ? '' : ` (${languageId})`;
}

function severityLabel(severity: vscode.DiagnosticSeverity): string {
  return severity === vscode.DiagnosticSeverity.Error ? '[error]' : '[warning]';
}
